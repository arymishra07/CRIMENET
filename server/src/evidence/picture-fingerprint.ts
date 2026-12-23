/** Asks the document service for the fingerprint of a stored picture: what it looks like, not its bytes. */
import { z } from 'zod';
import { env } from '../env.js';
import { safeFetch } from '../utils/fetch.js';
import { readWorkingCopy } from './copies/working-copy.js';

const TIMEOUT_MS = 60_000;
const answer = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{64}$/).nullable() });

/** Null for a picture with too little in it to be told apart, such as a logo on white paper. */
export async function pictureFingerprint(file: { id: string; detectedMimeType: string }): Promise<string | null> {
  if (!env.DOCUMENT_ANALYSIS_SERVICE_URL) throw new Error('The document service is not set up. Set DOCUMENT_ANALYSIS_SERVICE_URL.');
  const bytes = await readWorkingCopy(file.id);
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(bytes)], { type: file.detectedMimeType }), 'original');
  const response = await safeFetch(`${env.DOCUMENT_ANALYSIS_SERVICE_URL}/picture-fingerprint`, {
    method: 'POST',
    headers: { 'x-internal-service-key': env.INTERNAL_SERVICE_KEY },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`The document service refused the picture: ${response.status}`);
  return answer.parse(await response.json()).fingerprint;
}
