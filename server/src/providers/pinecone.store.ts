import type { Pinecone } from '@pinecone-database/pinecone';
import { getPineconeClient } from './pinecone.client.js';
import type { VectorStore, VectorRecord, VectorQuery } from './vector.store.js';
import crypto from 'node:crypto';
import { logger } from '../utils/logger.js';

export const generateDeterministicId = (evidenceFileId: string, chunkIndex: number, contentHash: string): string => {
  const NAMESPACE = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
  const name = `${evidenceFileId}:${chunkIndex}:${contentHash}`;
  
  // UUID v5 implementation
  const hmac = crypto.createHash('sha1');
  hmac.update(Buffer.from(NAMESPACE.replace(/-/g, ''), 'hex'));
  hmac.update(name);
  const hash = hmac.digest();
  
  hash[6] = (hash[6]! & 0x0f) | 0x50; // version 5
  hash[8] = (hash[8]! & 0x3f) | 0x80; // variant
  
  return `${hash.toString('hex', 0, 4)}-${hash.toString('hex', 4, 6)}-${hash.toString('hex', 6, 8)}-${hash.toString('hex', 8, 10)}-${hash.toString('hex', 10, 16)}`;
};

const BATCH_SIZE = 100;
const MAX_RETRIES = 5;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function withBackoff<T>(operation: () => Promise<T>): Promise<T> {
  let retries = 0;
  while (true) {
    try {
      return await operation();
    } catch (error: any) {
      if (retries >= MAX_RETRIES) throw error;
      
      const isRateLimit = error.status === 429 || error.status >= 500;
      if (!isRateLimit) throw error;
      
      const delay = Math.pow(2, retries) * 1000 + Math.random() * 1000;
      logger.warn(`Pinecone request failed, retrying in ${Math.round(delay)}ms...`);
      await sleep(delay);
      retries++;
    }
  }
}

export class PineconeStore implements VectorStore {
  private pc: Pinecone;
  private indexName: string;

  constructor(indexName: string, client: Pinecone = getPineconeClient()) {
    this.pc = client;
    this.indexName = indexName;
  }

  async upsert(namespace: string, records: VectorRecord[]): Promise<void> {
    if (!Array.isArray(records)) {
      throw new Error('records must be an array');
    }

    const index = this.pc.index(this.indexName).namespace(namespace);

    for (let i = 0; i < records.length; i += BATCH_SIZE) {
      const batch = records.slice(i, i + BATCH_SIZE);
      await withBackoff(async () => {
        // SDK 9 strictly requires { records } object
        await index.upsert({ records: batch });
      });
    }
  }

  async query(namespace: string, req: VectorQuery): Promise<VectorRecord[]> {
    const index = this.pc.index(this.indexName).namespace(namespace);
    
    return await withBackoff(async () => {
      const result = await index.query({
        vector: req.vector,
        sparseVector: req.sparse,
        topK: req.topK,
        filter: req.filter,
        includeMetadata: true,
      });

      return (result.matches || []).map(m => ({
        id: m.id,
        values: (m.values || []) as number[],
        sparseValues: m.sparseValues as any,
        score: m.score,
        metadata: m.metadata as any
      }));
    });
  }

  async fetch(namespace: string, ids: string[]): Promise<VectorRecord[]> {
    if (!Array.isArray(ids)) {
      throw new Error('ids must be an array');
    }

    if (ids.length === 0) return [];

    const index = this.pc.index(this.indexName).namespace(namespace);
    return await withBackoff(async () => {
      // SDK 9 strictly requires { ids }
      const result = await index.fetch({ ids });
      return Object.values(result.records).map((r: any) => ({
        id: r.id,
        values: (r.values || []) as number[],
        sparseValues: r.sparseValues as any,
        metadata: r.metadata as any
      }));
    });
  }

  async delete(namespace: string, ids: string[]): Promise<void> {
    if (!Array.isArray(ids)) {
      throw new Error('ids must be an array');
    }

    if (ids.length === 0) return;

    const index = this.pc.index(this.indexName).namespace(namespace);
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const batch = ids.slice(i, i + BATCH_SIZE);
      await withBackoff(async () => {
        // SDK 9 strictly requires { ids }
        await index.deleteMany({ ids: batch });
      });
    }
  }

  async stats(namespace: string): Promise<any> {
    const index = this.pc.index(this.indexName).namespace(namespace);
    return await withBackoff(async () => {
      return await index.describeIndexStats();
    });
  }
}
