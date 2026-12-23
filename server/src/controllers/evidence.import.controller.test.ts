import { beforeEach, describe, expect, mock, test } from 'bun:test';
import type { NextFunction, Request, Response } from 'express';
import { Readable } from 'stream';

let committed: unknown[][] = [];
let ingested: Array<{ sourceType?: string; fileName: string }> = [];

mock.module('../lib/db.js', () => ({ default: {} }));
mock.module('../importers/import.service.js', () => ({
  previewImport: async () => ({}),
  commitImport: async (...args: unknown[]) => {
    committed.push(args);
    return { inserted: 1 };
  },
}));
mock.module('../repositories/evidence-file.repository.js', () => ({ getCaseById: async () => ({ id: 'case-1' }) }));
mock.module('../evidence/evidence-intake.service.js', () => ({
  ingest: async (args: { sourceType?: string; fileName: string; stream: Readable }) => {
    args.stream.resume();
    ingested.push({ sourceType: args.sourceType, fileName: args.fileName });
    return { id: 'ev-1', processingStatus: 'UPLOADED', sourceType: args.sourceType ?? null };
  },
}));

const { importCommitController } = await import('./import.controller.js');
const { uploadEvidenceCases } = await import('./evidence.controller.js');

function response(done: () => void = () => {}) {
  const res = {
    status() { return this; },
    json() { done(); return this; },
  };
  return res as unknown as Response;
}

beforeEach(() => {
  committed = [];
  ingested = [];
});

describe('import commit', () => {
  test('takes the requester from the session', async () => {
    let failure: unknown;
    await new Promise<void>((resolve) => {
      const next: NextFunction = (err?: unknown) => { failure = err; resolve(); };
      const req = { params: { id: 'ev-1' }, session: { user: { id: 'officer-7' } }, body: {} } as unknown as Request;
      importCommitController(req, response(resolve), next);
    });
    expect(failure).toBeUndefined();
    expect(committed[0]?.[3]).toBe('officer-7');
  });
});

function upload(parts: Array<[string, string]>, query: Record<string, string> = {}) {
  const boundary = 'XBOUNDARY';
  const body = parts
    .map(([name, value]) =>
      name === 'file'
        ? `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="calls.csv"\r\nContent-Type: text/csv\r\n\r\n${value}\r\n`
        : `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    )
    .join('');
  const req = Object.assign(Readable.from([Buffer.from(`${body}--${boundary}--\r\n`)]), {
    headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
    params: { caseId: 'case-1' },
    query,
    session: { user: { id: 'u1', role: 'INSPECTOR' } },
  }) as unknown as Request;
  return uploadEvidenceCases(req, response());
}

describe('upload', () => {
  test('passes the declared source type on to intake', async () => {
    await upload([['sourceType', 'CDR'], ['file', 'a,b']]);
    await upload([['file', 'a,b']], { sourceType: 'BANK_STATEMENT' });
    await upload([['file', 'a,b']]);
    expect(ingested.map((i) => i.sourceType)).toEqual(['CDR', 'BANK_STATEMENT', undefined]);
  });

  test('refuses an unknown source type', async () => {
    await expect(upload([['sourceType', 'NONSENSE'], ['file', 'a,b']])).rejects.toBeDefined();
    await expect(upload([['file', 'a,b']], { sourceType: 'NONSENSE' })).rejects.toBeDefined();
    expect(ingested).toEqual([]);
  });
});
