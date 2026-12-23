/**
 * What a file is. Its content decides, never its name and never what the browser says about it: a photo saved from the
 * web is often called .jpg and is something else, and most phones send a voice note without a type. Every kind that is
 * taken has one name here, one ending in the store and the words an officer reads.
 */
import { fileTypeFromBuffer } from 'file-type';
import iconv from 'iconv-lite';
import { extname } from 'node:path';
import { AppError } from '../types/app-error.js';
import { recordingIn, RECORDINGS } from './media/media-types.js';
import { compoundKind, DOC, isBareTable, isCompound, LOCKED_OFFICE, ODS, ODT, RTF, textUnderOldEnding, XLS } from './office-kinds.js';
import { isText, twoByteOrder } from './plain-text.js';

/** How much of a file is looked at. Office files name their parts only after some thousand bytes. */
export const HEAD_BYTES = 64 * 1024;

interface Kind { ending: string; words: string; names: string[] }

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

const KINDS: Record<string, Kind> = {
  'application/pdf': { ending: '.pdf', words: 'a PDF', names: ['.pdf'] },
  [DOCX]: { ending: '.docx', words: 'a Word document', names: ['.docx'] },
  [XLSX]: { ending: '.xlsx', words: 'an Excel table', names: ['.xlsx'] },
  [DOC]: { ending: '.doc', words: 'an older Word document', names: ['.doc', '.dot'] },
  [XLS]: { ending: '.xls', words: 'an older Excel table', names: ['.xls', '.xlt'] },
  [RTF]: { ending: '.rtf', words: 'a document (RTF)', names: ['.rtf', '.doc'] },
  [ODT]: { ending: '.odt', words: 'an OpenDocument text', names: ['.odt'] },
  [ODS]: { ending: '.ods', words: 'an OpenDocument table', names: ['.ods'] },
  'text/csv': { ending: '.csv', words: 'a table in plain text', names: ['.csv', '.tsv', '.tab', '.txt'] },
  'text/plain': { ending: '.txt', words: 'plain text', names: ['.txt', '.log', '.text', '.md', '.csv', '.tsv'] },
  'application/json': { ending: '.json', words: 'a JSON file', names: ['.json', '.txt'] },
  'image/jpeg': { ending: '.jpg', words: 'a JPEG picture', names: ['.jpg', '.jpeg', '.jfif', '.jpe', '.pjpeg'] },
  'image/png': { ending: '.png', words: 'a PNG picture', names: ['.png'] },
  'image/webp': { ending: '.webp', words: 'a WebP picture', names: ['.webp'] },
  'image/tiff': { ending: '.tiff', words: 'a TIFF picture', names: ['.tif', '.tiff'] },
  'image/heic': { ending: '.heic', words: 'an iPhone picture (HEIC)', names: ['.heic', '.heif', '.hif'] },
  'image/gif': { ending: '.gif', words: 'a GIF picture', names: ['.gif'] },
  'image/bmp': { ending: '.bmp', words: 'a BMP picture', names: ['.bmp', '.dib'] },
  'image/svg+xml': { ending: '.svg', words: 'a drawing (SVG)', names: ['.svg'] },
  ...RECORDINGS,
};

