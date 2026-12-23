/** A viewer token opens one tile request, however many arrive at once. */
import { describe, expect, it, mock } from 'bun:test';
import { createHash } from 'node:crypto';

const row = {
  id: 'vt-1',
  userId: 'u1',
  evidenceFileId: 'ev-1',
  totalPages: 3,
  ipHash: createHash('sha256').update('10.0.0.1dlp-salt').digest('hex').slice(0, 16),
  userAgent: 'agent',
  expiresAt: new Date(Date.now() + 60_000),
  usedAt: null as Date | null,
};
mock.module('../src/lib/db.js', () => ({
  default: {
    viewerToken: {
      // Every caller reads before any of them has written.
      findUnique: async () => ({ ...row, usedAt: null }),
      update: async () => ({ ...row, usedAt: new Date() }),
      updateMany: async () => {
        if (row.usedAt) return { count: 0 };
        row.usedAt = new Date();
        return { count: 1 };
      },
    },
  },
}));
const record = async () => {};
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const { consumeViewerToken } = await import('../src/dlp/viewer-token.service.js');

describe('viewer token', () => {
  it('lets only one of two concurrent requests through', async () => {
    const use = () => consumeViewerToken({ tokenId: 'vt-1', userId: 'u1', ip: '10.0.0.1', userAgent: 'agent' });
    const results = await Promise.allSettled([use(), use()]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(results.find((r) => r.status === 'rejected')).toMatchObject({ reason: { statusCode: 403 } });
  });
});
