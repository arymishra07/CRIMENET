import { describe, expect, it } from 'bun:test';
import { recorderSettings } from '../collector/settings.js';
import { accountSettings } from './account-settings.js';
import { passwordVerifier } from './database-accounts.js';
import { changedPolicy } from './store-admin.js';

const secret = (letter: string) => letter.repeat(20);
const own = {
  S3_ACCESS_KEY_ID: 'app', APP_DB_PASSWORD: secret('a'), MIGRATION_DB_PASSWORD: secret('b'), RECORDER_DB_PASSWORD: secret('c'), BACKUP_DB_PASSWORD: secret('d'),
  S3_ROOT_ACCESS_KEY_ID: 'root', S3_ROOT_SECRET_ACCESS_KEY: secret('e'), S3_DOCUMENTS_ACCESS_KEY_ID: 'documents', S3_DOCUMENTS_SECRET_ACCESS_KEY: secret('f'),
  S3_BACKUP_ACCESS_KEY_ID: 'backup', S3_BACKUP_SECRET_ACCESS_KEY: secret('g'),
};

describe('separate accounts', () => {
  it('are all set or none', () => {
    expect(accountSettings({ S3_ACCESS_KEY_ID: 'app', APP_DB_PASSWORD: '' })).toBeNull();
    expect(accountSettings(own)?.S3_ROOT_ACCESS_KEY_ID).toBe('root');
    expect(() => accountSettings({ ...own, BACKUP_DB_PASSWORD: '' })).toThrow('BACKUP_DB_PASSWORD: not set');
  });

  it('are not the same account under two names', () => {
    expect(() => accountSettings({ ...own, S3_ROOT_ACCESS_KEY_ID: 'app' })).toThrow('four different names');
  });

  it('never put a password into an error', () => {
    expect(() => accountSettings({ ...own, APP_DB_PASSWORD: "short'1" })).toThrow(/^(?!.*short).*APP_DB_PASSWORD/);
  });

  it('send Postgres what it keeps of a password, not the password', () => {
    // RFC 7677, section 3: user "user", password "pencil".
    expect(passwordVerifier('pencil', Buffer.from('W22ZaJ0SNY7soEsUEjb6gQ==', 'base64')))
      .toBe('SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY=:wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=');
  });
});

describe('rights in the file store', () => {
  const allowed = (policy: ReturnType<typeof changedPolicy>, name: string) => policy.Statement
    .filter((item) => typeof item.Principal === 'object' && item.Principal.AWS.includes(name)).flatMap((item) => item.Action.map((action) => `${action} ${item.Resource[0]!.replace('arn:aws:s3:::evidence', '')}`));

  it('are the least that work', () => {
    const policy = changedPolicy('evidence', null, [{ name: 'app', right: 'WRITE', mayRemoveUnder: ['intake/', 'quarantine/', 'working/'] }, { name: 'documents', right: 'READ' }, { name: 'ravi', right: 'LIST' }]);
    expect(allowed(policy, 'documents')).toEqual(['s3:GetObject /*', 's3:ListBucket ']);
    expect(allowed(policy, 'ravi')).toEqual(['s3:ListBucket ']);
    expect(allowed(policy, 'app').filter((right) => right.includes('Delete'))).toEqual(['s3:DeleteObject /intake/*', 's3:DeleteObject /quarantine/*', 's3:DeleteObject /working/*']);
    expect(JSON.stringify(policy)).not.toContain('Policy"');
  });

  it('of a person stay when the stack is set up again, and end with the account', () => {
    const before = changedPolicy('evidence', null, [{ name: 'app', right: 'WRITE' }, { name: 'asha', right: 'REPAIR' }]);
    const again = changedPolicy('evidence', before, [{ name: 'app', right: 'READ' }]);
    expect(allowed(again, 'asha')).toEqual(allowed(before, 'asha'));
    expect(allowed(again, 'app')).not.toContain('s3:PutObject /*');
    expect(allowed(changedPolicy('evidence', again, [], ['asha']), 'asha')).toEqual([]);
  });
});

describe('settings of the recorder', () => {
  const base = { RECORDER_DATABASE_URL: 'postgresql://crimenet_recorder:x@postgres:5432/crimenet' };

  it('sends nothing anywhere unless told to', () => {
    expect(recorderSettings(base)).toEqual({ databaseUrl: base.RECORDER_DATABASE_URL });
  });

  it('forwards only to a machine inside the network', () => {
    const to = { ...base, RECORDS_FORWARD_TO: 'tls://logs.police.example:6514' };
    expect(() => recorderSettings(to)).toThrow('not in IN_BOUNDARY_HOSTS');
    expect(recorderSettings({ ...to, IN_BOUNDARY_HOSTS: 'postgres,logs.police.example' }).forwardTo).toEqual({ host: 'logs.police.example', port: 6514, tls: true });
    expect(() => recorderSettings({ ...base, RECORDS_FORWARD_TO: 'https://logs.police.example' })).toThrow('RECORDS_FORWARD_TO');
  });
});
