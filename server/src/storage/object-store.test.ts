/** What goes to the store, and that each write and removal was written down first. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';

const sent: Array<Record<string, unknown>> = [];
const order: unknown[] = [];
let fails: Error | null = null;
let away = false;
mock.module('../lib/db.js', () => ({
  default: {
    announcedWrite: {
      create: async ({ data }: { data: object }) => {
        if (away) throw new Error('The database is away');
        order.push(data);
        return { id: 'n1' };
      },
      updateMany: async ({ data }: { data: { failed: boolean } }) => void order.push(data.failed ? 'failed' : 'ended'),
    },
  },
}));
mock.module('@aws-sdk/lib-storage', () => ({
  Upload: class {
    constructor(options: { params: Record<string, unknown> }) {
      sent.push(options.params);
    }
    done = async () => {
      order.push('stored');
      if (fails) throw fails;
    };
  },
}));

process.env.S3_SSE = '';
const { removeStored, uploadStream } = await import('./object-store.js');

beforeEach(() => {
  order.length = 0;
  fails = null;
  away = false;
});

describe('uploadStream', () => {
  it('sends no encryption header by default, which local storage and R2 refuse', async () => {
    await uploadStream('k', Buffer.from('x'), 'text/plain');
    expect(sent[0]).not.toHaveProperty('ServerSideEncryption');
  });

  it('is written down before the bytes go, and what became of it afterwards', async () => {
    await uploadStream('quarantine/e/original.pdf', Buffer.from('x'), 'text/plain');
    expect(order).toEqual([{ storageKey: 'quarantine/e/original.pdf', kind: 'WRITE' }, 'stored', 'ended']);
    order.length = 0;
    fails = new Error('no route to host');
    await expect(uploadStream('k', Buffer.from('x'), 'text/plain')).rejects.toThrow('no route');
    expect(order.at(-1)).toBe('failed');
  });

  it('does not happen when it cannot be written down', async () => {
    away = true;
    await expect(uploadStream('k', Buffer.from('x'), 'text/plain')).rejects.toThrow('away');
    expect(order).toEqual([]);
  });
});

describe('removeStored', () => {
  it('never takes out an original, or a name that only looks like a copy', async () => {
    for (const key of ['cases/c1/evidence/e1/original.pdf', 'exports/c1/x.zip', 'working/../cases/c1/x', 'quarantine/', 'cases/working/e1/x', '']) {
      await expect(removeStored(key)).rejects.toThrow('An original is never removed.');
    }
    expect(order).toEqual([]);
  });
});
