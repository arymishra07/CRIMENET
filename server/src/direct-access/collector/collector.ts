/**
 * The recorder. It reads the log of the file store, the log of the database and the rows written by the triggers, and
 * adds them to one chain. Once a minute it proves that both logs still write, by asking each for something with a
 * name of its own and looking for that name in the log.
 */
import { randomUUID } from 'crypto';
import { Client } from 'pg';
import { chain, type ChainedRecord, type NewRecord, type RecordSource } from '../record-chain.js';
import { gapRecord, SILENT_AFTER_MS, type Gap } from '../gaps.js';
import { MARK_PROGRAM, readDatabaseLog, refOf } from './database-log.js';
import { sendRecords } from './forward.js';
import { LogReader, type Position } from './log-reader.js';
import type { RecorderSettings } from './settings.js';
import { MARK_FOLDER, readStoreAdminLog, readStoreLog, type ReadLog } from './store-log.js';

export type SourceState = 'LIVE' | 'SILENT' | 'OFF' | 'NOT_SET_UP';
type Log = 'store' | 'admin' | 'database';
type Source = Exclude<RecordSource, 'COLLECTOR'>;

export interface Beat {
  positions: Partial<Record<Log, Position | null>>;
  rowSeq: string;
  /** When each source last proved that it writes. */
  seen: Partial<Record<Source, string>>;
  state: Record<Source, SourceState>;
  /** Parts of the watch in the database that are off. */
  missing: string[];
  watchPrint: string;
  marks: string[];
  forwarded: string;
  forward: 'OFF' | 'DONE' | 'FAILED';
}

const SOURCE_OF: Record<Log, Source> = { store: 'FILES', admin: 'FILES', database: 'DATABASE_LOG' };
const rowTime = (column: string) => `("${column}" AT TIME ZONE 'UTC') AS "${column}"`;

export class Collector {
  private readonly db: Client;
  private readers: Partial<Record<Log, LogReader>> = {};
  private head: { seq: bigint; entryHash: string } | null = null;
  private last: { at: Date; beat: Beat } | null = null;
  private seen: Beat['seen'] = {};
  private marks: string[] = [];
  private rowSeq = 0n;
  private began = new Date(0);
  /** Triggers were seen to be off since then, by a trigger on schema changes. */
  private offSince: Date | null = null;
  private forwarded = 0n;
  private own = { me: '', application: new Set<string>(), recorder: new Set<string>() };
  private database = '';

  constructor(private readonly settings: RecorderSettings, private readonly now: () => Date = () => new Date()) {
    this.db = new Client({ connectionString: settings.databaseUrl, application_name: 'crimenet-recorder' });
    this.db.on('error', () => undefined); // The next query says it, and the process ends.
  }

  /** False: another recorder is already running. */
  async start(): Promise<boolean> {
    await this.db.connect();
    const { rows: [mine] } = await this.db.query<{ free: boolean; me: string; name: string }>(
      `SELECT pg_try_advisory_lock(hashtextextended('direct_record_writer', 0)) AS free, session_user::text AS me, current_database()::text AS name`);
    this.own.me = mine!.me;
    this.database = mine!.name;
    if (!mine!.free) return false;
    this.head = await this.readHead();
    this.began = this.now();
    const { rows: [beat] } = await this.db.query<{ at: Date; detail: Beat }>(
      `SELECT ${rowTime('at')}, "detail" FROM "direct_record" WHERE "kind" = 'HEARTBEAT' ORDER BY "seq" DESC LIMIT 1`);
    if (beat) {
      this.last = { at: beat.at, beat: beat.detail };
      this.seen = { ...beat.detail.seen };
      this.marks = beat.detail.marks;
      this.rowSeq = BigInt(beat.detail.rowSeq);
      this.forwarded = BigInt(beat.detail.forwarded);
    }
    const positions = beat?.detail.positions ?? {};
    const { storeLogFolder, databaseLogFolder } = this.settings;
    if (storeLogFolder) {
      this.readers.store = new LogReader(storeLogFolder, (name) => /^s3\.log/.test(name), 'TIME', positions.store ?? null);
      this.readers.admin = new LogReader(storeLogFolder, (name) => /^admin\.log/.test(name), 'TIME', positions.admin ?? null);
    }
    if (databaseLogFolder) this.readers.database = new LogReader(databaseLogFolder, (name) => name.endsWith('.json'), 'NAME', positions.database ?? null);
    await this.readAccounts();
    return true;
  }

