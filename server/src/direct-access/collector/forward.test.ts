import { afterEach, describe, expect, it } from 'bun:test';
import net from 'node:net';
import type { ChainedRecord } from '../record-chain.js';
import { sendRecords } from './forward.js';
import { recorderSettings } from './settings.js';

const base = { RECORDER_DATABASE_URL: 'postgresql://recorder:x@postgres:5432/crimenet' };
const row: ChainedRecord = {
  id: 'r7', seq: 7n, source: 'FILES', kind: 'WRITE', at: new Date('2026-12-22T10:00:00Z'), account: 'asha', address: '10.0.0.7', program: 'aws-cli', target: 'cases/हिंदी/original.pdf',
  result: 'DONE', detail: {}, sourceRef: 'store:1:0', recordedAt: new Date('2026-12-22T10:00:05Z'), prevHash: 'a', entryHash: 'b',
} as ChainedRecord;

let server: net.Server | null = null;
afterEach(() => { server?.close(); server = null; });

describe('a copy for a second machine', () => {
  it('is off unless a machine is named', () => {
    expect(recorderSettings(base).forwardTo).toBeUndefined();
  });

  it('goes only to a machine that is listed as inside the network', () => {
    const wanted = { ...base, RECORDS_FORWARD_TO: 'tls://logs.police.example:6514' };
    expect(() => recorderSettings(wanted)).toThrow('IN_BOUNDARY_HOSTS');
    expect(() => recorderSettings({ ...wanted, IN_BOUNDARY_HOSTS: 'postgres,objectstore' })).toThrow('Records never leave the network');
    expect(recorderSettings({ ...wanted, IN_BOUNDARY_HOSTS: 'postgres,logs.police.example' }).forwardTo).toEqual({ host: 'logs.police.example', port: 6514, tls: true });
  });

  it('sends each record as one message with its length before it, and nothing else', async () => {
    const got: Buffer[] = [];
    const done = Promise.withResolvers<void>();
    server = net.createServer((socket) => { socket.on('data', (data) => void got.push(Buffer.from(data))); socket.on('end', () => done.resolve()); });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    await sendRecords({ host: '127.0.0.1', port: (server.address() as net.AddressInfo).port, tls: false }, [row]);
    await done.promise;
    const [, length, line] = /^(\d+) (.*)$/s.exec(Buffer.concat(got).toString('utf8'))!;
    expect(Buffer.byteLength(line!)).toBe(Number(length));
    expect(line).toStartWith('<108>1 2026-12-22T10:00:00.000Z crimenet recorder - WRITE - {');
    expect(JSON.parse(line!.slice(line!.indexOf('{')))).toMatchObject({ seq: '7', account: 'asha', target: 'cases/हिंदी/original.pdf' });
  });

  it('says so when the machine does not answer', async () => {
    expect(await sendRecords({ host: '127.0.0.1', port: 1, tls: false }, [row]).then(() => 'sent', () => 'failed')).toBe('failed');
  });
});
