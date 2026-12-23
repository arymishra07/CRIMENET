/** Older and open office files at the door: what is in them decides, the ending only where the content leaves it open. */
import { describe, expect, it } from 'bun:test';
import { kindOfFile } from './file-kinds.js';
import { readerFor } from '../inngest/pipelines/reader-for.js';

const bytes = (text: string) => Buffer.from(text, 'latin1');
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The outer form of Office 97 to 2003 with entries of these names, as the programs write it. */
function compound(...names: string[]): Buffer {
  const file = Buffer.alloc(512 + 128 * (names.length + 1));
  bytes('\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1').copy(file);
  ['Root Entry', ...names].forEach((name, i) => {
    file.write(name, 512 + i * 128, 'utf16le');
    file.writeUInt16LE(name.length * 2 + 2, 512 + i * 128 + 64);
  });
  return file;
}
const open = (kind: string) => bytes(`PK\x03\x04${'\0'.repeat(22)}\x08\0\0\0mimetype${kind}PK`);
const [XLS, DOC, RTF, ODS, ODT] = ['application/vnd.ms-excel', 'application/msword', 'application/rtf', 'application/vnd.oasis.opendocument.spreadsheet', 'application/vnd.oasis.opendocument.text'];
/** In a file of its own a zip needs a size in its first entry, which these made ones have not. */
const zipped = (kind: string) => {
  const file = open(kind);
  file.writeUInt32LE(kind.length, 18);
  file.writeUInt32LE(kind.length, 22);
  return file;
};

describe('older and open office files at the door', () => {
  it.each([
    ['a.XLS', compound('Workbook'), XLS, '.xls', 'table'],
    ['a table of Excel 95', compound('Book'), XLS, '.xls', 'table'],
    ['a table without an ending', compound('Workbook'), XLS, '.xls', 'table'],
    ['a table called a.doc', compound('Workbook'), XLS, '.xls', 'table'],
    ['a.xls', bytes('\x09\x08\x10\0\0\x06\x05\0'), XLS, '.xls', 'table'],
    ['a.xls', bytes('<html><table>'), XLS, '.xls', 'table'],
    ['a.xls', bytes('<?xml version="1.0"?>\n<Workbook>'), XLS, '.xls', 'table'],
    ['a.xls', Buffer.from('\uFEFFDate\tDebit\n', 'utf16le'), XLS, '.xls', 'table'],
    ['a.tsv', bytes('Date\tDebit'), 'text/csv', '.csv', 'table'],
    ['a.doc', compound('WordDocument'), DOC, '.doc', 'document'],
    ['a letter with a table in it.doc', compound('ObjectPool', 'Workbook', 'WordDocument'), DOC, '.doc', 'document'],
    ['a table with a letter in it.xls', compound('WordDocument', 'Workbook'), XLS, '.xls', 'table'],
    ['names further back.xls', compound(), XLS, '.xls', 'table'],
    ['a.doc', bytes('<html><body>Report'), DOC, '.doc', 'document'],
    ['a.doc', bytes('{\\rtf1'), RTF, '.rtf', 'document'],
    ['a.rtf', bytes('{\\rtf1'), RTF, '.rtf', 'document'],
    ['a.odt', zipped(ODT!), ODT, '.odt', 'document'],
    ['a.ods', zipped(ODS!), ODS, '.ods', 'table'],
  ] as const)('takes %s', async (name, head, mimeType, ending, reader) => {
    expect(await kindOfFile(head, name, '')).toEqual({ mimeType: mimeType!, ending });
    expect(readerFor(mimeType!)).toBe(reader);
  });

  it("keeps today's kind for a file with the older ending", async () => {
    const xlsx = Buffer.concat(['_rels/.rels', 'xl/workbook.xml'].map((name) => bytes(`PK\x03\x04${'\0'.repeat(22)}${String.fromCharCode(name.length)}\0\0\0${name}${'\0'.repeat(40)}`)));
    expect((await kindOfFile(xlsx, 'a.xls', XLS!)).mimeType).toBe(XLSX);
  });

  it.each([
    ['a letter with a password.docx', compound('EncryptionInfo', 'EncryptedPackage'), 'is locked with a password. Open it with the password'],
    ['slides.ppt', compound('PowerPoint Document'), 'Save it as PDF'],
    ['slides called.xls', compound('PowerPoint Document'), 'Save it as PDF'],
    ['an unknown one', compound(), 'Save it as PDF'],
    ['a program.doc', bytes(`MZ\x90\0${'\0'.repeat(300)}`), 'is a program'],
  ] as const)('refuses %s in words that help', async (name, head, words) => {
    await expect(kindOfFile(head, name, '')).rejects.toMatchObject({ statusCode: 400, message: expect.stringContaining(words) });
  });
});