  async stop(): Promise<void> {
    await this.db.end();
  }

  /** Reads everything new. Problems with one source do not stop the others; they are returned, and the source goes silent. */
  async pass(): Promise<string[]> {
    const problems: string[] = [];
    await this.readRows();
    for (const log of ['store', 'admin', 'database'] as const) {
      try {
        for (let more = true; more;) more = await this.readLog(log);
      } catch (error) {
        if (!(error instanceof Error && 'code' in error && typeof error.code === 'string' && error.code.startsWith('E'))) throw error;
        problems.push(`${log}: ${error.code}`);
      }
    }
    return problems;
  }

  /** The sign of life, and what it found to be missing. */
  async beat(): Promise<Beat> {
    const now = this.now();
    await this.readAccounts();
    const { rows: [watch] } = await this.db.query<{ missing: string[]; print: string }>('SELECT missing_direct_watch() AS missing, direct_watch_print() AS print');
    const off = watch!.missing.filter((part) => !part.startsWith('schema.'));
    const records: NewRecord[] = [];
    const gap = (item: Gap, more?: Record<string, unknown>) => records.push(gapRecord(item, more));

    const before = this.last;
    if (before && now.getTime() - before.at.getTime() > SILENT_AFTER_MS) gap({ source: 'COLLECTOR', from: before.at, to: now, how: 'LATE' });
    const changed = before !== null && before.beat.watchPrint !== watch!.print;
    if (off.length > 0 || changed || this.offSince) {
      const how = off.length > 0 || this.offSince ? 'PROTECTION_OFF' : 'PROTECTION_CHANGED';
      gap({ source: 'DATABASE_ROWS', from: this.offSince ?? before?.at ?? now, to: now, how }, { missing: off });
      this.offSince = null;
    }
    const state: Beat['state'] = { FILES: 'NOT_SET_UP', DATABASE_LOG: 'NOT_SET_UP', DATABASE_ROWS: off.length > 0 ? 'OFF' : 'LIVE' };
    if (off.length === 0) this.seen.DATABASE_ROWS = now.toISOString();
    for (const [source, reader] of [['FILES', this.readers.store], ['DATABASE_LOG', this.readers.database]] as const) {
      if (!reader) continue;
      // Not seen yet since the first start: counted from that start.
      const seen = new Date(this.seen[source] ??= now.toISOString());
      // While the recorder was away nobody asked, so that time says nothing about the log.
      state[source] = now.getTime() - Math.max(seen.getTime(), this.began.getTime()) > SILENT_AFTER_MS ? 'SILENT' : 'LIVE';
      if (state[source] === 'SILENT') gap({ source, from: seen, to: now, how: 'SILENT' });
    }
    await this.mark();
    const forward = await this.forward();
    const beat: Beat = {
      positions: { store: this.readers.store?.position ?? null, admin: this.readers.admin?.position ?? null, database: this.readers.database?.position ?? null },
      rowSeq: this.rowSeq.toString(), seen: { ...this.seen }, state, missing: watch!.missing, watchPrint: watch!.print, marks: this.marks,
      forwarded: this.forwarded.toString(), forward,
    };
    await this.append([...records, { source: 'COLLECTOR', kind: 'HEARTBEAT', at: now, detail: { ...beat } }]);
    this.last = { at: now, beat };
    return beat;
  }

