/**
 * The text of an office document. A DOCX is read here, with mammoth; the older and the open formats, and the pictures in
 * all of them, by the document service.
 */
import mammoth from 'mammoth';
import { AppError } from '../../types/app-error.js';
import { logger } from '../../utils/logger.js';
import { isAboutTheFile, NOT_LOOKED_AT, notesOf, readOffice, type OfficeText } from './office-text.js';

export const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export interface DocumentText {
  /** The parts one after the other: first what is written, then what stands beside it and in its pictures. */
  parts: string[];
  /** What was left out. Null: nothing was. */
  note: string | null;
  complete: boolean;
}

/** What is written in the document, without its pictures. */
export async function docxText(buffer: Buffer): Promise<string> {
  const { value, messages } = await mammoth.extractRawText({ buffer }).catch(() => {
    throw AppError.unprocessable(422, 'The Word file is damaged or locked, so it could not be read.');
  });
  const warnings = messages.filter(({ type }) => type === 'warning').map(({ message }) => message);
  if (warnings.length > 0) logger.warn(warnings, '[parsers/doc] mammoth warnings:');
  return value.trim();
}

const picturesOf = ({ pictures }: OfficeText) =>
  pictures.filter(({ state }) => state === 'read').map(({ number, text }) => `Picture ${number} in the file (its text was read by software):\n${text!.trim()}`);

/** The pictures of a DOCX. The text of the file is good without them, so a service that is away does not stop the reading. */
async function docxPictures(buffer: Buffer): Promise<Omit<DocumentText, 'parts'> & { parts: string[] }> {
  if (!buffer.includes('word/media/') && !buffer.includes('word/embeddings/')) return { parts: [], note: null, complete: true };
  try {
    const read = await readOffice(buffer);
    return { parts: picturesOf(read), ...notesOf(read) };
  } catch (error) {
    if (!isAboutTheFile(error)) logger.warn({ err: error }, '[parsers/doc] The pictures of a document were not read');
    return { parts: [], ...NOT_LOOKED_AT };
  }
}

export async function extractDocText(buffer: Buffer, mimeType: string): Promise<DocumentText> {
  let read: DocumentText;
  if (mimeType === DOCX) {
    const text = await docxText(buffer);
    const pictures = await docxPictures(buffer);
    read = { ...pictures, parts: [text, ...pictures.parts] };
  } else {
    const office = await readOffice(buffer);
    read = { parts: [office.text ?? '', ...office.beside.map(({ label, text }) => `${label}:\n${text}`), ...picturesOf(office)], ...notesOf(office) };
  }
  const parts = read.parts.map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) {
    throw AppError.unprocessable(422, `There is no text in this document, so nothing could be read. ${read.note ?? 'It may be empty.'}`);
  }
  return { ...read, parts };
}
