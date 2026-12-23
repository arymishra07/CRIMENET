/** Opens a table by what the file holds. Its name says little: a bank's "xls" is often a web page or plain text. */
import { AppError } from '../types/app-error.js';
import { openTextTable } from './read-text-table.js';
import { openXlsx } from './read-xlsx.js';
import type { OpenedTable } from './table.js';
import { openByService } from './table-service.js';

const startsWith = (bytes: Buffer, ...codes: number[]) => codes.every((code, at) => bytes[at] === code);
/** Text of a web page or of an XML file, in one or two bytes a letter. */
const isMarkup = (bytes: Buffer) => {
  const start = bytes.subarray(0, 4000).toString('latin1').replaceAll('\0', '').toLowerCase();
  return /^[^a-z0-9<]*<(?:!doctype|html|\?xml|meta|head|body|table|style|div)/.test(start)
    || /^\s*(?:mime-version|content-type|from|subject|date|snapshot-content-location):/.test(start) && start.includes('multipart/related');
};

export async function openTable(bytes: Buffer): Promise<OpenedTable> {
  if (bytes.length === 0) throw AppError.unprocessable(422, 'This file is empty.');
  if (startsWith(bytes, 0x50, 0x4b)) {
    // An OpenDocument file says what it is in its first part, which is never packed.
    const isOpenDocument = bytes.subarray(30, 200).toString('latin1').includes('mimetypeapplication/vnd.oasis.opendocument');
    return isOpenDocument ? openByService(bytes) : openXlsx(bytes);
  }
  const isOld = startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0) || (bytes[0] === 0x09 && [0x00, 0x02, 0x04, 0x08].includes(bytes[1]!));
  if (isOld || isMarkup(bytes)) return openByService(bytes);
  if (startsWith(bytes, 0x25, 0x50, 0x44, 0x46)) throw AppError.unprocessable(422, 'No table with days and amounts was found in this PDF, so there is nothing to import.');
  return openTextTable(bytes);
}
