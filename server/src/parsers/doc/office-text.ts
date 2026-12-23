/** What the document service reads in office files: the text of .doc, .rtf and .odt, and the pictures in all of them. */
import { z } from 'zod';
import { env } from '../../env.js';
import { AppError } from '../../types/app-error.js';
import { safeFetch } from '../../utils/fetch.js';
import { refusalOf } from '../document-service.js';

const picture = z.object({
  number: z.number(),
  /** small: a line or a logo. again: the same picture as before. */
  state: z.enum(['read', 'empty', 'unread', 'small', 'again']),
  text: z.string().optional(),
  confidence: z.number().nullish(),
});
const answer = z.object({
  text: z.string().nullish(),
  beside: z.array(z.object({ label: z.string(), text: z.string() })),
  pictures: z.array(picture),
  /** Drawings and embedded objects in forms that cannot be opened. */
  others: z.number(),
  cut: z.boolean(),
});
export type OfficeText = z.infer<typeof answer>;

export async function readOffice(buffer: Buffer): Promise<OfficeText> {
  const form = new FormData();
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw new Error('DOCUMENT_ANALYSIS_SERVICE_URL is required for reading this kind of document');
  form.append('file', new Blob([new Uint8Array(buffer)]), 'document');
  const response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/office-text`, {
    method: 'POST', headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY }, body: form,
  });
  if (!response.ok) throw await refusalOf(response, 'Reading the document');
  return answer.parse(await response.json());
}

const count = (many: number, one: string, more = `${one}s`) => `${many} ${many === 1 ? one : more}`;
/** Below this the reader was guessing, as with pictures that are files of their own. */
const CLEAR = 0.7;

/** What an officer has to know about a file whose text is not all of it. `complete` is false when something was not read. */
export function notesOf({ pictures, others, cut }: Pick<OfficeText, 'pictures' | 'others' | 'cut'>): { note: string | null; complete: boolean } {
  const of = (state: string) => pictures.filter((one) => one.state === state).length;
  const looked = of('read') + of('empty') + of('unread');
  const unclear = pictures.filter(({ state, confidence }) => state === 'read' && (confidence ?? 1) < CLEAR).length;
  const parts = [
    ...(looked ? [`The file holds ${count(looked, 'picture')}.`] : []),
    ...(of('read') ? [`Software read the text in ${of('read')} of them.`] : []),
    ...(of('empty') ? [`No text was found in ${of('empty')}.`] : []),
    ...(of('unread') ? [`${of('unread')} could not be read. Look at ${of('unread') === 1 ? 'it' : 'them'} yourself.`] : []),
    ...(unclear ? [`The text in ${count(unclear, 'picture')} was hard to read and can be wrong.`] : []),
    ...(others ? [`${count(others, 'drawing or embedded object', 'drawings or embedded objects')} could not be opened, so nothing was read there.`] : []),
    ...(cut ? ['The text is longer than can be taken in, so its end is missing.'] : []),
  ];
  return { note: parts.join(' ') || null, complete: of('unread') + unclear + others === 0 && !cut };
}

export const NOT_LOOKED_AT = { note: 'The file holds pictures. They were not read, because the document service did not answer. Read the file again later, or look at them yourself.', complete: false };

/** A refusal is about these very bytes. Anything else can be over at the next try. */
export const isAboutTheFile = (error: unknown) => error instanceof AppError && error.statusCode < 500;
