/** Bringing an account back in at the server: only two designations, only their own station, never the own account. */
import { beforeEach, describe, expect, it, mock } from 'bun:test';
import { createOTP } from '@better-auth/utils/otp';
import { symmetricEncrypt } from 'better-auth/crypto';
import { addOfficer, emptyStore, memoryDb } from './helpers/sign-in.js';

const store = emptyStore();
const audited: Array<Record<string, any>> = [];
const KEY = 'an invented key for this test only';
const tries: string[] = [];
mock.module('../src/lib/db.js', () => ({ default: memoryDb(store) }));
mock.module('../src/lib/auth.js', () => ({ auth: { $context: Promise.resolve({ secretConfig: KEY, adapter: {} }) } }));
mock.module('../src/auth/wrong-codes.js', () => ({ countTry: async (_adapter: unknown, userId: string) => void tries.push(userId) }));
mock.module('../src/audit/audit.service.js', () => {
  const record = async (entry: Record<string, unknown>) => void audited.push(entry);
  return { audit: { record, recordRead: record }, logAuditAction: record };
});
const { whoRecovers } = await import('../src/auth/recovery-operator.js');
const { resetSecondFactor } = await import('../src/auth/second-factor-reset.service.js');

const secretOf = (id: string) => `secret of ${id}, thirty-two letters`;
const email = (id: string) => `${id}@example.test`;
async function add(id: string, role: string, policeStationId: string | null = 'ps-1') {
  addOfficer(store, id, email(id), role);
  Object.assign(store['user']!.at(-1)!, { policeStationId, twoFactorEnabled: true });
  store['twoFactor']!.push({ id: `f-${id}`, userId: id, secret: await symmetricEncrypt({ key: KEY, data: secretOf(id) }) });
}
const recover = async (operator: string, target = 'admin', code?: string) =>
  whoRecovers({ target: email(target), operator: email(operator), code: code ?? await createOTP(secretOf(operator)).totp() });

beforeEach(async () => {
  for (const rows of Object.values(store)) rows.length = 0;
  audited.length = 0;
  tries.length = 0;
  await add('admin', 'ADMIN', null);
  await add('insp', 'INSPECTOR');
  await add('sup', 'SUPERVISOR');
  await add('cyber', 'CYBER_SECURITY_HEAD');
});

describe('recovery at the server', () => {
  it('is done by a supervisor or the cyber security head with a code of their own, and names them', async () => {
    for (const operator of ['sup', 'cyber']) expect(await recover(operator)).toEqual({ targetId: 'admin', operatorId: operator });
    await resetSecondFactor('admin', { operatorId: 'sup' }, 'The phone was lost, seen in person');
    expect(audited).toMatchObject([{ action: 'USER_UPDATE', actorType: 'USER', userId: 'sup', resourceId: 'admin', metadata: { change: 'second factor reset' } }]);
    expect(store['twoFactor']!.map((row) => row['userId'])).not.toContain('admin');
  });

  it('is not done by any other designation, an unknown, a blocked or a removed account', async () => {
    for (const role of ['INSPECTOR', 'ANALYST', 'FORENSIC_EXPERT', 'ADMIN', 'AUDIT_LOGGER', 'STATION_HEAD', 'UPLOADER', 'PROSECUTOR']) {
      store['user']!.find((row) => row['id'] === 'insp')!['role'] = role;
      await expect(recover('insp')).rejects.toThrow('Only a supervisor');
    }
    await expect(recover('nobody')).rejects.toThrow('Only a supervisor');
    store['user']!.find((row) => row['id'] === 'sup')!['banned'] = true;
    await expect(recover('sup')).rejects.toThrow('Only a supervisor');
    store['invitedUser']!.find((row) => row['email'] === email('cyber'))!['status'] = 'REVOKED';
    await expect(recover('cyber')).rejects.toThrow('Only a supervisor');
  });

  it('is never for the own account or one of another station', async () => {
    await expect(recover('sup', 'sup')).rejects.toThrow('Nobody resets their own account');
    await add('far', 'INSPECTOR', 'ps-2');
    await expect(recover('sup', 'far')).rejects.toThrow('another station');
    await expect(recover('sup', 'nobody')).rejects.toThrow('no account');
  });

  it('asks for a right code and counts every try', async () => {
    await expect(recover('sup', 'admin', '000')).rejects.toThrow('Wrong code');
    store['twoFactor'] = store['twoFactor']!.filter((row) => row['userId'] !== 'cyber');
    await expect(recover('cyber', 'admin', '000000')).rejects.toThrow('needs an authenticator');
    expect(tries).toEqual(['sup']);
  });
});
