/** Asks the document service about a stored recording. It fetches the bytes itself and says which bytes it saw. */
import { z } from 'zod';
import { env } from '../../env.js';
import { AppError } from '../../types/app-error.js';
import { safeFetch } from '../../utils/fetch.js';
import { serviceHeaders } from '../../utils/service-headers.js';
import { OtherBytes } from '../copies/checked-stream.js';
import type { Copy } from '../copies/working-copy.js';
import { fingerprintAnswer, picturesAnswer, readAnswer } from './media-report.js';
import { howPlayed } from './media.schemas.js';

/** Each a little longer than the service gives itself once it has its copy of the file. */
const TIMEOUT_MS = { read: 270_000, pictures: 290_000, view: 200_000, play: 2_100_000, fingerprint: 60_000 };
/** The copy comes first. A store that is slower than this counts as not answering. The overview may take as long again. */
const COPIED_PER_MS = 25_000;
const extraMs = (path: keyof typeof TIMEOUT_MS, sizeBytes: bigint) => Math.ceil(Number(sizeBytes) / COPIED_PER_MS) * (path === 'pictures' || path === 'play' ? 2 : 1);

async function ask(path: keyof typeof TIMEOUT_MS, sizeBytes: bigint, body: object): Promise<Response> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw AppError.notConfigured('Reading recordings', ['DOCUMENT_ANALYSIS_SERVICE_URL']);
  const response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/media/${path}`, {
    method: 'POST',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS[path] + extraMs(path, sizeBytes)),
    // Without this Bun gives up after five minutes without a byte, and the answer comes all at once.
    ...{ timeout: false },
  }).catch((error: unknown) => {
    if (error instanceof AppError) throw error;
    throw AppError.serviceUnavailable(503, 'The document service did not answer, so the recording was not read.');
  });
  if (response.ok) return response;
  if (response.status === 409) throw new OtherBytes();

  const answer = (await response.json().catch(() => null)) as { detail?: unknown } | null;
  const reason = typeof answer?.detail === 'string' ? answer.detail.slice(0, 300) : 'The recording could not be read';
  if (response.status === 504) throw AppError.timedOut(reason);
  // 404, 413 and 422 are about the recording; asking again would give the same answer.
  if ([404, 413, 422].includes(response.status)) throw AppError.unprocessable(response.status, reason);
  throw AppError.serviceUnavailable(503, reason);
}

interface StoredFile extends Copy { sizeBytes: bigint }

async function askAbout<T extends z.ZodType<{ sha256: string }>>(
  path: 'read' | 'pictures' | 'fingerprint', schema: T, file: StoredFile,
): Promise<z.infer<T>> {
  const { storageKey, sha256, sizeBytes } = file;
  const response = await ask(path, sizeBytes, { storageKey, sha256 });
  const answer = schema.safeParse(await response.json().catch(() => null));
  if (!answer.success) throw AppError.unprocessable(422, 'The document service answered in a form this server does not know');
  if (answer.data.sha256 !== sha256) throw new OtherBytes();
  return answer.data;
}

export const readRecording = (file: StoredFile) => askAbout('read', readAnswer, file);
export const makePictures = (file: StoredFile) => askAbout('pictures', picturesAnswer, file);
export const fingerprintPicture = (file: StoredFile) => askAbout('fingerprint', fingerprintAnswer, file);

const copyNotes = z.object({
  sha256: z.string().regex(/^[0-9a-f]{64}$/), how: howPlayed, mimeType: z.enum(['video/mp4', 'video/webm', 'audio/mp4']), tool: z.string().min(1), size: z.coerce.number().int().min(1),
});

/** A copy every browser plays, still on its way: `body` has to be read to the end. */
export async function askForPlayingCopy({ storageKey, sha256, sizeBytes }: StoredFile): Promise<z.infer<typeof copyNotes> & { body: ReadableStream<Uint8Array> }> {
  const { headers, body } = await ask('play', sizeBytes, { storageKey, sha256 });
  const notes = copyNotes.safeParse({
    sha256: headers.get('x-copy-sha256'), how: headers.get('x-copy-how'), mimeType: headers.get('content-type'), tool: headers.get('x-copy-tool'), size: headers.get('content-length'),
  });
  if (!notes.success || !body) throw AppError.unprocessable(422, 'The document service answered in a form this server does not know');
  if (headers.get('x-media-sha256') !== sha256) throw new OtherBytes();
  return { ...notes.data, body };
}

export interface Moment { at?: number; pts?: number }

export interface MomentView {
  image: Buffer;
  /** Null for sound, which has no frames. */
  pts: string | null;
  seconds: string;
  previous: string | null;
  next: string | null;
}

/** The frame on show at a moment, or the loudness around it, with the officer's name across it. */
export async function viewMoment({ storageKey, sha256, sizeBytes }: StoredFile, moment: Moment, watermarkText: string): Promise<MomentView> {
  const response = await ask('view', sizeBytes, { storageKey, sha256, watermarkText, ...moment });
  const note = (name: string) => response.headers.get(`x-media-${name}`);
  return {
    image: Buffer.from(await response.arrayBuffer()),
    pts: note('pts'), seconds: note('seconds') ?? '', previous: note('previous'), next: note('next'),
  };
}
