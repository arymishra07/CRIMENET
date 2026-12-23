/** Puts the report of one incident together from the records. Made anew at every reading, as records may arrive late. */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import type { DirectRecord, OutsideChange, Prisma } from '../generated/prisma/client.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import { hasPermission } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import { AppError } from '../types/app-error.js';
import { accountList, lastBeat, type AccountList } from './accounts.js';
import { attribute, bothAnswers, type Act } from './attribution.js';
import { foundSchema, type OutsideReport, type OutsideSummary } from './direct-access.schemas.js';
import { joinGaps, readGap, SILENT_AFTER_MS, type Gap } from './gaps.js';
import { mayLookAs } from './incidents.js';
import { lookUp } from './judge.js';
import type { Beat } from './collector/collector.js';
import type { RecordSource } from './record-chain.js';
import { detailOf, suspicionOf } from './suspicion.js';

const MOST = 200;
const SLACK_MS = 5000;

const iso = (at: Date | null) => at?.toISOString() ?? null;
const storeOf = (record: DirectRecord) => (record.source === 'FILES' ? 'FILES' as const : 'DATABASE' as const);

function operationOf(record: DirectRecord): string {
  const detail = record.detail as { operation?: string; commands?: string[]; columns?: string[] };
  const words = record.kind === 'STATEMENT' ? (detail.commands ?? []).join(', ') : detail.operation ?? record.kind;
  return record.kind === 'ROW' && detail.columns?.length ? `${words} (${detail.columns.join(', ')})` : words;
}

function toAct(record: DirectRecord, accounts: AccountList, exact: boolean): Act & { target: string | null } {
  const took = (record.detail as { took?: number }).took ?? 0;
  return {
    seq: record.seq.toString(), at: record.at, from: new Date(record.at.getTime() - took), account: record.account, holder: accounts.holderOf(storeOf(record), record.account),
    address: record.address, program: record.program, operation: operationOf(record), target: record.target, exact,
  };
}

/** The log of the database gives a statement the time of its beginning, and a text of several statements only one time. */
const beginsBefore = (record: DirectRecord) => ((record.detail as { commands?: string[] }).commands ?? []).some((command) => ['ALTER', 'DO', 'CREATE', 'DROP'].includes(command)) ? SLACK_MS : 50;

/**
 * A statement names only the table. While the triggers worked, they wrote down which row it changed, and it was not this
 * one. So it can be the change only if it came while they did not. If they were off a second time and nothing is known
 * from then, it can have been that time as well.
 */
function markDoubtful<T extends { record: DirectRecord; act: Act }>(statements: T[], gaps: Gap[]): void {
  const unwatched = gaps.filter((gap) => gap.source === 'DATABASE_ROWS' || (gap.source === 'COLLECTOR' && gap.how !== 'LATE'));
  const during = (gap: Gap) => statements.filter(({ record }) => record.at.getTime() >= gap.from.getTime() - beginsBefore(record) && record.at.getTime() <= gap.to.getTime() + 50);
  const possible = new Set(unwatched.flatMap(during));
  const everyTimeKnown = unwatched.every((gap) => during(gap).length > 0);
  for (const statement of statements) statement.act.doubtful = !everyTimeKnown || !possible.has(statement);
}

const CHANGES = ['WRITE', 'DELETE', 'BULK_DELETE', 'ROW', 'STATEMENT', 'SCHEMA', 'SETTING', 'STORE_RULES'];

/** Commands that change rows, or can hold one that does. */
const ROW_COMMANDS = ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'COPY', 'MERGE', 'DO', 'WITH', 'CALL', 'EXECUTE'];
function changesRowsOf(table: string, detail: unknown): boolean {
  const { tables = [], commands = [] } = detail as { tables?: string[]; commands?: string[] };
  return tables.includes(table) && commands.some((command) => ROW_COMMANDS.includes(command));
}

