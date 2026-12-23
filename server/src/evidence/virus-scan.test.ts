/** Every way the talk with the scanner can end. The scanner here is a stand-in that speaks ClamAV's protocol. */
import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { EventEmitter } from 'node:events';
import net from 'node:net';
import { pingVirusScanner, startVirusScan } from './virus-scan.js';

let server: net.Server | null = null;
afterEach(() => void server?.close());

async function scanner(onConnection: (socket: net.Socket) => void): Promise<number> {
  server = net.createServer((socket) => {
    socket.on('error', () => {});
    onConnection(socket);
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return (server.address() as net.AddressInfo).port;
}
/** Answers once the frame that ends the file has arrived. */
const answering = (text: string) =>
  scanner((socket) => {
    let last = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      last = Buffer.concat([last, Buffer.from(chunk)]).subarray(-4);
      if (last.length === 4 && last.equals(Buffer.alloc(4))) socket.end(text);
    });
  });
async function scanWhole(port: number, silentMs?: number) {
  const scan = startVirusScan('127.0.0.1', { port, ...(silentMs ? { silentMs } : {}) });
  await scan.write(Buffer.from('a,b\n1,2\n'));
  scan.end();
  return scan.result;
}

describe('health of the virus scanner', () => {
  const ping = (port: number) => pingVirusScanner('127.0.0.1', { port, silentMs: 100 }).then(() => 'well', () => 'not well');

  it('is well only when it answers PONG', async () => {
    let asked = '';
    expect(await ping(await scanner((socket) => void socket.on('data', (chunk) => ((asked = chunk.toString()), socket.end('PONG\0')))))).toBe('well');
    expect(asked).toBe('zPING\0');
  });
  it('is not well when it says something else, hangs up, or says nothing', async () => {
    for (const reply of [(socket: net.Socket) => void socket.end('ERROR\0'), (socket: net.Socket) => void socket.destroy(), () => {}]) {
      expect(await ping(await scanner(reply))).toBe('not well');
      server!.close();
    }
  });
});

describe('virus scan', () => {
  it('is clean only on the exact answer', async () => {
    expect(await scanWhole(await answering('stream: OK\0'))).toEqual({ state: 'CLEAN', engine: 'clamav' });
  });

  it('names a stand-in as one, so that nobody takes it for a scanner', async () => {
    const { env } = await import('../env.js');
    env.CLAMAV_IS_STAND_IN = true;
    try {
      expect(await scanWhole(await answering('stream: OK\0'))).toEqual({ state: 'CLEAN', engine: 'stand-in, not a real virus scanner' });
    } finally {
      env.CLAMAV_IS_STAND_IN = false;
    }
  });

  it('is quarantined when something was found', async () => {
    expect(await scanWhole(await answering('stream: Harmless-Test-Name FOUND\0'))).toMatchObject({ state: 'QUARANTINED', details: 'stream: Harmless-Test-Name FOUND' });
  });

  for (const answer of ['', 'INSTREAM size limit exceeded. ERROR\0', 'stream: OK but not sure\0', 'BOOK', 'stream: O']) {
    it(`is an error when the scanner says "${answer.replace('\0', '')}"`, async () => {
      expect(await scanWhole(await answering(answer))).toMatchObject({ state: 'ERROR' });
    });
  }

  it('is not scanned when nobody listens', async () => {
    const port = await answering('');
    await new Promise((resolve) => server!.close(resolve));
    expect(await scanWhole(port)).toMatchObject({ state: 'SCAN_UNAVAILABLE', engine: null });
  });

  it('is not scanned when the scanner stays silent', async () => {
    expect(await scanWhole(await scanner(() => {}), 100)).toMatchObject({ state: 'SCAN_UNAVAILABLE' });
  });

  it('is an error when the scanner breaks off or says OK half way through the file', async () => {
    for (const leave of [(s: net.Socket) => s.destroy(), (s: net.Socket) => s.end('stream: OK\0')]) {
      const scan = startVirusScan('127.0.0.1', { port: await scanner((s) => void s.once('data', () => leave(s))) });
      await scan.write(Buffer.from('the first half'));
      expect(await scan.result).toMatchObject({ state: 'ERROR' });
      await scan.write(Buffer.from('the second half'));
      scan.end();
      server?.close();
    }
  });

  it('is not clean when the file itself did not arrive whole', async () => {
    const scan = startVirusScan('127.0.0.1', { port: await answering('stream: OK\0') });
    await scan.write(Buffer.from('half'));
    scan.abort();
    expect(await scan.result).toMatchObject({ state: 'SCAN_UNAVAILABLE' });
  });

  it('waits for a slow scanner, but not for one that is gone', async () => {
    const socket = Object.assign(new EventEmitter(), { write: () => false, setTimeout() {}, destroy() {} });
    const connect = spyOn(net, 'createConnection').mockReturnValue(socket as unknown as net.Socket);
    try {
      const scan = startVirusScan('scanner.test');
      const done: number[] = [];
      const first = scan.write(Buffer.from('one')).then(() => done.push(1));
      await new Promise((resolve) => setImmediate(resolve));
      expect(done).toEqual([]);
      socket.emit('drain');
      await first;
      const second = scan.write(Buffer.from('two')).then(() => done.push(2));
      socket.emit('connect');
      socket.emit('error', new Error('gone'));
      await second;
      expect(done).toEqual([1, 2]);
      expect(await scan.result).toMatchObject({ state: 'ERROR' });
    } finally {
      connect.mockRestore();
    }
  });
});