  private async readAccounts(): Promise<void> {
    const { rows } = await this.db.query<{ name: string; kind: string }>(`SELECT "name", "kind" FROM "direct_account" WHERE "store" = 'DATABASE' AND "endedAt" IS NULL`);
    const named = (kind: string) => new Set(rows.filter((row) => row.kind === kind).map((row) => row.name));
    this.own.application = named('APPLICATION');
    this.own.recorder = named('RECORDER');
    if (this.own.application.size === 0) this.own.application.add(this.own.me);
    if (this.own.recorder.size === 0) this.own.recorder.add(this.own.me);
  }

  private isOwn = (account: string, program: string): boolean =>
    (program === 'crimenet-server' && this.own.application.has(account))
    || (program === 'crimenet-recorder' && this.own.recorder.has(account))
    || (account === this.own.me && program.startsWith(MARK_PROGRAM) && this.marks.includes(program.slice(MARK_PROGRAM.length)));

  /** Each log has to show this name, or it does not write. Neither request needs a right to anything. */
  private async mark(): Promise<void> {
    const name = randomUUID();
    this.marks = [...this.marks.slice(-9), name];
    if (this.settings.store) {
      const { endpoint, bucket } = this.settings.store;
      await fetch(`${endpoint}/${bucket}/${MARK_FOLDER}${name}`, { method: 'HEAD', signal: AbortSignal.timeout(5000) }).catch(() => undefined);
    }
    if (this.settings.databaseLogFolder) {
      const visitor = new Client({ connectionString: this.settings.databaseUrl, application_name: `${MARK_PROGRAM}${name}`, connectionTimeoutMillis: 5000 });
      await visitor.connect().then(() => visitor.end()).catch(() => undefined);
    }
  }

  private async readLog(log: Log): Promise<boolean> {
    const reader = this.readers[log];
    const added = await reader?.read();
    if (!reader || !added) return false;
    const source = SOURCE_OF[log];
    const ref = (offset: number) => refOf(log, added.file)(added.from + offset);
    const final = added.ended || added.text === this.triedAgain[log];
    const read: ReadLog = log === 'store' ? readStoreLog(added.text, this.settings.store!.bucket, ref, final)
      : log === 'admin' ? readStoreAdminLog(added.text, ref)
      : readDatabaseLog(added.text, this.database, this.isOwn, ref);
    this.triedAgain[log] = read.used === 0 ? added.text : null;

    const records = [...read.records];
    const since = this.seen[source] ? new Date(this.seen[source]) : null;
    if (added.broken && since) records.unshift(gapRecord({ source, from: since, to: this.now(), how: 'LOST' }, { reason: added.broken }));
    // A store or database that started anew: what happened before its first line is not known.
    let earlier = since;
    for (const record of read.records) {
      if (record.kind === 'STARTED' && earlier) records.push(gapRecord({ source, from: earlier, to: record.at, how: 'RESTARTED' }));
      earlier = record.at;
    }
    for (const { mark, at } of read.marks) if (this.marks.includes(mark)) this.seen[source] = at.toISOString();
    await this.append(records);
    await reader.used(added, read.used);
    return added.more && read.used > 0;
  }

  /** The text that could not be read last time. */
  private triedAgain: Partial<Record<Log, string | null>> = {};

