/** Whether the first bytes of a file are text. Text is told apart before anything else: "BMW" and "caffeine" begin like a picture and a recording. */

/** The mark of text in two bytes for each letter. */
const UTF16 = (head: Buffer) => (head[0] === 0xff && head[1] === 0xfe && !(head[2] === 0 && head[3] === 0)) || (head[0] === 0xfe && head[1] === 0xff);

/** How text in two bytes for each letter is laid out, or null for any other content. */
export function twoByteOrder(bytes: Buffer): 'utf-16le' | 'utf-16be' | null {
  if (UTF16(bytes)) return bytes[0] === 0xff ? 'utf-16le' : 'utf-16be';
  // Without the mark at the start: every second byte of plain letters is empty.
  const pairs = bytes.subarray(0, Math.min(bytes.length, 512) & ~1);
  const empty = [0, 0];
  pairs.forEach((byte, at) => { if (byte === 0) empty[at % 2]!++; });
  if (pairs.length < 8 || Math.max(...empty) <= pairs.length * 0.4 || Math.min(...empty) > 0) return null;
  return empty[1]! > 0 ? 'utf-16le' : 'utf-16be';
}

/** Text has no control characters but those that move the line on. The last bytes may be half a letter. */
export function isText(head: Buffer): boolean {
  if (twoByteOrder(head)) return true;
  return !head.some((byte) => byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d && byte !== 0x0c && byte !== 0x1b && byte !== 0x1a);
}
