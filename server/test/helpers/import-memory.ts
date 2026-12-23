/** The tables an import writes to, held in memory: a row with a fingerprint that is there already is left out, as the database does. */
type Row = Record<string, any>;

export interface ImportMemory {
  /** The evidence file under test. Updates are written into it. */
  file: Row;
  updates: Row[];
  calls: Row[];
  transactions: Row[];
  accounts: Row[];
  phones: Map<string, string>;
  events: Row[];
  towers: Row[];
  /** Accounts that belong to the case. */
  linkedAccountIds: string[];
  artifacts: Row[];
  /** Steps in the log of the file, the last one last. */
  logs: Row[];
  pages: Row[];
}

export const newMemory = (file: Row = {}): ImportMemory => ({
  file: { scanStatus: 'CLEAN', storageKey: 'k', sourceType: null, caseId: 'case-1', importSummary: null, detectedMimeType: 'text/csv', foundTable: null, ...file },
  updates: [], calls: [], transactions: [], accounts: [], phones: new Map(), events: [], towers: [], linkedAccountIds: [], artifacts: [], logs: [], pages: [],
});

/** `memory` is asked for each time, so that a test can begin with an empty one. */
export function importDatabase(memory: () => ImportMemory) {
  const addTo = (table: 'calls' | 'transactions') => async ({ data }: { data: Row[] }) => {
    const known = new Set(memory()[table].map((row) => row.rawRowHash));
    const fresh = data.filter((row) => !known.has(row.rawRowHash) && known.add(row.rawRowHash));
    memory()[table].push(...fresh);
    return { count: fresh.length };
  };
  const accountId = ({ accountNumber }: Row) => `acc-${accountNumber}`;
  const addAccount = (account: Row) => {
    if (!memory().accounts.some((one) => accountId(one) === accountId(account))) memory().accounts.push(account);
    return { id: accountId(account) };
  };
  return {
    evidenceFile: {
      findUnique: async () => memory().file,
      findUniqueOrThrow: async () => memory().file,
      update: async ({ data }: Row) => {
        memory().updates.push(data);
        Object.assign(memory().file, data);
        return memory().file;
      },
    },
    evidenceArtifact: {
      findUnique: async ({ where }: Row) => memory().artifacts.find((one) => one.storageKey === where.storageKey) ?? null,
      findFirst: async ({ where }: Row) => memory().artifacts.findLast((one) => one.kind === where.kind) ?? null,
      create: async ({ data }: Row) => (memory().artifacts.push(data), data),
    },
    evidenceStageLog: { findFirst: async ({ where }: Row) => memory().logs.findLast((one) => one.stage === where.stage) ?? null },
    evidencePage: { findMany: async () => memory().pages },
    phone: {
      createMany: async ({ data }: { data: Row[] }) => {
        for (const { number } of data) memory().phones.set(number, `phone:${number}`);
        return { count: data.length };
      },
      findMany: async ({ where }: Row) => (where.number.in as string[]).flatMap((number) => (memory().phones.has(number) ? [{ id: memory().phones.get(number)!, number }] : [])),
    },
    phoneDeviceHistory: { upsert: async () => ({}), updateMany: async () => ({ count: 0 }) },
    callRecord: { createMany: addTo('calls') },
    cellTower: {
      createMany: async ({ data }: { data: Row[] }) => {
        const fresh = data.filter((tower) => !memory().towers.some((one) => one.cellId === tower.cellId && one.lac === tower.lac));
        memory().towers.push(...fresh);
        return { count: fresh.length };
      },
    },
    transaction: {
      createMany: addTo('transactions'),
      findMany: async ({ where }: Row) => memory().transactions.filter((row) => where.rawRowHash.in.includes(row.rawRowHash)
        && where.OR.some((side: Row) => Object.entries(side).every(([name, value]) => row[name] === value))),
    },
    bankAccount: {
      findFirst: async ({ where }: Row) => (memory().linkedAccountIds.includes(where.id) ? { id: where.id } : null),
      upsert: async ({ create }: Row) => addAccount(create),
      createMany: async ({ data }: { data: Row[] }) => (data.forEach(addAccount), { count: data.length }),
      findMany: async ({ where }: Row) => memory().accounts.filter(({ accountNumber }) => where.accountNumber.in.includes(accountNumber)).map((one) => ({ ...one, id: accountId(one) })),
    },
    outboxEvent: { create: async ({ data }: Row) => void memory().events.push(data) },
    caseNarrativeEmbedding: { findMany: async () => [] },
    person: { findMany: async () => [] },
  };
}
