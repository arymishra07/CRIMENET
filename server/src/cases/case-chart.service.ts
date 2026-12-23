/**
 * The link chart of one case, read from the records themselves. Every link carries the
 * evidence files it came from, so the screen can open the source of any line it draws.
 *
 * A protected subject (BNS s.72, JJ Act s.74) is drawn without a name, and nothing that
 * identifies them (number, account, plate, record id) leaves the server.
 */
import { KIND_FIELDS, kindOf, type FileKind } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import { newContacts, type NewContact } from '../graph/anomaly/new-contacts.js';
import { acceptedSourceLinks } from '../provenance/accepted-links.js';
import { loadProtection } from '../sensitive/protected-text.js';
import { loadCasePeople, protectedAssets, stillHidden } from './case-entities.service.js';

/** Calls and transfers read for one chart. Past this the response says it is incomplete. */
export const RECORD_LIMIT = 5000;

export type ChartNodeKind = 'person' | 'phone' | 'account' | 'vehicle' | 'location' | 'evidence';
export type ChartLinkKind = 'call' | 'money' | 'owns' | 'association' | 'seen-with' | 'seen-at' | 'named-in' | 'file-link';

export interface ChartNode {
  id: string;
  kind: ChartNodeKind;
  label: string;
  detail: string | null;
  protected: boolean;
  /** People only: how the name was arrived at. Null for a protected person. */
  identitySource?: string | null;
}

/** One recorded occurrence behind a link. */
export interface ChartEvent {
  at: string;
  evidenceId: string | null;
  amount?: number;
  seconds?: number;
  /** A text message, which is drawn on the same line as the calls. */
  sms?: true;
}

export interface ChartLink {
  id: string;
  source: string;
  target: string;
  kind: ChartLinkKind;
  note: string | null;
  /** False for a claim nobody has confirmed yet. */
  confirmed: boolean;
  evidenceIds: string[];
  events: ChartEvent[];
}

export interface CaseChart {
  nodes: ChartNode[];
  links: ChartLink[];
  /** The files behind the links. An FIR among them is named as one: it is what the complaint says. */
  evidence: Array<{ id: string; fileName: string; uploadedAt: string; kind: FileKind }>;
  truncated: boolean;
  /** Records left out because one end was never identified. */
  undrawable: number;
  /** Pairs first in touch in the days before the incident. */
  newContacts: NewContact[];
}

const PROTECTED_LABEL: Record<ChartNodeKind, string> = {
  person: 'Protected person',
  phone: 'Protected number',
  account: 'Protected account',
  vehicle: 'Protected vehicle',
  location: 'Protected place',
  evidence: 'Protected file',
};

const FILE_LINK_NOTES = {
  DUPLICATE_OF: 'copy of', DERIVED_FROM: 'taken from', SUPPORTS: 'supports', CONTRADICTS: 'contradicts', CITES: 'cites',
} as const;

const words = (value: string) => value.toLowerCase().replace(/_/g, ' ');

