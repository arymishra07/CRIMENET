/**
 * Reads the access log of the file store. One request is one line, written by
 * https://github.com/versity/versitygw/blob/v1.12.0/s3log/file.go
 *
 * The log holds the name of the file with its escapes undone, so a name with a line break in it can look like the
 * line of another request, with another account in it. The address of the request is logged as it was sent. A line is
 * believed only when name, address and the resource at its end say the same, and of several readings the longest wins.
 */
import type { NewRecord } from '../record-chain.js';

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const MARK_FOLDER = 'crimenet-mark/';

const WRITES: Record<string, NewRecord['kind']> = {
  s3_PutObject: 'WRITE', s3_CopyObject: 'WRITE', s3_CompleteMultipartUpload: 'WRITE', s3_PostObject: 'WRITE', s3_RestoreObject: 'WRITE',
  s3_DeleteObject: 'DELETE', s3_DeleteObjects: 'BULK_DELETE', s3_DeleteBucket: 'BULK_DELETE',
};
/** Everything that changes who may do what, or whether an object may still be removed. */
const RULES = /^(admin_(?!List)|s3_(Put|Delete)(Bucket(?!Tagging)|PublicAccessBlock|ObjectLock|ObjectRetention|ObjectLegalHold|ObjectAcl))/;

function readTime(text: string): Date | null {
  const m = /^(\d{2})\/([A-Za-z]+)\/(\d{4}):(\d{2}:\d{2}:\d{2}) ([+-]\d{2})(\d{2})$/.exec(text);
  const month = m ? MONTHS.indexOf(m[2]!) + 1 : 0;
  if (!m || month === 0) return null;
  const at = new Date(`${m[3]}-${String(month).padStart(2, '0')}-${m[1]}T${m[4]}${m[5]}:${m[6]}`);
  return Number.isNaN(at.getTime()) ? null : at;
}