/** The records that could be the change itself: those of the file, the row or the watch, and the ones that name only its table or folder. */
async function actsFor(change: OutsideChange, changed: string | null, accounts: AccountList, gaps: Gap[]) {
  const file = change.evidenceFileId ? await prisma.evidenceFile.findUnique({ where: { id: change.evidenceFileId }, select: { storageKey: true } }) : null;
  // A file lies in quarantine until its original was made, so a change can have been made in either place.
  const waiting = file && await prisma.storedCopy.findUnique({ where: { evidenceFileId_place: { evidenceFileId: change.evidenceFileId!, place: 'QUARANTINE' } }, select: { storageKey: true } });
  const keys = file ? [file.storageKey, ...(waiting ? [waiting.storageKey] : [])] : change.evidenceFileId ? [] : [change.subject.slice('object:'.length)];
  const rows = [`evidence_file:${change.evidenceFileId}`, `evidence_version:${change.evidenceFileId}`];
  // Asked for by name: every upload is a record too, and among all of them the one that matters could be cut off.
  const about: Prisma.DirectRecordWhereInput = change.kind === 'FILE' || change.kind === 'OBJECT'
    ? { OR: [{ target: { in: [...keys, ...rows] } }, { kind: { in: ['BULK_DELETE', 'STATEMENT'] } }] }
    : change.kind === 'ROWS' ? { kind: 'ROW', detail: { path: ['txid'], equals: change.subject.slice('rows:'.length) } }
    : { kind: { notIn: ['WRITE', 'DELETE', 'BULK_DELETE'] } };
  const records = await prisma.directRecord.findMany({
    where: {
      kind: { in: CHANGES }, at: { gte: new Date((change.windowFrom?.getTime() ?? 0) - SLACK_MS), lte: new Date(change.windowTo.getTime() + SLACK_MS) }, AND: [about],
    },
    orderBy: { seq: 'desc' }, take: 5000,
  });
  const known = await lookUp(records, accounts);
  /** What the application itself did on its way with the file. It is not the change that is looked for. */
  const own = (record: DirectRecord) => record.source === 'FILES' && record.result === 'DONE' && suspicionOf(record, known.of(record)) === null;
  /** Null: has nothing to do with it. Otherwise, whether the record names exactly this. */
  const fits = (record: DirectRecord): boolean | null => {
    switch (change.kind) {
      case 'FILE': {
        if (changed !== 'ROW' && record.source === 'FILES') return keys.includes(record.target ?? '') ? true : record.kind === 'BULK_DELETE' ? false : null;
        if (changed !== 'FILE' && changed !== 'NOTHING') {
          if (record.kind === 'ROW') return rows.includes(record.target ?? '') ? true : null;
          if (record.kind === 'STATEMENT') return changesRowsOf('evidence_file', record.detail) ? false : null;
        }
        return null;
      }
      case 'OBJECT': return record.source !== 'FILES' ? null : keys.includes(record.target ?? '') || (keys[0] === '*' && record.kind === 'BULK_DELETE') ? true : null;
      case 'ROWS': return record.kind === 'ROW' && detailOf(record).txid === change.subject.slice('rows:'.length) ? true : null;
      case 'PROTECTION': return suspicionOf(record, known.of(record))?.subject === 'protection' ? true : null;
      default: return null;
    }
  };
  const acts: Array<Act & { target: string | null }> = [];
  const refused: typeof acts = [];
  const statements: Array<{ record: DirectRecord; act: Act }> = [];
  for (const record of records) {
    const exact = fits(record);
    if (exact === null || own(record)) continue;
    const act = toAct(record, accounts, exact);
    (record.result?.startsWith('REFUSED') ? refused : acts).push(act);
    if (change.kind === 'FILE' && record.kind === 'STATEMENT') statements.push({ record, act });
  }
  markDoubtful(statements, gaps);
  return { acts, refused };
}

const SOURCES: Record<string, RecordSource[]> = {
  FILE: ['FILES', 'COLLECTOR'], ROW: ['DATABASE_ROWS', 'DATABASE_LOG', 'COLLECTOR'], ALL: ['FILES', 'DATABASE_ROWS', 'DATABASE_LOG', 'COLLECTOR'],
};

function sourcesFor(change: OutsideChange, changed: string | null): RecordSource[] {
  if (change.kind === 'OBJECT' || (change.kind === 'FILE' && (changed === 'FILE' || changed === 'NOTHING'))) return SOURCES.FILE!;
  return change.kind === 'ROWS' || changed === 'ROW' ? SOURCES.ROW! : SOURCES.ALL!;
}

