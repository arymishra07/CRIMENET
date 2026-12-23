import { describe, expect, it } from 'bun:test';
import { readStoreAdminLog, readStoreLog } from './store-log.js';

/** A line exactly as s3log/file.go of versitygw v1.12.0 writes it: the name unescaped, the address as it was sent. */
function line(name: string, more: { account?: string; operation?: string; status?: number; address?: string; program?: string; time?: string } = {}) {
  const path = `/evidence/${name}`;
  const sent = path.split('/').map((part) => encodeURIComponent(part)).join('/');
  const status = more.status ?? 200;
  return `rootkey evidence [22/December/2026:${more.time ?? '10:20:06'} +0000] ${more.address ?? '172.18.0.1'} ${more.account ?? 'asha'} 9F1C`
    + ` ${more.operation ?? 's3_PutObject'} ${name} ${sent}?x-id=PutObject ${status} ${status < 300 ? '-' : 'AccessDenied'} 0 7 34 34 - ${more.program ?? 'aws-cli/2.1 md/x'} - hostid== SigV4 - AuthHeader`
    + ` s3.us-east-1.amazonaws.com - arn:aws:s3:::${path} Yes\n`;
}
const bytes = (text: string) => Buffer.from(text, 'utf8').toString('latin1');
const read = (text: string, final = true) => readStoreLog(bytes(text), 'evidence', (offset) => `ref:${offset}`, final);

describe('the log of the file store', () => {
  it('reads a write with account, address, time, key and result', () => {
    const { records, used } = read(line('cases/c1/f1/original.pdf'));
    expect(records).toEqual([{
      source: 'FILES', kind: 'WRITE', at: new Date('2026-12-22T10:20:06Z'), account: 'asha', address: '172.18.0.1', program: 'aws-cli/2.1 md/x',
      target: 'cases/c1/f1/original.pdf', result: 'DONE', detail: { operation: 's3_PutObject', took: 34 }, sourceRef: 'ref:0',
    }]);
    expect(used).toBe(line('cases/c1/f1/original.pdf').length);
  });

  it('keeps refused writes and removals apart, and leaves out reading', () => {
    const text = line('a', { status: 403 }) + line('b', { operation: 's3_DeleteObject', status: 204 }) + line('c', { operation: 's3_GetObject' });
    expect(read(text).records.map((record) => [record.kind, record.target, record.result])).toEqual([['WRITE', 'a', 'REFUSED 403'], ['DELETE', 'b', 'DONE']]);
  });

  it('reads names with blanks and in Hindi', () => {
    expect(read(line('cases/a b 200 - 1 1 1 1 x.pdf') + line('cases/हिंदी/ä.pdf')).records.map((record) => record.target)).toEqual(['cases/a b 200 - 1 1 1 1 x.pdf', 'cases/हिंदी/ä.pdf']);
  });

  it('does not believe a line that somebody wrote into the name of a file', () => {
    const forged = line('cases/c1/f1/original.pdf', { account: 'ravi', time: '09:00:00' });
    for (const name of [`x\n${forged}`, `x\n${forged}y`, `a ${line('a').split(' cases')[0]}\n${forged}`]) {
      const { records } = read(line('before') + line(name, { account: 'mallory', status: 403 }) + line('after'));
      expect(records.map((record) => record.account)).toEqual(['asha', 'mallory', 'asha']);
      expect(records[1]).toMatchObject({ detail: { oddName: true }, result: 'REFUSED 403' });
    }
  });

  it('does not believe a whole forged request in which every part fits', () => {
    // The name begins like a finished request for "a", then a finished request in the name of ravi.
    const own = line('a', { account: 'mallory' });
    const rest = own.slice(own.indexOf(' /evidence/a?') + 1);
    const name = `a ${rest}${line('cases/c1/f1/original.pdf', { account: 'ravi' })}`;
    const { records } = read(line(name, { account: 'mallory' }) + line('after'));
    expect(records.map((record) => record.account)).toEqual(['mallory', 'asha']);
  });

  it('says that a part cannot be read, and reads on after it', () => {
    const text = `${line('a')}garbage without sense\nmore\n${line('b')}`;
    const { records } = read(text);
    expect(records.map((record) => record.kind)).toEqual(['WRITE', 'UNREADABLE', 'WRITE']);
    expect(records[1]!.detail).toEqual({ bytes: 'garbage without sense\nmore\n'.length });
  });

  it('leaves an unfinished end for the next time', () => {
    const whole = line('a');
    expect(read(`${whole}${line('b').slice(0, 60)}`, false).used).toBe(whole.length);
    expect(read(`${whole}broken\n`, false)).toMatchObject({ used: whole.length, records: [{ kind: 'WRITE' }] });
  });

  it('finds the sign of life and a restart', () => {
    const { marks, records } = read(`log starts 2026-12-22 10:19:00.123456789 +0000 UTC m=+0.01\n${line('crimenet-mark/abc', { account: '-', operation: 's3_HeadObject', status: 403 })}`);
    expect(marks).toEqual([{ mark: 'abc', at: new Date('2026-12-22T10:20:06Z') }]);
    expect(records).toMatchObject([{ kind: 'STARTED', at: new Date('2026-12-22T10:19:00Z') }]);
  });

  it('keeps a write to the place of the signs of life', () => {
    expect(read(line('crimenet-mark/abc')).records).toHaveLength(1);
  });

  it('keeps changes to rights and to several files at once', () => {
    const onBucket = (operation: string) => line('', { operation }).replaceAll('evidence/', 'evidence').replace(`${operation}  /`, `${operation} - /`);
    expect(read(onBucket('s3_PutBucketPolicy') + onBucket('s3_DeleteObjects')).records).toMatchObject([{ kind: 'STORE_RULES', target: 's3_PutBucketPolicy' }, { kind: 'BULK_DELETE', target: null }]);
  });

  it('reads the log of accounts, where the status is always 0 and only the text of an error tells that it failed', () => {
    // As versitygw v1.12.0 wrote them in a trial, with other names.
    const at = '[22/December/2026:18:06:17 +0000] 172.17.0.1';
    const text = 'log starts 2026-12-22 18:06:15.550913082 +0000 UTC m=+0.099746795\n'
      + `${at} rootkey 6KGZZMYV0PUSPGCJ admin_ListUsers /list-users 0 - 49 0 0 - Bun/1.3.14 /kjaY3Pz= SigV4 - AuthHeader -\n`
      + `${at} rootkey YUXQWGE9KI1U7OAU admin_CreateUser /create-user 0 - 0 0 0 - Bun/1.3.14 rfYEoNoL= SigV4 - AuthHeader -\n`
      + `${at} asha O024RI5YH91PVV5T admin_UpdateUser /update-user?access=app27 0 Access Denied. 0 0 0 - Bun/1.3.14 PRlVacz4= SigV4 - AuthHeader -\n`;
    expect(readStoreAdminLog(text, String).records).toMatchObject([
      { kind: 'STORE_RULES', account: 'rootkey', target: 'admin_CreateUser', result: 'DONE' }, { kind: 'STORE_RULES', account: 'asha', target: 'admin_UpdateUser', result: 'REFUSED' },
    ]);
  });
});
