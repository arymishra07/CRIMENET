/** The tables a rehearsal needs, in memory. Transactions run one after the other and are undone when they fail. */
type Row = Record<string, any>;

const matches = (row: Row, where: Row = {}): boolean => Object.entries(where).every(([key, value]) => {
  if (key === 'AND') return value.every((one: Row) => matches(row, one));
  if (key === 'OR') return value.some((one: Row) => matches(row, one));
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    if ('in' in value) return value.in.includes(row[key]);
    if ('notIn' in value) return !value.notIn.includes(row[key]);
    if ('not' in value) return row[key] !== value.not;
    if ('gt' in value) return row[key] > value.gt;
    return matches(row, value); // a compound key
  }
  return row[key] === value;
});
const write = (row: Row, data: Row) => {
  for (const [key, value] of Object.entries(data)) row[key] = value !== null && typeof value === 'object' && 'increment' in value ? (row[key] ?? 0) + value.increment : value;
};

export function erasureMemory() {
  const store: Record<string, Row[]> = { case: [], user: [], erasureRequest: [], erasureStep: [], caseAssignment: [], breakGlassGrant: [] };
  const state = { inTransaction: false };
  const table = (name: string) => {
    const rows = () => store[name]!;
    const one = async ({ where }: Row) => {
      const key = where.requestId_run_place;
      const row = rows().find((candidate) => matches(candidate, key ?? where));
      return row ? structuredClone(row) : null;
    };
    const many = async ({ where, orderBy }: Row = {}) => {
      const found = rows().filter((row) => matches(row, where)).map((row) => structuredClone(row));
      const [by] = Object.keys(orderBy ?? {});
      return by ? found.sort((a, b) => (a[by] < b[by] ? -1 : 1) * (orderBy[by] === 'desc' ? -1 : 1)) : found;
    };
    return {
      findUnique: one,
      findFirst: one,
      findUniqueOrThrow: async (query: Row) => {
        const row = await one(query);
        if (!row) throw Object.assign(new Error('No record was found'), { code: 'P2025' });
        return row;
      },
      findMany: many,
      create: async ({ data }: Row) => {
        const row = { id: `${name}-${rows().length + 1}`, createdAt: new Date(), ...data };
        rows().push(row);
        return structuredClone(row);
      },
      createMany: async ({ data }: Row) => void rows().push(...data.map((row: Row) => ({ attempts: 0, reported: null, found: null, problem: null, ...row }))),
      update: async ({ where, data }: Row) => write(rows().find((row) => matches(row, where.requestId_run_place ?? where))!, data),
      updateMany: async ({ where, data }: Row) => {
        const found = rows().filter((row) => matches(row, where));
        for (const row of found) write(row, data);
        return { count: found.length };
      },
      // There on purpose: a call to one of these has to be seen.
      delete: async () => { throw new Error(`${name} was to be deleted`); },
      deleteMany: async () => { throw new Error(`${name} were to be deleted`); },
    };
  };
  const db: Row = Object.fromEntries(Object.keys(store).map((name) => [name, table(name)]));
  // The only raw statement of the rehearsal: the case row, locked.
  db.$queryRaw = async (_sql: TemplateStringsArray, caseId: string) => store.case!.filter(({ id }) => id === caseId).map(({ legalHold }) => ({ legalHold }));
  let last: Promise<unknown> = Promise.resolve();
  db.$transaction = (work: (tx: Row) => Promise<unknown>) => {
    const result = last.then(async () => {
      const before = structuredClone(store);
      state.inTransaction = true;
      try {
        return await work(db);
      } catch (error) {
        Object.assign(store, before);
        throw error;
      } finally {
        state.inTransaction = false;
      }
    });
    last = result.catch(() => {});
    return result;
  };
  return { db, store, state };
}
