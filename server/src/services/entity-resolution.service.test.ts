/**
 * Who is one person. Runs on an in-memory stand-in for the database: it never connects to one.
 */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

type Row = Record<string, any>;
const hindi: Record<string, string> = { 'रवि कुमार': 'ravi kumar' };
mock.module('../nlp/transliterate.service.js', () => ({
  transliterateIndicToLatin: async (text: string) => hindi[text] ?? text.toLowerCase(),
}));

let tables: Record<string, Row[]> = {};
let next = 0;
const of = (name: string) => (tables[name] ??= []);

/** The relations the queries under test walk through. */
const RELATIONS: Record<string, (row: Row) => Row[] | Row | null> = {
  caseLinks: (p) => of('personCase').filter((r) => r.personId === p.id),
  mentions: (p) => of('personEvidenceMention').filter((r) => r.personId === p.id),
  nameReadings: (p) => of('personNameReading').filter((r) => r.personId === p.id),
  mergedInto: (p) => of('person').find((r) => r.id === p.mergedIntoId) ?? null,
  mergesAsTarget: (p) => of('personMerge').filter((r) => r.targetId === p.id && !r.undoneAt),
};

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    if (want === undefined) return true;
    if (key === 'OR') return (want as Row[]).some((branch) => matches(row, branch));
    if (key === 'person') return matches(of('person').find((p) => p.id === row.personId)!, want);
    if (key === 'evidenceFile') return matches(of('evidenceFile').find((f) => f.id === row.evidenceFileId)!, want);
    const value = key in RELATIONS ? RELATIONS[key]!(row) : (row[key] ?? null);
    if (want === null || typeof want !== 'object') return value === want;
    if ('some' in want) return (value as Row[]).some((r) => matches(r, want.some));
    if ('none' in want) return !(value as Row[]).some((r) => matches(r, want.none));
    if ('in' in want) return want.in.includes(value);
    if ('not' in want) return value !== want.not;
    if ('lt' in want) return (value as number) < want.lt;
    return value !== null && matches(value as Row, want);
  });
}

/** Rows come back with every relation a query selects, filtered by nothing further. */
function shaped(row: Row, args: Row): Row {
  const wanted = { ...args.include, ...args.select };
  const out: Row = { ...row };
  for (const [key, how] of Object.entries(wanted)) {
    if (key === 'person') out.person = shaped(of('person').find((p) => p.id === row.personId)!, how as Row);
    else if (key === 'unmaskLogs') out.unmaskLogs = [];
    else if (key in RELATIONS) out[key] = (RELATIONS[key]!(row) as Row[]).filter((r) => matches(r, (how as Row).where));
  }
  return out;
}

function create(name: string, data: Row): Row {
  const { caseLinks, ...own } = data;
  const row: Row = { id: `${name}-${(next += 1)}`, mergedIntoId: null, aliases: [], createdAt: new Date(2026, 0, next), ...own };
  of(name).push(row);
  if (caseLinks) create('personCase', { sensitivity: 'NONE', ...caseLinks.create, personId: row.id });
  return row;
}

const model = (name: string) => ({
  findMany: async (args: Row = {}) => of(name).filter((r) => matches(r, args.where)).map((r) => shaped(r, args)),
  findFirst: async (args: Row = {}) => of(name).find((r) => matches(r, args.where)) ?? null,
  findUnique: async (args: Row) => of(name).find((r) => matches(r, args.where)) ?? null,
  findUniqueOrThrow: async (args: Row) => of(name).find((r) => matches(r, args.where))!,
  count: async (args: Row = {}) => of(name).filter((r) => matches(r, args.where)).length,
  create: async ({ data }: Row) => create(name, data),
  update: async ({ where, data }: Row) => Object.assign(of(name).find((r) => r.id === where.id)!, data),
  updateMany: async ({ where, data }: Row) => {
    const found = of(name).filter((r) => matches(r, where));
    found.forEach((r) => Object.assign(r, data));
    return { count: found.length };
  },
  delete: async ({ where }: Row) => void of(name).splice(of(name).findIndex((r) => r.id === where.id), 1),
  upsert: async ({ where, create: data }: Row) => {
    const key = (Object.values(where)[0] ?? {}) as Row;
    return of(name).find((r) => matches(r, key)) ?? create(name, data);
  },
});

