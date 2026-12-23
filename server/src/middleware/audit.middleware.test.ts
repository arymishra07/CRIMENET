import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { EventEmitter } from 'node:events';
import type { Request, Response } from 'express';

let rows: Record<string, unknown>[] = [];

mock.module('../lib/db.js', () => ({
  default: {
    $transaction: async (run: (tx: unknown) => Promise<void>) =>
      run({
        $executeRaw: async () => 0,
        auditLog: {
          findFirst: async () => null,
          create: async ({ data }: { data: Record<string, unknown> }) => void rows.push(data),
        },
      }),
  },
}));

const { withAudit } = await import('./audit.middleware.js');
const { auditContextStorage } = await import('./audit-context.middleware.js');
const { audit } = await import('../audit/audit.service.js');

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

async function request(
  status: number,
  handler: () => Promise<unknown> = async () => undefined,
  action: Parameters<typeof withAudit>[0] = 'CASE_UPDATE',
) {
  const res = Object.assign(new EventEmitter(), { statusCode: status }) as unknown as Response;
  const req = {
    method: 'PATCH',
    baseUrl: '/api/cases',
    params: { id: 'case-1' },
    session: { user: { id: 'u1' } },
  } as unknown as Request;
  await auditContextStorage.run({ requestId: 'r1' }, async () => {
    withAudit(action, 'case')(req, res, () => undefined);
    await handler();
  });
  res.emit('close');
  await settle();
}

beforeEach(() => {
  rows = [];
});

describe('audit of a change', () => {
  it('records a change that succeeded, with who and which case', async () => {
    await request(200);
    expect(rows).toMatchObject([
      { action: 'CASE_UPDATE', outcome: 'SUCCESS', userId: 'u1', caseId: 'case-1', resourceId: 'case-1', requestId: 'r1' },
    ]);
  });

  it('adds nothing when the handler recorded the change itself', async () => {
    await request(200, () =>
      audit.record({ action: 'CASE_UPDATE', actorType: 'USER', outcome: 'SUCCESS', resourceType: 'case' }),
    );
    expect(rows.length).toBe(1);
  });

  it('still records the change when the handler only recorded that it looked', async () => {
    await request(200, () =>
      audit.record({ action: 'READ', actorType: 'USER', outcome: 'SUCCESS', resourceType: 'case' }),
    );
    expect(rows.map((row) => row.action)).toEqual(['READ', 'CASE_UPDATE']);
  });

  it('leaves a refused request to the error handler', async () => {
    await request(403);
    expect(rows).toEqual([]);
  });
});

describe('audit of a read', () => {
  it('records a read once, after it was answered', async () => {
    let early = -1;
    await request(200, async () => void (early = rows.length), 'READ');
    expect(early).toBe(0);
    expect(rows).toMatchObject([{ action: 'READ', outcome: 'SUCCESS', userId: 'u1', caseId: 'case-1' }]);
  });

  it('never claims success for a read that was refused', async () => {
    await request(403, undefined, 'READ');
    expect(rows).toEqual([]);
  });
});
