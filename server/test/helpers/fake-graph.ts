/**
 * A graph in memory that understands the statements the projector writes for files and the links
 * between them, and the question which of those links it holds. Other statements change nothing.
 */
export interface FakeEdge { type: string; from: string; to: string; caseId: string }

export function fakeGraph() {
  const files = new Map<string, string>();
  const edges = new Map<string, FakeEdge>();
  const state = { down: false, silent: false, statements: 0 };

  async function run(cypher: string, params: Record<string, any> = {}) {
    if (state.down) throw new Error('ServiceUnavailable');
    if (state.silent) return new Promise<never>(() => {});
    state.statements++;
    const types = /\[r:([A-Z_|]+)/.exec(cypher)?.[1]?.split('|') ?? [];
    const rows: any[] = params.batch ?? [];
    if (/MERGE \(n:Evidence /.test(cypher)) for (const row of rows) files.set(row.id, row.caseId);
    else if (/DELETE r/.test(cypher) && params.caseId) {
      for (const [id, edge] of edges) if (edge.caseId === params.caseId && types.includes(edge.type)) edges.delete(id);
    } else if (/MERGE \(a\)-\[r:/.test(cypher) && /\(a:Evidence /.test(cypher)) {
      for (const row of rows) {
        if (files.get(row.fromId) !== row.caseId || files.get(row.toId) !== row.caseId) continue;
        edges.set(row.id, { type: types[0]!, from: row.fromId, to: row.toId, caseId: row.caseId });
      }
    } else if (/RETURN collect\(r\.id\) AS ids/.test(cypher)) {
      const ids = [...edges].filter(([, edge]) => edge.caseId === params.caseId && types.includes(edge.type)).map(([id]) => id);
      return { records: [{ get: () => ids }] };
    }
    return { records: [] };
  }
  return { files, edges, state, driver: { session: () => ({ run, close: async () => {} }) } };
}