/** Undoes the escapes of an address byte by byte, as the store does. */
const unescapePath = (path: string) => path.replace(/%([0-9A-Fa-f]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
const readable = (bytes: string) => Buffer.from(bytes, 'latin1').toString('utf8');

/** A name has at most 1024 bytes, and is written twice. */
const LONGEST = 8192;
const START = /^(\S+) (\S+) \[([^\]\n]+)\] (\S+) (\S+) (\S+) (\S+) /;
const AFTER = /^ (\d{3}) (.*?) (\d+) (-?\d+) (\d+) (\d+) ([^\n]*?) (\S+) (\S+) SigV4 (\S+) AuthHeader (\S+) (\S+) $/;

interface StoreLine {
  length: number;
  at: Date; address: string; account: string; operation: string; bucket: string; key: string; status: number; took: number; program: string;
}

/** Addresses with a line break in the name. Only a request with one of these can take up more than one line. */
const brokenAddresses = (text: string) => [...text.matchAll(/(?<= )\/[^ \n]*%0[Aa][^ \n]*(?= )/g)].map((found) => ({ index: found.index, address: found[0] }));

/** The request that begins at `from`, or null. */
function readRequest(text: string, from: number, broken: Array<{ index: number; address: string }>): StoreLine | null {
  const lineEnd = text.indexOf('\n', from) + 1;
  const start = START.exec(text.slice(from, lineEnd));
  const at = start ? readTime(start[3]!) : null;
  if (!start || !at) return null;
  const keyFrom = from + start[0].length;
  const inLine = [...text.slice(keyFrom, lineEnd).matchAll(/(?<= )\/[^ \n]*(?= )/g)].map((found) => ({ index: keyFrom + found.index, address: found[0] }));
  // From the longest name to the shortest: a made-up request inside a name must not win against the real one around it.
  const addresses = [...inLine, ...broken.filter((item) => item.index >= lineEnd && item.index < from + LONGEST)].reverse();
  for (const { index, address } of addresses) {
    const path = unescapePath(address.split('?')[0]!);
    const [, bucket = '', ...rest] = path.split('/');
    const key = rest.join('/');
    if ((bucket || '-') !== start[2] || (key || '-') !== text.slice(keyFrom, index - 1)) continue;
    const after = index + address.length;
    const end = `arn:aws:s3:::${path} Yes\n`;
    const endsAt = text.indexOf(end, after);
    const fields = endsAt === -1 ? null : AFTER.exec(text.slice(after, endsAt));
    if (!fields) continue;
    return {
      length: endsAt + end.length - from, at, address: start[4]!, account: start[5]!, operation: start[7]!, bucket, key,
      status: Number(fields[1]), took: Number(fields[5]), program: fields[7]!.replace(/^\S+ /, ''),
    };
  }
  return null;
}

function toRecord(line: StoreLine, bucket: string, ref: string): NewRecord | { mark: string; at: Date } | null {
  const looked = /^s3_(Head|Get)Object$/.test(line.operation);
  if (looked && line.key.startsWith(MARK_FOLDER)) return { mark: line.key.slice(MARK_FOLDER.length), at: line.at };
  const odd = /[\0-\x1f\x7f]/.test(line.key);
  const kind = WRITES[line.operation] ?? (RULES.test(line.operation) ? 'STORE_RULES' : odd ? 'UNREADABLE' : null);
  if (!kind || (line.bucket !== bucket && kind !== 'STORE_RULES')) return null;
  return {
    source: 'FILES', kind, at: line.at, account: line.account === '-' ? null : line.account, address: line.address,
    program: readable(line.program), target: kind === 'STORE_RULES' ? line.operation : readable(line.key) || null,
    result: line.status < 300 ? 'DONE' : `REFUSED ${line.status}`,
    detail: { operation: line.operation, took: line.took, ...(odd ? { oddName: true } : {}) }, sourceRef: ref,
  };
}

export interface ReadLog { records: NewRecord[]; marks: Array<{ mark: string; at: Date }>; used: number; lastAt: Date | null }

const LOG_STARTS = /^log starts (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.\d+)? ([+-]\d{2})(\d{2})/;

/** `text` is latin1: one character per byte, so that positions are bytes. With `final` nothing is left for the next time. */
export function readStoreLog(text: string, bucket: string, ref: (offset: number) => string, final: boolean): ReadLog {
  const out: ReadLog = { records: [], marks: [], used: 0, lastAt: null };
  let unread: number | null = null;
  const giveUp = (until: number) => {
    if (unread === null) return;
    out.records.push({ source: 'FILES', kind: 'UNREADABLE', at: out.lastAt ?? new Date(), detail: { bytes: until - unread }, sourceRef: ref(unread) });
    unread = null;
  };
  const broken = brokenAddresses(text);
  let at = 0;
  for (let newline = text.indexOf('\n'); newline !== -1; newline = text.indexOf('\n', at)) {
    const starts = LOG_STARTS.exec(text.slice(at, newline));
    const line = starts ? null : readRequest(text, at, broken);
    if (starts) {
      giveUp(at);
      out.lastAt = new Date(`${starts[1]}T${starts[2]}${starts[3]}:${starts[4]}`);
      out.records.push({ source: 'FILES', kind: 'STARTED', at: out.lastAt, sourceRef: ref(at) });
      at = newline + 1;
    } else if (line) {
      giveUp(at);
      out.lastAt = line.at;
      const record = toRecord(line, bucket, ref(at));
      if (record && 'mark' in record) out.marks.push(record);
      else if (record) out.records.push(record);
      at += line.length;
    } else {
      unread ??= at;
      at = newline + 1;
    }
    out.used = unread ?? at;
  }
  // A request may still be being written: what cannot be read at the end is tried once more.
  if (final && unread !== null) {
    giveUp(at);
    out.used = at;
  }
  return out;
}

/** The log of the accounts of the store: `[time] address account request operation address-as-sent 0 error ...`. The status is always 0, and the error is `-` when it was done. */
export function readStoreAdminLog(text: string, ref: (offset: number) => string): ReadLog {
  const out: ReadLog = { records: [], marks: [], used: 0, lastAt: null };
  for (let at = 0, end = text.indexOf('\n'); end !== -1; at = end + 1, end = text.indexOf('\n', at)) {
    const m = /^\[([^\]]+)\] (\S+) (\S+) (\S+) (\S+) (\/\S*) \d{1,3} (- \d+ )?/.exec(text.slice(at, end));
    const time = m ? readTime(m[1]!) : null;
    if (m && time && RULES.test(m[5]!)) {
      out.records.push({
        source: 'FILES', kind: 'STORE_RULES', at: time, account: m[3] === '-' ? null : m[3]!, address: m[2]!, target: m[5]!,
        result: m[7] ? 'DONE' : 'REFUSED', sourceRef: ref(at),
      });
    }
    out.used = end + 1;
  }
  return out;
}