  private async readRows(): Promise<void> {
    const { rows } = await this.db.query(
      `SELECT "seq", ${rowTime('at')}, "txid", "kind", "account", "actingAs", "program", "address", "tableName", "rowId", "caseId", "operation", "columns", "fixedColumn", "oldPrint", "newPrint"
       FROM "direct_row_change" WHERE "seq" > $1 ORDER BY "seq" LIMIT 5000`, [this.rowSeq.toString()]);
    const { rows: [most] } = await this.db.query<{ seq: string | null }>('SELECT max("seq") AS seq FROM "direct_row_change"');
    const records: NewRecord[] = [];
    let next = this.rowSeq + 1n;
    let lost = BigInt(most?.seq ?? 0) < this.rowSeq;
    for (const row of rows) {
      if (BigInt(row.seq) !== next) lost = true;
      next = BigInt(row.seq) + 1n;
      records.push({
        source: 'DATABASE_ROWS', kind: row.kind, at: row.at, account: row.account, address: row.address, program: row.program,
        target: row.kind === 'SCHEMA' ? row.tableName : `${row.tableName}:${row.rowId ?? '*'}`, result: 'DONE',
        detail: {
          txid: row.txid, actingAs: row.actingAs, operation: row.operation, columns: row.columns, fixedColumn: row.fixedColumn,
          ...(row.caseId ? { caseId: row.caseId } : {}), oldPrint: row.oldPrint, newPrint: row.newPrint,
        },
        // The number alone would hide a row that was taken away and replaced by another one.
        sourceRef: `row:${row.seq}:${row.at.getTime()}:${row.txid}`,
      });
      if (row.kind !== 'SCHEMA') continue;
      if (row.columns.length > 0) this.offSince ??= row.at as Date;
      else if (this.offSince) {
        records.push(gapRecord({ source: 'DATABASE_ROWS', from: this.offSince, to: row.at, how: 'PROTECTION_OFF' }));
        this.offSince = null;
      }
    }
    if (lost) {
      records.unshift(gapRecord({ source: 'DATABASE_ROWS', from: this.last?.at ?? this.now(), to: this.now(), how: 'LOST' }, { reason: 'GONE' }));
    }
    await this.append(records);
    this.rowSeq = rows.length > 0 ? next - 1n : lost ? BigInt(most?.seq ?? 0) : this.rowSeq;
    if (rows.length === 5000) await this.readRows();
  }

  private async readHead(): Promise<{ seq: bigint; entryHash: string } | null> {
    const { rows: [head] } = await this.db.query<{ seq: string; entryHash: string }>('SELECT "seq", "entryHash" FROM "direct_record" ORDER BY "seq" DESC LIMIT 1');
    return head ? { seq: BigInt(head.seq), entryHash: head.entryHash } : null;
  }

  private async append(records: NewRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.db.query('BEGIN');
    try {
      const head = await this.readHead();
      const refs = records.map((record) => record.sourceRef).filter((ref) => typeof ref === 'string');
      const { rows } = await this.db.query<{ sourceRef: string }>('SELECT "sourceRef" FROM "direct_record" WHERE "sourceRef" = ANY($1)', [refs]);
      const known = new Set(rows.map((row) => row.sourceRef));
      const fresh = records.filter((record) => !record.sourceRef || !known.has(record.sourceRef));
      if (this.head && (head?.seq !== this.head.seq || head.entryHash !== this.head.entryHash)) {
        fresh.unshift(gapRecord({ source: 'COLLECTOR', from: this.last?.at ?? this.now(), to: this.now(), how: 'LOST' }, { reason: 'REWRITTEN' }));
      }
      const chained = chain(fresh, head, this.now());
      const plain = chained.map((row) => ({ ...row, seq: row.seq.toString() }));
      await this.db.query('INSERT INTO "direct_record" SELECT * FROM json_populate_recordset(NULL::"direct_record", $1)', [JSON.stringify(plain)]);
      await this.db.query('COMMIT');
      const newest = chained.at(-1);
      this.head = newest ? { seq: newest.seq, entryHash: newest.entryHash } : head;
    } catch (error) {
      await this.db.query('ROLLBACK').catch(() => undefined);
      throw error;
    }
  }

  private async forward(): Promise<Beat['forward']> {
    if (!this.settings.forwardTo) return 'OFF';
    for (;;) {
      const { rows } = await this.db.query(
        `SELECT "seq", "source", "kind", ${rowTime('at')}, "account", "address", "program", "target", "result", "detail", "sourceRef", ${rowTime('recordedAt')}, "prevHash", "entryHash"
         FROM "direct_record" WHERE "seq" > $1 ORDER BY "seq" LIMIT 500`, [this.forwarded.toString()]);
      if (rows.length === 0) return 'DONE';
      const records = rows.map((row) => ({ ...row, seq: BigInt(row.seq) })) as ChainedRecord[];
      try {
        await sendRecords(this.settings.forwardTo, records);
      } catch {
        return 'FAILED';
      }
      this.forwarded = records.at(-1)!.seq;
    }
  }
}
