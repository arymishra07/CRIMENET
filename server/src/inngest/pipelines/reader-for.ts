/** Which reader opens which kind of file. A kind that is not listed has none; it is never tried on another reader. */
import { isRecording } from '../../evidence/media/media-types.js';
import { PICTURES } from '../../evidence/picture-kinds.js';

export type Reader = 'image' | 'table' | 'document' | 'recording';

const TABLES = ['text/csv', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/vnd.oasis.opendocument.spreadsheet'];
const DOCUMENTS = [
  'application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/rtf', 'application/vnd.oasis.opendocument.text', 'text/plain', 'application/json',
];

/** Whether anything looks for text in such a file. */
export const hasTextReader = (mimeType: string): boolean => PICTURES.includes(mimeType) || DOCUMENTS.includes(mimeType);

export function readerFor(mimeType: string): Reader | null {
  if (mimeType.startsWith('image/')) return 'image';
  if (TABLES.includes(mimeType)) return 'table';
  if (isRecording(mimeType)) return 'recording';
  return DOCUMENTS.includes(mimeType) ? 'document' : null;
}
