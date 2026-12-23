import { describe, expect, it } from 'bun:test';
import { readDatabaseLog } from './database-log.js';

const line = (message: string, more: Record<string, unknown> = {}) => `${JSON.stringify({
  timestamp: '2026-12-22 10:20:06.123 UTC', user: 'asha', dbname: 'crimenet', pid: 71, remote_host: '172.18.0.1', remote_port: 5123, session_id: '6949.47',
  line_num: 3, error_severity: 'LOG', message, application_name: 'psql', backend_type: 'client backend', ...more,
})}\n`;
const own = (account: string, program: string) => account === 'crimenet_app' && program === 'crimenet-server' || account === 'crimenet_recorder' && program === 'crimenet-mark-m1';
const read = (text: string) => readDatabaseLog(Buffer.from(text, 'utf8').toString('latin1'), 'crimenet', own, String);
const signIn = (user: string, program: string) => line(`connection authorized: user=${user} database=crimenet application_name=${program}`, { user, application_name: undefined });

describe('the log of the database', () => {
  it('keeps who signed in, from where, with which program, and when they left', () => {
    const { records } = read(signIn('asha', 'DBeaver 24') + line('disconnection: session time: 0:00:09.1 user=asha database=crimenet host=172.18.0.1 port=5123'));
    expect(records).toMatchObject([
      { kind: 'CONNECTED', account: 'asha', address: '172.18.0.1', program: 'DBeaver 24', at: new Date('2026-12-22T10:20:06.123Z'), detail: { session: '6949.47' } },
      { kind: 'DISCONNECTED', account: 'asha', detail: { session: '6949.47' } },
    ]);
  });

  it('never keeps the text of a statement', () => {
    const { records } = read(line(`statement: BEGIN; update evidence_file set "originalFileName" = 'Statement of Kavita.pdf' where id = 'e1'; COMMIT`));
    expect(records).toMatchObject([{ kind: 'STATEMENT', target: 'evidence_file', detail: { commands: ['BEGIN', 'UPDATE', 'COMMIT'], tables: ['evidence_file'] } }]);
    expect(JSON.stringify(records)).not.toMatch(/Kavita|originalFileName|e1/);
  });

  it('does not mistake one table for another', () => {
    expect(read(line('statement: DELETE FROM claim_observation')).records[0]!.detail).toMatchObject({ tables: ['claim_observation'] });
  });

  it.each([
    'ALTER TABLE evidence_file DISABLE TRIGGER direct_change', 'alter event trigger direct_schema_change disable', 'DROP TRIGGER direct_change ON evidence_file',
    'SET session_replication_role = replica; UPDATE evidence_file SET id = id', "ALTER ROLE asha SET log_statement = 'none'", 'ALTER SYSTEM SET log_connections = off',
    'CREATE OR REPLACE FUNCTION note_direct_change() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END $$',
  ])('marks a statement that switches recording off: %s', (statement) => {
    expect(read(line(`statement: ${statement}`)).records[0]!.detail).toMatchObject({ switches: true });
  });

  it.each([
    'ALTER TABLE "evidence_file" ENABLE ALWAYS TRIGGER direct_change', 'GRANT SELECT ON "direct_record" TO crimenet_recorder',
    'CREATE TABLE x (id text) -- not SET session_replication_role', 'UPDATE evidence_file SET id = id',
  ])('and not one that does something else: %s', (statement) => {
    expect(read(line(`statement: ${statement}`)).records[0]!.detail).not.toHaveProperty('switches');
  });

  it('leaves out the application and its own sign of life, and nobody who only uses that name', () => {
    const { records, marks } = read(signIn('crimenet_app', 'crimenet-server') + signIn('crimenet_recorder', 'crimenet-mark-m1') + signIn('asha', 'crimenet-server') + signIn('asha', 'crimenet-mark-m1'));
    expect(records.map((record) => record.account)).toEqual(['asha', 'asha']);
    expect(marks).toEqual([{ mark: 'm1', at: new Date('2026-12-22T10:20:06.123Z') }]);
  });

  it('keeps refused sign-ins and refused changes', () => {
    const text = line('password authentication failed for user "asha"', { error_severity: 'FATAL' }) + line('audit_log is append-only', { error_severity: 'ERROR' })
      + line('permission denied for table evidence_file', { error_severity: 'ERROR' }) + line('duplicate key value violates unique constraint', { error_severity: 'ERROR' });
    expect(read(text).records.map((record) => [record.kind, record.target ?? null])).toEqual([['SIGN_IN_FAILED', null], ['REFUSED', 'audit_log'], ['REFUSED', 'evidence_file']]);
  });

  it('keeps a restart and a changed log setting', () => {
    const text = line('starting PostgreSQL 17.6 on x86_64', { user: undefined, dbname: undefined }) + line('parameter "log_connections" changed to "off"', { user: undefined, dbname: undefined });
    expect(read(text).records).toMatchObject([{ kind: 'STARTED' }, { kind: 'SETTING', target: 'log_connections' }]);
  });

  it('says when a line cannot be read, and leaves an unfinished one for later', () => {
    const { records, used } = read(`{"broken": \n${line('x').slice(0, 40)}`);
    expect(records).toMatchObject([{ kind: 'UNREADABLE' }]);
    expect(used).toBe('{"broken": \n'.length);
  });
});
