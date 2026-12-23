/**
 * VectorStore on Postgres + pgvector (cosine similarity, exact search inside a namespace).
 * One table holds every index; the vector length is checked against the configured dimension.
 */
import { Prisma } from '../generated/prisma/client.js';
import type { PrismaClient } from '../generated/prisma/client.js';
import type { VectorStore, VectorRecord, VectorQuery, VectorMetadata } from './vector.store.js';

type Db = Pick<PrismaClient, '$queryRaw' | '$executeRaw'>;

interface Row {
  id: string;
  embedding: string;
  metadata: VectorMetadata;
  score?: number;
}

const toLiteral = (values: number[]) => `[${values.join(',')}]`;
const toRecord = (row: Row): VectorRecord => ({
  id: row.id,
  values: JSON.parse(row.embedding) as number[],
  metadata: row.metadata,
  ...(row.score === undefined ? {} : { score: Number(row.score) }),
});

function contains(key: string, value: unknown) {
  return Prisma.sql`metadata @> ${JSON.stringify({ [key]: value })}::jsonb`;
}

/** Pinecone-style filter to SQL. An operator that cannot be applied is an error, never ignored. */
function filterSql(filter: Record<string, unknown> | undefined): Prisma.Sql {
  const clauses: Prisma.Sql[] = [];
  for (const [key, condition] of Object.entries(filter ?? {})) {
    if (condition === null || typeof condition !== 'object') {
      clauses.push(contains(key, condition));
      continue;
    }
    for (const [op, value] of Object.entries(condition)) {
      if (op === '$eq') clauses.push(contains(key, value));
      else if (op === '$ne') clauses.push(Prisma.sql`NOT (${contains(key, value)})`);
      else if (op === '$in' && Array.isArray(value)) {
        clauses.push(value.length ? Prisma.sql`(${Prisma.join(value.map((v) => contains(key, v)), ' OR ')})` : Prisma.sql`FALSE`);
      } else throw new Error(`Unsupported vector filter operator ${op} on "${key}"`);
    }
  }
  return clauses.length ? Prisma.sql`AND ${Prisma.join(clauses, ' AND ')}` : Prisma.empty;
}

export class PgVectorStore implements VectorStore {
  constructor(
    private readonly indexName: string,
    private readonly dimension: number,
    private readonly db: Db,
  ) {}

  private check(values: number[]) {
    if (values.length !== this.dimension || !values.every(Number.isFinite)) {
      throw new Error(`Index "${this.indexName}" needs ${this.dimension} dimensions of finite numbers, got ${values.length}`);
    }
  }

  async upsert(namespace: string, records: VectorRecord[]): Promise<void> {
    for (const record of records) this.check(record.values);
    for (const record of records) {
      await this.db.$executeRaw`
        INSERT INTO vector_record (index_name, namespace, id, embedding, metadata, updated_at)
        VALUES (${this.indexName}, ${namespace}, ${record.id}, ${toLiteral(record.values)}::vector,
                ${JSON.stringify(record.metadata ?? {})}::jsonb, now())
        ON CONFLICT (index_name, namespace, id)
        DO UPDATE SET embedding = EXCLUDED.embedding, metadata = EXCLUDED.metadata, updated_at = now()`;
    }
  }

  async query(namespace: string, req: VectorQuery): Promise<VectorRecord[]> {
    this.check(req.vector);
    const vector = toLiteral(req.vector);
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT id, embedding::text AS embedding, metadata, 1 - (embedding <=> ${vector}::vector) AS score
      FROM vector_record
      WHERE index_name = ${this.indexName} AND namespace = ${namespace} ${filterSql(req.filter)}
      ORDER BY embedding <=> ${vector}::vector, id
      LIMIT ${req.topK}`;
    return rows.map(toRecord);
  }

  async fetch(namespace: string, ids: string[]): Promise<VectorRecord[]> {
    if (ids.length === 0) return [];
    const rows = await this.db.$queryRaw<Row[]>`
      SELECT id, embedding::text AS embedding, metadata FROM vector_record
      WHERE index_name = ${this.indexName} AND namespace = ${namespace} AND id IN (${Prisma.join(ids)})`;
    return rows.map(toRecord);
  }

  async delete(namespace: string, ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.db.$executeRaw`
      DELETE FROM vector_record
      WHERE index_name = ${this.indexName} AND namespace = ${namespace} AND id IN (${Prisma.join(ids)})`;
  }

  async stats(namespace: string): Promise<{ totalRecordCount: number; dimension: number }> {
    const [row] = await this.db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM vector_record
      WHERE index_name = ${this.indexName} AND namespace = ${namespace}`;
    return { totalRecordCount: row?.count ?? 0, dimension: this.dimension };
  }
}
