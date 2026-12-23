/**
 * Older and open office files at the door. Office 97 to 2003 wrote every kind into one outer form, a small file system,
 * and the names in it say which kind it is. What a bank calls .xls is often a web page or plain text: then the ending
 * says what is meant, and the reader of tables looks at the rest.
 */
export const XLS = 'application/vnd.ms-excel';
export const DOC = 'application/msword';
export const RTF = 'application/rtf';
export const ODS = 'application/vnd.oasis.opendocument.spreadsheet';
export const ODT = 'application/vnd.oasis.opendocument.text';
/** Today's Word and Excel files too, once they have a password. Not a name of file-type. */
export const LOCKED_OFFICE = 'application/x-locked-office';

const BY_ENDING: Record<string, string> = { '.xls': XLS, '.doc': DOC };
/** What a program writes under the ending of an older kind: a web page, XML or plain text. */
export const textUnderOldEnding = (ending: string): string | null => BY_ENDING[ending] ?? null;

/** Excel wrote its tables without the outer form until 1995, and some programs still do. */
export const isBareTable = (head: Buffer): boolean => head[0] === 0x09 && [0x00, 0x02, 0x04, 0x08].includes(head[1] ?? -1);

export const isCompound = (head: Buffer): boolean => head.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));

/** An entry has 128 bytes: 64 for its name in two bytes for each letter, then the length of the name. */
function entryNames(head: Buffer): Set<string> {
  const names = new Set<string>();
  for (let at = 512; at + 128 <= head.length; at += 128) {
    const length = head.readUInt16LE(at + 64);
    if (length >= 4 && length <= 64 && length % 2 === 0) names.add(head.toString('utf16le', at, at + length - 2));
  }
  return names;
}

/** Null when the names stand further back in the file and the ending says nothing, or for a mail or slides. */
export function compoundKind(head: Buffer, ending: string): string | null {
  const names = entryNames(head);
  if (names.has('EncryptedPackage')) return LOCKED_OFFICE;
  const held = [...(names.has('WordDocument') ? [DOC] : []), ...(names.has('Workbook') || names.has('Book') ? [XLS] : [])];
  const meant = BY_ENDING[ending] ?? null;
  // A document can hold a table and the other way round. Then the ending says which one is the file.
  if (held.length > 0) return meant && held.includes(meant) ? meant : held[0]!;
  const isOther = names.has('PowerPoint Document') || [...names].some((name) => name.startsWith('__substg1.0_') || name.startsWith('__properties'));
  return isOther ? null : meant;
}
