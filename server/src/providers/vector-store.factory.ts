/**
 * The configured vector store, one instance per index. `VECTOR_STORE` picks the backend;
 * nothing else in the server constructs a store.
 */
import { env } from '../env.js';
import { featureState } from '../config/features.js';
import { AppError } from '../types/app-error.js';
import prisma from '../lib/db.js';
import type { VectorStore } from './vector.store.js';
import { PineconeStore } from './pinecone.store.js';
import { PgVectorStore } from './pgvector.store.js';

type Index = 'text' | 'face';
const stores = new Map<Index, VectorStore>();

function create(index: Index): VectorStore {
  if (env.VECTOR_STORE === 'pgvector') {
    return new PgVectorStore(index, index === 'face' ? env.FACE_EMBEDDING_DIM : env.EMBEDDING_DIM, prisma);
  }
  const state = featureState(env, 'vectorStore');
  if (!state.configured) throw AppError.notConfigured('Vector search (Pinecone)', state.missing);
  return new PineconeStore(
    index === 'face' ? env.PINECONE_FACE_INDEX_NAME : (env.PINECONE_HYBRID_INDEX_NAME ?? env.PINECONE_INDEX_NAME!),
  );
}

/** Builds the backend on first use, so importing a service never needs its keys. */
function lazy(index: Index): VectorStore {
  const real = () => {
    let store = stores.get(index);
    if (!store) stores.set(index, (store = create(index)));
    return store;
  };
  return {
    upsert: async (ns, records) => real().upsert(ns, records),
    query: async (ns, req) => real().query(ns, req),
    fetch: async (ns, ids) => real().fetch(ns, ids),
    delete: async (ns, ids) => real().delete(ns, ids),
    stats: async (ns) => real().stats(ns),
  };
}

const textStore = lazy('text');
const faceStore = lazy('face');

export const getVectorStore = (): VectorStore => textStore;
export const getFaceStore = (): VectorStore => faceStore;