/** Kinds that people do bring and nobody here can read, with what the officer can do about it. */
const NOT_READ: Array<[RegExp, string, string]> = [
  [/^application\/(zip|gzip|x-tar|x-bzip2|x-xz)$|rar|7z/, 'a packed folder', 'Unpack it and add the files in it.'],
  [/x-locked-office/, 'locked with a password', 'Open it with the password, save a copy without one and add that copy. Keep the original.'],
  [/x-cfb/, 'an older Office file or a saved e-mail', 'Save it as PDF, DOCX or XLSX and add that copy. Keep the original.'],
  [/ms-excel|presentation|powerpoint|opendocument|sheet\.binary|epub/, 'an Office file of a kind that is not read here', 'Save it as PDF, DOCX or XLSX and add that copy. Keep the original.'],
  [/^image\//, 'a picture of a kind that is not read here', 'Save it as JPG or PNG and add that copy. Keep the original.'],
  [/^(video|audio)\//, 'a recording of a kind that is not read here', 'Save it as MP4, or as MP3 for sound, and add that copy. Keep the original.'],
  [/msdownload|x-elf|x-mach|android\.package|java-archive|x-msi/, 'a program', 'Programs are not added as evidence here.'],
  [/sqlite/, 'a database of an app', 'Add the report your phone tool makes of it, as PDF or CSV.'],
];

/** The parts of an Office file, by the names that stand in its first bytes. Google and LibreOffice order them differently. */
function newOfficeKind(head: Buffer, ending: string): string | null {
  const names = head.toString('latin1');
  if (!names.includes('[Content_Types].xml') && !names.includes('_rels/.rels')) return null;
  if (/PK\x03\x04[^]{26}word\//.test(names)) return DOCX;
  if (/PK\x03\x04[^]{26}xl\//.test(names)) return names.includes('xl/workbook.bin') ? null : XLSX;
  return ending === '.docx' ? DOCX : ending === '.xlsx' ? XLSX : null;
}

function textKind(head: Buffer, ending: string, declared: string): string {
  const start = iconv.decode(head, twoByteOrder(head) ?? 'utf8').replace(/^\uFEFF/, '').trimStart();
  if (/^(<\?xml[^>]*>\s*)?(<!--[^]*?-->\s*|<!DOCTYPE svg[^>]*>\s*)*<svg[\s>]/i.test(start)) return 'image/svg+xml';
  if (ending === '.json' || (/json/.test(declared) && /^[[{]/.test(start))) return 'application/json';
  if (ending === '.csv' || ending === '.tsv' || declared === 'text/csv' || declared === 'text/tab-separated-values') return 'text/csv';
  return 'text/plain';
}

/** What the first bytes are, by the names of file-type for a kind that is not taken here. */
async function contentOf(head: Buffer, fileName: string, declared: string): Promise<string> {
  const ending = extname(fileName).toLowerCase();
  // Some scanners and mail programs write a few lines before the start of a PDF. Readers of PDF allow it.
  if (head.subarray(0, 1024).includes('%PDF-')) return 'application/pdf';
  if (head.subarray(0, 5).equals(Buffer.from('{\\rtf'))) return RTF;
  // No text begins like this in any encoding. A photo that breaks off early has no zero byte and would pass for text.
  if (head.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (isCompound(head)) return compoundKind(head, ending) ?? 'application/x-cfb';
  if (isText(head)) return textUnderOldEnding(ending) ?? textKind(head, ending, declared);
  if (ending === '.xls' && isBareTable(head)) return XLS;
  const recording = recordingIn(head);
  if (recording) return recording;
  // A file that breaks off in the middle of its own index makes the reader throw.
  const found = (await fileTypeFromBuffer(head).catch(() => undefined))?.mime as string | undefined;
  if (found === 'application/zip' || found === DOCX || found === XLSX) return newOfficeKind(head, ending) ?? found;
  if (found === 'image/heif' || found === 'image/heic-sequence' || found === 'image/heif-sequence') return 'image/heic';
  return found ?? 'application/octet-stream';
}

export const wordsFor = (mimeType: string): string | null => KINDS[mimeType]?.words ?? null;

/** Says it when the name promises another kind than the content. Not a sign of anything by itself: web pages save pictures so. */
export function nameNote(fileName: string, mimeType: string): string | null {
  const [ending, kind] = [extname(fileName).toLowerCase(), KINDS[mimeType]];
  if (!kind || !ending || kind.names.includes(ending)) return null;
  // Only an ending that stands for a kind promises one: "statement.final" does not.
  const promised = Object.values(KINDS).find((one) => one.names.includes(ending));
  return promised ? `The name ends in ${ending}, but the content is ${kind.words}. It is read as what it is.` : null;
}

/** The kind of a file, or a refusal in words that say what to do. */
export async function kindOfFile(head: Buffer, fileName: string, declared: string): Promise<{ mimeType: string; ending: string }> {
  if (head.length === 0) throw AppError.badRequest(400, `${fileName} is empty. Nothing was added.`);
  const mimeType = await contentOf(head, fileName, declared.toLowerCase());
  const kind = KINDS[mimeType];
  if (kind) return { mimeType, ending: kind.ending };
  const known = NOT_READ.find(([pattern]) => pattern.test(mimeType));
  throw AppError.badRequest(400, known
    ? `${fileName} is ${known[1]}. ${known[2]}`
    : `The content of ${fileName} is of no kind that can be read here. PDF, Word, Excel, CSV, text, pictures, video and sound can be added.`);
}
