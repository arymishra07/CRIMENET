import { beforeEach, describe, expect, it, mock } from 'bun:test';

let alert: { userId: string; status: string } | null;
let updates: unknown[] = [];
let audited: unknown[] = [];

mock.module('../lib/db.js', () => ({
  default: {
    securityAlert: {
      findUnique: async () => alert,
      update: async (args: unknown) => void updates.push(args),
    },
  },
}));
mock.module('../audit/audit.service.js', () => ({
  audit: { record: async (event: unknown) => void audited.push(event) },
}));

const { setAlertStatus } = await import('./security-alerts.service.js');

beforeEach(() => {
  alert = { userId: 'subject', status: 'OPEN' };
  updates = [];
  audited = [];
});

describe('handling a security alert', () => {
  it('records who changed it and from what', async () => {
    await setAlertStatus('officer', 'a1', 'CLOSED');
    expect(audited).toMatchObject([{ userId: 'officer', before: { status: 'OPEN' }, after: { status: 'CLOSED' } }]);
    expect(updates).toMatchObject([{ data: { status: 'CLOSED', ackById: 'officer' } }]);
  });

  it('does not let a person close an alert about themselves', async () => {
    await expect(setAlertStatus('subject', 'a1', 'CLOSED')).rejects.toThrow('somebody else');
    expect(updates).toEqual([]);
  });

  it('leaves a closed alert alone', async () => {
    alert = { userId: 'subject', status: 'CLOSED' };
    await expect(setAlertStatus('officer', 'a1', 'ACK')).rejects.toThrow('already closed');
    expect(updates).toEqual([]);
  });
});
