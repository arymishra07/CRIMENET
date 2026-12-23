import type { VectorStore, VectorRecord, VectorQuery } from '../providers/vector.store.js';

function cosine(a: number[], b: number[]): number {
  const dot = a.reduce((sum, v, i) => sum + v * (b[i] ?? 0), 0);
  const norm = Math.hypot(...a) * Math.hypot(...b);
  return norm === 0 ? 0 : dot / norm;
}

function matches(metadata: Record<string, unknown>, filter: Record<string, unknown> = {}): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (condition === null || typeof condition !== 'object') return metadata[key] === condition;
    return Object.entries(condition).every(([op, value]) => {
      if (op === '$eq') return metadata[key] === value;
      if (op === '$ne') return metadata[key] !== value;
      if (op === '$in' && Array.isArray(value)) return value.includes(metadata[key]);
      throw new Error(`Unsupported vector filter operator ${op} on "${key}"`);
    });
  });
}

/**
 * In-memory VectorStore implementation for tests.
 * Implements the VectorStore interface for isolated tests.
 */
export class FakeVectorStore implements VectorStore {
  public data: Record<string, Record<string, VectorRecord>> = {};

  private ns(namespace: string): Record<string, VectorRecord> {
    if (!this.data[namespace]) this.data[namespace] = {};
    return this.data[namespace]!;
  }

  async upsert(namespace: string, records: VectorRecord[]): Promise<void> {
    const ns = this.ns(namespace);
    for (const r of records) {
      ns[r.id] = r;
    }
  }

  async query(namespace: string, req: VectorQuery): Promise<VectorRecord[]> {
    return Object.values(this.ns(namespace))
      .filter((r) => matches(r.metadata ?? {}, req.filter))
      .map((r) => ({ ...r, score: cosine(req.vector, r.values) }))
      .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
      .slice(0, req.topK);
  }

  async fetch(namespace: string, ids: string[]): Promise<VectorRecord[]> {
    const ns = this.ns(namespace);
    return ids.map(id => ns[id]).filter(Boolean) as VectorRecord[];
  }

  async delete(namespace: string, ids: string[]): Promise<void> {
    const ns = this.ns(namespace);
    for (const id of ids) delete ns[id];
  }

  async stats(namespace: string): Promise<any> {
    const ns = this.ns(namespace);
    return { totalRecordCount: Object.keys(ns).length };
  }
}

/**
 * Fake Pinecone SDK index that enforces SDK 9 argument validation.
 * Used to ensure our PineconeStore wrapper passes { records } / { ids } objects
 * rather than raw arrays.
 */
export class FakePineconeIndex {
  public data: Record<string, Record<string, any>> = {};

  namespace(ns: string) {
    if (!this.data[ns]) this.data[ns] = {};
    const nsData = this.data[ns]!;

    return {
      upsert: async (args: any) => {
        if (Array.isArray(args)) throw new Error('PineconeArgumentError: array passed instead of { records }');
        if (!args || !args.records) throw new Error('PineconeArgumentError: missing records key');
        for (const r of args.records) {
          nsData[r.id] = r;
        }
      },
      fetch: async (args: any) => {
        if (Array.isArray(args)) throw new Error('PineconeArgumentError: array passed instead of { ids }');
        if (!args || !args.ids) throw new Error('PineconeArgumentError: missing ids key');
        const result: any = {};
        for (const id of args.ids) {
          if (nsData[id]) result[id] = nsData[id];
        }
        return { records: result };
      },
      deleteMany: async (args: any) => {
        if (Array.isArray(args)) throw new Error('PineconeArgumentError: array passed instead of { ids }');
        if (!args || !args.ids) throw new Error('PineconeArgumentError: missing ids key');
        for (const id of args.ids) delete nsData[id];
      },
      query: async (_args: any) => {
        return { matches: [] };
      },
      describeIndexStats: async () => {
        return { totalRecordCount: Object.keys(nsData).length };
      }
    };
  }
}