/** Times without records, also the one before recording began and the one that is still going on. */
async function gapsFor(from: Date | null, to: Date, sources: RecordSource[], now: Date): Promise<Gap[]> {
  const records = await prisma.directRecord.findMany({
    where: { kind: 'GAP', source: { in: sources }, at: { gte: from ?? new Date(0) } }, orderBy: { seq: 'asc' }, take: 5000, select: { source: true, result: true, at: true, detail: true },
  });
  const gaps = records.map(readGap).filter((gap) => gap !== null);
  const last = await lastBeat();
  if (last && now.getTime() - last.at.getTime() > SILENT_AFTER_MS) gaps.push({ source: 'COLLECTOR', from: last.at, to: now, how: 'AWAY' });
  const beats = await prisma.directRecord.findMany({ where: { kind: 'HEARTBEAT' }, orderBy: { seq: 'asc' }, take: 1, select: { at: true } });
  const began = beats[0]?.at ?? now;
  if (!from || began > from) gaps.push({ source: 'COLLECTOR', from: from ?? new Date(0), to: began, how: 'NOT_SET_UP' });
  const state = (last?.beat as Beat | undefined)?.state;
  for (const source of ['FILES', 'DATABASE_LOG'] as const) {
    if (state?.[source] === 'NOT_SET_UP' && sources.includes(source)) gaps.push({ source, from: from ?? new Date(0), to: now, how: 'NOT_SET_UP' });
  }
  return joinGaps(gaps).filter((gap) => gap.to >= (from ?? new Date(0)) && gap.from <= to);
}

const LONGEST_SESSION_MS = 7 * 86_400_000;

/** Direct connections to the database that were open at some moment of that time. */
async function sessionsIn(from: Date | null, to: Date, accounts: AccountList): Promise<OutsideReport['sessions']> {
  const start = from ?? new Date(to.getTime() - LONGEST_SESSION_MS);
  const records = await prisma.directRecord.findMany({
    where: { kind: { in: ['CONNECTED', 'DISCONNECTED'] }, at: { gte: new Date(start.getTime() - LONGEST_SESSION_MS), lte: new Date(to.getTime() + 86_400_000) } }, orderBy: { seq: 'asc' }, take: 10_000,
  });
  const sessionOf = (record: DirectRecord) => (record.detail as { session?: string }).session ?? record.seq.toString();
  const ended = new Map(records.filter((record) => record.kind === 'DISCONNECTED').map((record) => [sessionOf(record), record.at]));
  return records.filter((record) => record.kind === 'CONNECTED' && record.account !== null && record.at <= to && (ended.get(sessionOf(record)) ?? to) >= start).slice(-MOST).map((record) => ({
    account: record.account!, holder: accounts.holderOf('DATABASE', record.account), address: record.address, program: record.program,
    from: record.at.toISOString(), to: iso(ended.get(sessionOf(record)) ?? null),
  }));
}

async function summaries(changes: OutsideChange[]): Promise<OutsideSummary[]> {
  const ids = changes.flatMap((change) => [change.adminId, change.officerId]).filter((id) => id !== null);
  const names = new Map((await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } })).map((user) => [user.id, user.name]));
  const look = (id: string | null, at: Date | null, note: string | null) => (id && at ? { name: names.get(id) ?? id, at: at.toISOString(), note: note ?? '' } : null);
  return changes.map((change) => ({
    id: change.id, kind: change.kind as OutsideSummary['kind'], state: change.state as OutsideSummary['state'], about: change.subject.slice(change.subject.indexOf(':') + 1),
    evidenceFileId: change.evidenceFileId, caseId: change.caseId, windowFrom: iso(change.windowFrom), windowTo: change.windowTo.toISOString(), createdAt: change.createdAt.toISOString(),
    found: foundSchema.safeParse(change.found).data ?? null,
    administrator: look(change.adminId, change.adminAt, change.adminNote), officer: look(change.officerId, change.officerAt, change.officerNote),
  }));
}

const seesNoCase = (user: SessionUser) => !hasPermission(user.role, 'case', 'read') && !hasPermission(user.role, 'auditLog', 'read');

type Shown<T> = T extends { named: unknown } ? OutsideReport : OutsideSummary;
/** Without the case, the file, the names in the store, which hold both, and what the two people wrote about it. */
export function shownTo<T extends OutsideSummary | OutsideReport>(user: SessionUser, change: T): Shown<T> {
  if (!seesNoCase(user)) return change as Shown<T>;
  const noteless = (look: OutsideSummary['officer']) => look && { ...look, note: '' };
  const summary = { ...change, about: '', caseId: null, evidenceFileId: null, administrator: noteless(change.administrator), officer: noteless(change.officer) };
  if (!('named' in change)) return summary as Shown<T>;
  const nameless = (acts: OutsideReport['named']) => acts.map((act) => ({ ...act, target: null }));
  return { ...summary, named: nameless(change.named), others: nameless(change.others), refused: nameless(change.refused) } as Shown<T>;
}

