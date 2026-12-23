/**
 * A small sum for the browser before a way in is used. A person does not notice it; a machine that
 * tries thousands of times pays for each try. No outside service is asked.
 *
 * For each of its parts the browser looks for a number n with SHA-256("<task>:<part>:<n>") starting
 * with `bits` zero bits. Several small parts take a steadier time than one large one. The task is
 * signed, so nothing is kept until it is used (browser-check.plugin.ts).
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export const PURPOSES = ['sign-in', 'sample-sign-in', 'code', 'backup-code'] as const;
export type Purpose = (typeof PURPOSES)[number];

export const PARTS = 8;
/** Measured in Chrome with WebCrypto: about 0.1 s on a present computer, 0.6 s on one four times slower. */
export const BASE_BITS = 10;
/** The hardest one is four times that work: one to four seconds on the slow one. */
export const MOST_EXTRA_BITS = 2;
const VALID_MS = 5 * 60_000;
const DAY_MS = 86_400_000;
const LONGEST = 400;

/** The key of one day. It follows from the sign-in secret, so every server process has the same one. */
function seal(secret: string, day: number, text: string): string {
  const key = createHmac('sha256', secret).update(`crimenet/browser-check/v1/${day}`).digest();
  return createHmac('sha256', key).update(text).digest('base64url');
}

export function newTask(secret: string, purpose: Purpose, bits: number, now = Date.now()): string {
  const day = Math.floor(now / DAY_MS);
  const text = [randomBytes(16).toString('base64url'), purpose, bits, now + VALID_MS, day].join('.');
  return `${text}.${seal(secret, day, text)}`;
}

export interface SolvedTask {
  id: string;
  bits: number;
  until: number;
}

const same = (a: string, b: string) => {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
};

/** What `<task>;<n>,<n>,...` proves, or null when it is not ours, too old, for something else or not solved. */
export function readSolved(secret: string, purpose: Purpose, sent: string | null | undefined, now = Date.now()): SolvedTask | null {
  if (!sent || sent.length > LONGEST) return null;
  const [task = '', numbers = ''] = sent.split(';');
  const [id, madeFor, bits, until, day, mark] = task.split('.');
  if (!id || !mark) return null;
  const today = Math.floor(now / DAY_MS);
  if (Number(day) !== today && Number(day) !== today - 1) return null;
  if (!same(mark, seal(secret, Number(day), task.slice(0, -mark.length - 1)))) return null;
  // Signed by us from here on.
  if (madeFor !== purpose || Number(until) <= now) return null;
  const found = numbers.split(',');
  if (found.length !== PARTS) return null;
  const solved = found.every((n, part) =>
    /^\d{1,10}$/.test(n) && createHash('sha256').update(`${task}:${part}:${n}`).digest().readUInt32BE(0) >>> (32 - Number(bits)) === 0);
  return solved ? { id, bits: Number(bits), until: Number(until) } : null;
}