const db: any = new Proxy(
  {
    $executeRaw: async () => 1,
    $queryRaw: async (_sql: unknown, id: string, name: string) =>
      of('person').filter((p) => p.id !== id && !p.mergedIntoId && p.nameNormalized === name).map((p) => ({ id: p.id })),
    $transaction: async (work: (tx: unknown) => unknown) => work(db),
  } as Row,
  { get: (target, name: string) => (name === 'then' ? undefined : (target[name] ?? model(name))) },
);
mock.module('../lib/db.js', () => ({ default: db }));
mock.module('../vector-search/face-vector.service.js', () => ({ fetchFaceVector: async () => undefined, searchFacesScoped: async () => ({ matches: [] }) }));
const audits: Row[] = [];
mock.module('../audit/audit.service.js', () => ({
  audit: { record: async () => {}, recordRead: async () => {} },
  logAuditAction: async (event: Row) => void audits.push(event),
}));
mock.module('../auth/case-guard.js', () => ({ authoriseCase: async () => {} }));
mock.module('../auth/session-user.js', () => ({ sessionUser: () => ({ id: 'officer-1', role: 'SUPERVISOR' }) }));
mock.module('../ledger/ledger-client.service.js', () => ({ anchorOnLedger: async () => ({}) }));

const { resolveExtractedPersons } = await import('./entity-resolution.service.js');
const { suggestMatches } = await import('../entity-resolution/suggest-matches.service.js');
const controller = await import('../controllers/entity-resolution.controller.js');

async function read(fileId: string, name: string, role = 'ASSOCIATE') {
  if (!of('evidenceFile').some((f) => f.id === fileId)) of('evidenceFile').push({ id: fileId, caseId: 'case-1' });
  const [found] = await resolveExtractedPersons([name], 'case-1', fileId, new Map([[name, role as never]]));
  // Postgres would join the case on; the matching reads it from the link.
  for (const link of of('personCase')) link.case ??= { policeStationId: 'ps-1', latitude: null, longitude: null };
  for (const person of of('person')) Object.assign(person, { ownershipClaims: [], faceEmbeddings: [], isMinor: false });
  await suggestMatches('case-1', [found.id]);
  return found.id as string;
}
const call = async (handler: (req: any, res: any) => Promise<void>, id: string, body?: Row) => {
  const res: Row = { status: () => res, json: () => res, send: () => res };
  await handler({ params: { id }, body, query: {} }, res);
};
const pending = () => of('entityResolutionCandidate').filter((c) => c.status === 'PENDING');
const projections = () => of('outboxEvent').filter((e) => e.topic === 'graph.project').length;

beforeEach(() => {
  tables = {};
  audits.length = 0;
  of('user').push({ id: 'officer-1', role: 'SUPERVISOR', banned: false });
});

describe('a name alone never joins records', () => {
  it('keeps two unrelated people with one name apart, and asks an officer', async () => {
    const first = await read('fir-1', 'Ravi Kumar', 'WITNESS');
    const second = await read('fir-2', 'Ravi Kumar', 'SUSPECT');
    expect(second).not.toBe(first);
    expect(of('person')).toHaveLength(2);
    expect(of('person').every((p) => p.mergedIntoId === null)).toBe(true);
    expect(of('personCase').map((l) => [l.personId, l.role])).toEqual([[first, 'WITNESS'], [second, 'SUSPECT']]);
    expect(pending()).toHaveLength(1);
  });

  it('adds nothing when the same file is read again', async () => {
    const first = await read('fir-1', 'Ravi Kumar');
    expect(await read('fir-1', 'Ravi Kumar')).toBe(first);
    expect(of('person')).toHaveLength(1);
    expect(of('personNameReading')).toHaveLength(1);
  });

  it('keeps the Hindi and English spellings as written, and only proposes the link', async () => {
    const english = await read('fir-1', 'Ravi Kumar');
    const other = await read('fir-2', 'रवि कुमार');
    expect(other).not.toBe(english);
    expect(of('personNameReading').map((r) => r.wording)).toEqual(['Ravi Kumar', 'रवि कुमार']);
    expect(pending()).toHaveLength(1);
  });
});

