export type VectorMetadata = {
  caseId?: string;
  evidenceFileId?: string;
  chunkId?: string;
  page?: number;
  chunkIndex?: number;
  text?: string;
  classification?: string;
  embeddingModel?: string;
  engine?: string;
  version?: string;
  [key: string]: any; // Allow domain-specific metadata (like factId, type)
};

export interface VectorRecord {
  id: string;
  values: number[];
  sparseValues?: {
    indices: number[];
    values: number[];
  };
  score?: number;
  metadata?: VectorMetadata;
}

export interface VectorQuery {
  vector: number[];
  sparse?: {
    indices: number[];
    values: number[];
  };
  topK: number;
  filter?: Record<string, any> & { textQuery?: string };
}

export interface VectorStore {
  upsert(namespace: string, records: VectorRecord[]): Promise<void>;
  query(namespace: string, req: VectorQuery): Promise<VectorRecord[]>;
  fetch(namespace: string, ids: string[]): Promise<VectorRecord[]>;
  delete(namespace: string, ids: string[]): Promise<void>;
  stats(namespace: string): Promise<any>;
}