/** `shown`: people whose names the officer opened with a reason in this sign-in. */
export async function loadCaseChart(caseId: string, shown: string[] = []): Promise<CaseChart> {
  const everybody = await loadCasePeople(caseId);
  const people = { ...everybody, protectedIds: stillHidden(everybody, shown) };
  // Names of files, places and account holders are free text.
  const { mask } = await loadProtection(caseId, shown);
  const personIds = [...new Set(people.links.map((l) => l.personId))];
  const onCase = { in: personIds };

  const [incident, hiddenAssets, calls, transfers, ownerships, associations, sightings, places, mentions] = await Promise.all([
    prisma.case.findUnique({ where: { id: caseId }, select: { occurredAt: true } }),
    protectedAssets(people.protectedIds),
    prisma.callRecord.findMany({
      where: { caseId },
      orderBy: { occurredAt: 'desc' },
      take: RECORD_LIMIT + 1,
      select: { callerPhoneId: true, calleePhoneId: true, occurredAt: true, durationSeconds: true, callType: true, sourceEvidenceId: true },
    }),
    prisma.transaction.findMany({
      where: { caseId },
      orderBy: { occurredAt: 'desc' },
      take: RECORD_LIMIT + 1,
      select: { fromAccountId: true, toAccountId: true, amount: true, occurredAt: true, sourceEvidenceId: true },
    }),
    prisma.ownership.findMany({
      where: { personId: onCase, OR: [{ sourceEvidenceId: null }, { sourceEvidence: { caseId } }] },
      select: {
        id: true, personId: true, phoneId: true, bankAccountId: true, vehicleId: true,
        confirmed: true, sourceEvidenceId: true,
      },
    }),
    prisma.familyOrAssociate.findMany({
      where: { personAId: onCase, personBId: onCase, OR: [{ sourceEvidenceId: null }, { sourceEvidence: { caseId } }] },
      select: { id: true, personAId: true, personBId: true, associationType: true, sourceEvidenceId: true, createdAt: true },
    }),
    prisma.coOccurrence.findMany({
      where: { caseId },
      select: { personAId: true, personBId: true, locationId: true, occurredAt: true, sourceEvidenceId: true },
    }),
    prisma.physicalProximity.findMany({
      where: { personId: onCase, sourceEvidence: { caseId } },
      select: { personId: true, locationId: true, observedAt: true, sourceEvidenceId: true },
    }),
    prisma.personEvidenceMention.findMany({
      where: { personId: onCase, evidenceFile: { caseId } },
      select: { personId: true, evidenceFileId: true, createdAt: true },
    }),
  ]);

  // Real record id to the id the browser sees; protected ones get an opaque stand-in.
  const publicIds = new Map<string, string>();
  const nodes = new Map<string, ChartNode>();
  let hiddenCount = 0;
  const addNode = (realId: string, kind: ChartNodeKind, label: string | null, detail: string | null, hidden: boolean) => {
    let id = publicIds.get(realId);
    if (!id) {
      id = hidden ? `protected-${++hiddenCount}` : realId;
      publicIds.set(realId, id);
      nodes.set(id, {
        id,
        kind,
        label: hidden ? PROTECTED_LABEL[kind] : (label ?? `Unnamed ${kind}`),
        detail: hidden ? null : detail,
        protected: hidden,
      });
    }
    return id;
  };

  for (const link of people.links) {
    const roles = people.links.filter((l) => l.personId === link.personId).map((l) => words(l.role));
    const hidden = people.protectedIds.has(link.personId);
    const id = addNode(link.personId, 'person', link.person.fullName, roles.join(', '), hidden);
    nodes.get(id)!.identitySource = hidden ? null : (link.person.identitySource ?? null);
  }

  const callRows = calls.slice(0, RECORD_LIMIT);
  const transferRows = transfers.slice(0, RECORD_LIMIT);
  const phoneIds = new Set([
    ...callRows.flatMap((c) => [c.callerPhoneId, c.calleePhoneId]),
    ...ownerships.flatMap((o) => (o.phoneId ? [o.phoneId] : [])),
  ]);
  const accountIds = new Set([
    ...transferRows.flatMap((t) => [t.fromAccountId, t.toAccountId].filter((id): id is string => !!id)),
    ...ownerships.flatMap((o) => (o.bankAccountId ? [o.bankAccountId] : [])),
  ]);
  const vehicleIds = ownerships.flatMap((o) => (o.vehicleId ? [o.vehicleId] : []));
  const locationIds = [...sightings.flatMap((s) => (s.locationId ? [s.locationId] : [])), ...places.map((p) => p.locationId)];

  const [phones, accounts, vehicles, locations] = await Promise.all([
    prisma.phone.findMany({ where: { id: { in: [...phoneIds] } }, select: { id: true, number: true, carrier: true } }),
    prisma.bankAccount.findMany({
      where: { id: { in: [...accountIds] } },
      select: { id: true, accountNumber: true, bankName: true, holderName: true },
    }),
    prisma.vehicle.findMany({ where: { id: { in: vehicleIds } }, select: { id: true, plateNumber: true, vehicleType: true } }),
    prisma.location.findMany({ where: { id: { in: locationIds } }, select: { id: true, name: true, latitude: true, longitude: true } }),
  ]);

  for (const p of phones) addNode(p.id, 'phone', p.number, p.carrier, hiddenAssets.has(p.id));
  for (const a of accounts) {
    // A holder name printed on a statement could be the protected person's own.
    const detail = [a.bankName, a.holderName && mask(a.holderName)].filter(Boolean).join(', ') || null;
    addNode(a.id, 'account', a.accountNumber, detail, hiddenAssets.has(a.id));
  }
  for (const v of vehicles) addNode(v.id, 'vehicle', v.plateNumber, v.vehicleType, hiddenAssets.has(v.id));
  for (const l of locations) addNode(l.id, 'location', (l.name && mask(l.name)) ?? `${l.latitude.toFixed(4)}, ${l.longitude.toFixed(4)}`, null, false);

  const links = new Map<string, ChartLink>();
  const addLink = (
    from: string | null | undefined,
    to: string | null | undefined,
    kind: ChartLinkKind,
    options: { note?: string; confirmed?: boolean; evidenceId?: string | null; event?: ChartEvent },
  ) => {
    const source = from ? publicIds.get(from) : undefined;
    const target = to ? publicIds.get(to) : undefined;
    if (!source || !target || source === target) return;
    const id = `${kind}:${source}>${target}${options.note ? `:${options.note}` : ''}`;
    let link = links.get(id);
    if (!link) {
      link = { id, source, target, kind, note: options.note ?? null, confirmed: options.confirmed ?? true, evidenceIds: [], events: [] };
      links.set(id, link);
    }
    if (options.confirmed) link.confirmed = true;
    if (options.evidenceId && !link.evidenceIds.includes(options.evidenceId)) link.evidenceIds.push(options.evidenceId);
    if (options.event) link.events.push(options.event);
  };

  for (const c of callRows) {
    addLink(c.callerPhoneId, c.calleePhoneId, 'call', {
      evidenceId: c.sourceEvidenceId,
      event: { at: c.occurredAt.toISOString(), evidenceId: c.sourceEvidenceId, seconds: c.durationSeconds ?? undefined, ...(c.callType?.startsWith('SMS') && { sms: true }) },
    });
  }
  for (const t of transferRows) {
    addLink(t.fromAccountId, t.toAccountId, 'money', {
      evidenceId: t.sourceEvidenceId,
      event: { at: t.occurredAt.toISOString(), evidenceId: t.sourceEvidenceId, amount: Number(t.amount) },
    });
  }
  for (const o of ownerships) {
    addLink(o.personId, o.phoneId ?? o.bankAccountId ?? o.vehicleId, 'owns', {
      confirmed: o.confirmed,
      evidenceId: o.sourceEvidenceId,
    });
  }
  for (const a of associations) {
    addLink(a.personAId, a.personBId, 'association', { note: words(a.associationType), evidenceId: a.sourceEvidenceId });
  }
  for (const s of sightings) {
    const event = { at: s.occurredAt.toISOString(), evidenceId: s.sourceEvidenceId };
    addLink(s.personAId, s.personBId, 'seen-with', { evidenceId: s.sourceEvidenceId, event });
    addLink(s.personAId, s.locationId, 'seen-at', { evidenceId: s.sourceEvidenceId, event });
    addLink(s.personBId, s.locationId, 'seen-at', { evidenceId: s.sourceEvidenceId, event });
  }
  for (const p of places) {
    addLink(p.personId, p.locationId, 'seen-at', {
      evidenceId: p.sourceEvidenceId,
      event: { at: p.observedAt.toISOString(), evidenceId: p.sourceEvidenceId },
    });
  }

  // Files appear as nodes only where they name a person or are linked to another file; other links list them as sources.
  const fileLinks = await acceptedSourceLinks(caseId);
  const named = new Set([...mentions.map((m) => m.evidenceFileId), ...fileLinks.flatMap((l) => [l.fromVersionId, l.toVersionId])]);
  const fileIds = new Set([...[...links.values()].flatMap((l) => l.evidenceIds), ...named]);
  const files = (await prisma.evidenceFile.findMany({
    where: { id: { in: [...fileIds] }, caseId },
    select: { id: true, originalFileName: true, uploadedAt: true, ...KIND_FIELDS },
  })).map((file) => ({ ...file, originalFileName: mask(file.originalFileName) }));
  for (const f of files) {
    if (named.has(f.id) && kindOf(f) === 'EVIDENCE') addNode(f.id, 'evidence', f.originalFileName, null, false);
  }
  for (const m of mentions) addLink(m.personId, m.evidenceFileId, 'named-in', { evidenceId: m.evidenceFileId });
  for (const l of fileLinks) {
    for (const evidenceId of [l.fromVersionId, l.toVersionId]) {
      addLink(l.fromVersionId, l.toVersionId, 'file-link', { note: FILE_LINK_NOTES[l.kind], evidenceId });
    }
  }

  // The newest records are the ones kept, so when some were left out "first" cannot be known. A
  // bank or a shop that sends messages is not somebody to have started talking to.
  const cut = { call: calls.length > RECORD_LIMIT, money: transfers.length > RECORD_LIMIT };
  const datable = [...links.values()].filter(
    (l) => (l.kind === 'call' || l.kind === 'money') && !cut[l.kind] && ![l.source, l.target].some((id) => nodes.get(id)?.label.startsWith('SENDER:')),
  );

  return {
    nodes: [...nodes.values()],
    links: [...links.values()],
    evidence: files.map((f) => ({ id: f.id, fileName: f.originalFileName, uploadedAt: f.uploadedAt.toISOString(), kind: kindOf(f) })),
    truncated: calls.length > RECORD_LIMIT || transfers.length > RECORD_LIMIT,
    newContacts: incident ? newContacts(datable, incident.occurredAt) : [],
    undrawable: transferRows.filter((t) => !t.fromAccountId || !t.toAccountId).length,
  };
}