/** Administrators and auditors see all of them, a station lead those of the cases they answer for, and the cyber security head those of the station. */
async function visible(changes: OutsideChange[], user: SessionUser): Promise<OutsideChange[]> {
  if (user.role === 'ADMIN' || user.role === 'AUDIT_LOGGER') return changes;
  const ids = changes.map((change) => change.caseId).filter((id) => id !== null);
  // The cyber security head has no case: what they get is about the machine, see `shownTo`.
  const scope = seesNoCase(user) ? { policeStationId: user.policeStationId ?? '__no_station__' } : (await buildCaseScope(user)) as Prisma.CaseWhereInput;
  const cases = await prisma.case.findMany({ where: { AND: [scope, { id: { in: ids } }] }, select: { id: true } });
  const mine = new Set(cases.map(({ id }) => id));
  return changes.filter((change) => change.caseId !== null && mine.has(change.caseId));
}

export async function listChanges(user: SessionUser, filter: { state: 'OPEN' | 'CLOSED'; evidenceFileId?: string; caseId?: string }): Promise<OutsideSummary[]> {
  // Asked for by its case or file, a change would tell which case it belongs to.
  const where = seesNoCase(user) ? { state: filter.state } : filter;
  const changes = await prisma.outsideChange.findMany({ where, orderBy: { createdAt: 'desc' }, take: MOST });
  return summaries(await visible(changes, user));
}

export async function readChange(id: string, user: SessionUser): Promise<OutsideReport> {
  const found = await prisma.outsideChange.findUnique({ where: { id } });
  const [change] = found ? await visible([found], user) : [];
  if (!change) throw AppError.notFound(404, 'That change was not found.');
  const accounts = await accountList();
  const summary = (await summaries([change]))[0]!;
  const changed = summary.found?.changed ?? null;
  const now = new Date();
  const [gaps, sessions] = await Promise.all([
    gapsFor(change.windowFrom, change.windowTo, sourcesFor(change, changed), now), sessionsIn(change.windowFrom, change.windowTo, accounts),
  ]);
  const { acts, refused } = await actsFor(change, changed, accounts, gaps);
  const window = { from: change.windowFrom, to: change.windowTo };
  const changedAt = summary.found?.storeChangedAt ? new Date(summary.found.storeChangedAt) : null;
  const inStore = (item: { operation: string }) => item.operation.startsWith('s3_');
  // A copy that a reader had found changed was removed afterwards: that is a second change, and the time of the bytes says nothing about it.
  const removals = change.kind === 'OBJECT' && changedAt ? acts.filter((item) => item.operation.startsWith('s3_Delete') && item.at >= changedAt) : [];
  // The time in the store is that of the bytes. It says nothing about the row, so the two are answered apart.
  const answer = changed === 'FILE_AND_ROW'
    ? bothAnswers(attribute({ window, changedAt, acts: acts.filter(inStore), gaps: gaps.filter((gap) => SOURCES.FILE!.includes(gap.source)) }),
      attribute({ window, changedAt: null, acts: acts.filter((item) => !inStore(item)), gaps: gaps.filter((gap) => SOURCES.ROW!.includes(gap.source)) }))
    : removals.length > 0
    ? bothAnswers(attribute({ window, changedAt, acts: acts.filter((item) => !removals.includes(item)), gaps }), attribute({ window, changedAt: null, acts: removals, gaps }))
    : attribute({ window, changedAt: changed === 'FILE' || changed === 'NOTHING' ? changedAt : null, acts, gaps });
  const view = (act: Act) => ({
    at: act.at.toISOString(), account: act.account, holder: act.holder, address: act.address, program: act.program, operation: act.operation,
    target: (act as Act & { target: string | null }).target, exact: act.exact,
  });
  return {
    ...summary, attribution: change.kind === 'RECORDS' ? 'RECORDS_MISSING' : answer.attribution,
    named: answer.named.slice(0, MOST).map(view), others: answer.others.slice(0, MOST).map(view), refused: refused.slice(0, MOST).map(view), sessions,
    gaps: joinGaps(answer.gaps).map((gap) => ({ ...gap, from: gap.from.toISOString(), to: gap.to.toISOString() })), storeTimeFits: answer.changedAtFits, mayLookAs: await mayLookAs(change, user),
  };
}
