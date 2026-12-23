/** The conversation with ClamAV. It always ends in a verdict, and only one of the four means clean. */
import net from 'node:net';
import { env } from '../env.js';
import { logger } from '../utils/logger.js';

export interface Verdict {
  state: 'CLEAN' | 'QUARANTINED' | 'SCAN_UNAVAILABLE' | 'ERROR' | 'TOO_LARGE_FOR_SCANNER';
  /** Null when no scanner looked at the file. */
  engine: string | null;
  details?: string;
}

export interface VirusScan {
  /** Resolves when the scanner can take more, so that a slow one never fills the memory. */
  write(chunk: Buffer): Promise<void>;
  end(): void;
  /** Gives up on a file that was not received whole. */
  abort(): void;
  /** Never rejects. */
  result: Promise<Verdict>;
}

export const NOT_SCANNED: Verdict = { state: 'SCAN_UNAVAILABLE', engine: null };

/** Kept with each file, so a stand-in used in a demo is never taken for a scanner. */
export const STAND_IN = 'stand-in, not a real virus scanner';
const engine = () => (env.CLAMAV_IS_STAND_IN ? STAND_IN : 'clamav');

export function startVirusScan(host: string, { port = 3310, silentMs = 60_000 } = {}): VirusScan {
  const socket = net.createConnection({ host, port });
  let connected = false;
  let answer = '';
  let settled = false;
  let sentWhole = false;
  let settle!: (verdict: Verdict) => void;
  const result = new Promise<Verdict>((resolve) => {
    settle = (verdict) => {
      settled = true;
      resolve(verdict);
      socket.destroy();
    };
  });

  socket.setTimeout(silentMs, () => settle({ ...NOT_SCANNED, details: 'The virus scanner did not answer in time' }));
  socket.once('connect', () => (connected = true));
  socket.on('data', (chunk) => (answer += chunk.toString()));
  socket.on('error', (err) => {
    logger.error({ err }, 'ClamAV scan failed');
    settle(
      connected
        ? { state: 'ERROR', engine: engine(), details: 'The connection to the virus scanner broke off' }
        : { ...NOT_SCANNED, details: 'The virus scanner is not reachable' },
    );
  });
  // Also reached when the scanner hangs up without a word, half way through a file or at its end.
  socket.on('close', () => settle(readAnswer(answer, sentWhole)));
  socket.on('end', () => settle(readAnswer(answer, sentWhole)));

  // Queued before any data, so the command is always the first thing the scanner reads.
  socket.write('zINSTREAM\0');
  const frame = (length: number) => {
    const size = Buffer.alloc(4);
    size.writeUInt32BE(length, 0);
    return size;
  };
  return {
    async write(chunk) {
      if (settled || chunk.length === 0) return; // An empty frame would end the file.
      socket.write(frame(chunk.length));
      if (socket.write(chunk)) return;
      await Promise.race([new Promise((resolve) => socket.once('drain', resolve)), result]);
    },
    end() {
      if (settled) return;
      sentWhole = true;
      socket.write(frame(0));
    },
    abort: () => settle({ ...NOT_SCANNED, details: 'The file was not received whole' }),
    result,
  };
}

/** For the readiness check: rejects unless the scanner says that it is there. It is given no file. */
export function pingVirusScanner(host: string, { port = 3310, silentMs = 3_000 } = {}): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let answer = '';
    const end = (error?: Error) => {
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };
    socket.setTimeout(silentMs, () => end(new Error('no answer from the virus scanner')));
    socket.on('error', end);
    socket.on('data', (chunk) => (answer += chunk.toString()));
    socket.on('close', () => end(answer.replace(/\0/g, '').trim() === 'PONG' ? undefined : new Error('the virus scanner did not answer PONG')));
    socket.write('zPING\0');
  });
}

/** Only the exact answer for a whole clean file counts. */
function readAnswer(answer: string, sentWhole: boolean): Verdict {
  const text = answer.replace(/\0/g, '').trim();
  if (/ FOUND$/.test(text)) return { state: 'QUARANTINED', engine: engine(), details: text };
  if (text === 'stream: OK' && sentWhole) return { state: 'CLEAN', engine: engine() };
  return { state: 'ERROR', engine: engine(), details: 'The virus scanner could not check this file' };
}
