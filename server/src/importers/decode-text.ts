/** Which letters the bytes of a text file stand for. The whole file is asked: a Hindi name can come after a thousand plain rows. */
import * as chardet from 'chardet';
import * as iconv from 'iconv-lite';

const strict = (encoding: ConstructorParameters<typeof TextDecoder>[0], bytes: Buffer) => {
  try {
    new TextDecoder(encoding, { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
};

/** UTF-16 without its mark: in plain letters every second byte is zero. */
function zeroBytes(bytes: Buffer): 'utf-16le' | 'utf-16be' | null {
  const head = bytes.subarray(0, 4000);
  const zeros = [0, 0];
  head.forEach((byte, at) => { if (byte === 0) zeros[at % 2]! += 1; });
  if (head.length < 4 || Math.max(...zeros) < head.length / 8) return null;
  return zeros[1]! > zeros[0]! ? 'utf-16le' : 'utf-16be';
}

/** True when nearly all of it is UTF-8 and only a few bytes are damaged, as in a file that was cut off. */
function nearlyUtf8(bytes: Buffer): boolean {
  const text = bytes.toString('utf8');
  let damaged = 0;
  let long = 0;
  for (const letter of text.matchAll(/[^\0-\x7f]/gu)) letter[0] === '\ufffd' ? damaged++ : long++;
  return long > 0 && damaged <= Math.max(1, long / 50);
}

export function detectEncoding(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return 'utf-16le';
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return 'utf-16be';
  const wide = zeroBytes(bytes);
  if (wide) return wide;
  if (strict('utf-8', bytes) || nearlyUtf8(bytes)) return 'utf-8';
  // Windows writes these letters in places where the ISO set has none, so nothing is lost by asking for its set.
  const guess = (chardet.detect(bytes.subarray(0, 200_000)) ?? '').toLowerCase();
  return /^windows-125\d$/.test(guess) ? guess : 'windows-1252';
}

export const decodeText = (bytes: Buffer, encoding = detectEncoding(bytes)) => iconv.decode(bytes, encoding).replace(/^\ufeff/, '');