describe('an officer decides', () => {
  it('needs a reason to link, to refuse and to undo', async () => {
    await read('fir-1', 'Ravi Kumar');
    await read('fir-2', 'Ravi Kumar');
    const id = pending()[0]!.id;
    await expect(call(controller.confirmCandidate, id, {})).rejects.toThrow('reason');
    await expect(call(controller.rejectCandidate, id, { reason: '  ' })).rejects.toThrow('reason');
    expect(of('person').every((p) => p.mergedIntoId === null)).toBe(true);
  });

  it('links with an audit entry and a graph refresh, and undoes it for good', async () => {
    const first = await read('fir-1', 'Ravi Kumar');
    const second = await read('fir-2', 'Ravi Kumar', 'SUSPECT');
    await call(controller.confirmCandidate, pending()[0]!.id, { reason: 'Same phone on both forms' });
    const [merge] = of('personMerge');
    expect(of('person').find((p) => p.id === second)!.mergedIntoId).toBe(first);
    expect(projections()).toBe(1);
    expect(audits.at(-1)!.metadata).toMatchObject({ decision: 'LINK', reason: 'Same phone on both forms' });

    // Reading the merged record's file again must find it, not make a third one.
    expect(await read('fir-2', 'Ravi Kumar', 'SUSPECT')).toBe(first);
    expect(of('person')).toHaveLength(2);

    // Whoever joined two people does not take that back alone.
    await expect(call(controller.undoMerge, merge!.id, { reason: 'Different fathers' })).rejects.toThrow('somebody else has to undo it');
    merge!.mergedById = 'officer-2';
    await expect(call(controller.undoMerge, merge!.id, {})).rejects.toThrow('reason');
    await call(controller.undoMerge, merge!.id, { reason: 'Different fathers' });
    expect(of('person').find((p) => p.id === second)!.mergedIntoId).toBeNull();
    expect(of('personCase').find((l) => l.personId === second)!.role).toBe('SUSPECT');
    expect(of('personEvidenceMention').filter((m) => m.personId === second).map((m) => m.evidenceFileId)).toEqual(['fir-2']);
    expect(projections()).toBe(2);
    expect(audits.at(-1)!.metadata).toMatchObject({ decision: 'UNDO', reason: 'Different fathers' });
    expect(await read('fir-2', 'Ravi Kumar', 'SUSPECT')).toBe(second);
    expect(pending()).toHaveLength(0);
  });

  it('does not bring a refused link back through a third record', async () => {
    await read('fir-1', 'Ravi Kumar');
    await read('fir-2', 'Ravi Kumar');
    await call(controller.rejectCandidate, pending()[0]!.id, { reason: 'Different people' });
    const [first, second] = of('person').map((p) => p.id);
    const third = await read('fir-3', 'Ravi Kumar');
    const withThird = (other: string) => pending().find((c) => [c.sourcePersonId, c.candidatePersonId].includes(other))!;
    const second3 = withThird(second!);
    await call(controller.confirmCandidate, withThird(first!).id, { reason: 'Same address' });

    // The third record is now part of the first, so joining it to the second would join the refused pair.
    await expect(call(controller.confirmCandidate, second3.id, { reason: 'Looks alike' })).rejects.toThrow('not the same person');

    of('entityResolutionCandidate').splice(of('entityResolutionCandidate').indexOf(second3), 1);
    const before = pending().length;
    await suggestMatches('case-1', [second!]);
    expect(pending()).toHaveLength(before);
    expect(third).toBeDefined();
  });
});

describe('links made by name before this change', () => {
  it('flags them for review and changes nothing', async () => {
    const { oldNameLinks } = await import('../entity-resolution/old-links.service.js');
    of('evidenceFile').push({ id: 'a', caseId: 'case-1' }, { id: 'b', caseId: 'case-1' });
    const person = create('person', { fullName: 'Ravi Kumar', identitySource: 'FIR_INFERRED', isMinor: false });
    for (const role of ['WITNESS', 'SUSPECT']) create('personCase', { personId: person.id, caseId: 'case-1', role, sensitivity: 'NONE' });
    for (const evidenceFileId of ['a', 'b']) create('personEvidenceMention', { personId: person.id, evidenceFileId, confidence: 1 });
    const stored = () => JSON.stringify(Object.entries(tables).filter(([, rows]) => rows.length > 0));
    const before = stored();

    expect(await oldNameLinks('case-1')).toEqual([{ personId: person.id, fullName: 'Ravi Kumar', files: 2, roleConflict: true }]);
    expect(stored()).toBe(before);
  });

  it('flags nothing read after this change', async () => {
    const { oldNameLinks } = await import('../entity-resolution/old-links.service.js');
    await read('fir-1', 'Ravi Kumar');
    await read('fir-2', 'Ravi Kumar');
    expect(await oldNameLinks('case-1')).toEqual([]);
    await call(controller.confirmCandidate, pending()[0]!.id, { reason: 'Same phone' });
    expect(await oldNameLinks('case-1')).toEqual([]);
  });
});
