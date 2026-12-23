/**
 * X2 — Watermark Service
 *
 * Two layers of watermarking:
 *
 * 1. VISIBLE (dynamic): Full name + badge/ID + station + timestamp + short
 *    session ID + IP hash overlaid diagonally on every raster tile at low
 *    opacity, plus a corner stamp. Provides instant visual accountability.
 *    Implemented by the document-analysis-service /render endpoint.
 *
 * 2. INVISIBLE (forensic): An HMAC-derived 32-bit payload (userId + sessionId
 *    + evidenceFileId + unix-minute) embedded into downloaded copies.
 *    Implemented by the document-analysis-service /watermark/embed endpoint.
 *    Survives JPEG q70 and 50% resize with measurable probability (see docs).
 *
 * The ORIGINAL stored in R2 is NEVER altered.
 * Working copies carry the watermark. Section 63 packages (P22) always
 * use the original + hash.
 */
import { createHmac } from 'crypto';
import { env } from '../env.js';
import { OtherBytes } from '../evidence/copies/checked-stream.js';
import { safeFetch } from '../utils/fetch.js';
import { AppError } from '../types/app-error.js';
import { serviceHeaders } from '../utils/service-headers.js';

export interface WatermarkProfile {
  text: string;         // Visible watermark text
  watermarkId: string;  // Invisible payload hex (first 8 chars shown in UI)
}

const DOC_SERVICE = env.DOCUMENT_ANALYSIS_SERVICE_URL;

/**
 * Derive the 32-byte invisible watermark payload for this delivery.
 * Based on HMAC-SHA256 over (userId:sessionId:evidenceFileId:minute).
 * The same inputs always produce the same id, enabling reverse lookup.
 */
export function deriveWatermarkId(opts: {
  userId: string;
  sessionId: string;
  evidenceFileId: string;
  /** Unix time truncated to the minute — default: now */
  minuteEpoch?: number;
}): string {
  const secret = env.WATERMARK_HMAC_SECRET;
  if (!secret) throw AppError.notConfigured('Watermarking', ['WATERMARK_HMAC_SECRET']);
  const minute = opts.minuteEpoch ?? Math.floor(Date.now() / 60000);
  const payload = `${opts.userId}:${opts.sessionId}:${opts.evidenceFileId}:${minute}`;
  return createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Build the dynamic visible watermark text for a user+session.
 */
export function buildWatermarkText(opts: {
  userName: string;
  userEmail: string;
  badgeId?: string;
  stationName: string;
  sessionShort: string; // first 8 chars of session id
  ipHash: string;       // first 8 chars of IP hash
}): string {
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
  const badge = opts.badgeId ? ` [${opts.badgeId}]` : '';
  return [
    `${opts.userName}${badge}`,
    opts.userEmail,
    opts.stationName,
    ts,
    `SID:${opts.sessionShort} IP:${opts.ipHash}`,
  ].join(' | ');
}

/**
 * Call the document-analysis-service /render endpoint.
 * Returns PNG bytes of the rasterized, visibly watermarked page.
 *
 * @param storageKey   Key of the working copy, never of the original
 * @param sha256       What has to be found there. Other bytes are not drawn
 * @param page         1-based page number (always 1 for images)
 * @param watermarkText  Full visible watermark string
 * @param classification  Case classification — drives opacity/blur
 */
export async function renderTile(opts: {
  storageKey: string;
  sha256?: string;
  page: number;
  watermarkText: string;
  classification?: string;
  /** `[x1, y1, x2, y2]` in the pixels of a photograph: render only that part. */
  crop?: [number, number, number, number];
}): Promise<Buffer> {
  const res = await safeFetch(`${DOC_SERVICE}/render`, {
    method: 'POST',
    headers: serviceHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      storageKey: opts.storageKey,
      sha256: opts.sha256,
      page: opts.page,
      watermarkText: opts.watermarkText,
      classification: opts.classification ?? 'ROUTINE',
      crop: opts.crop,
    }),
  });

  if (!res.ok) {
    if (res.status === 409) throw new OtherBytes();
    const body = await res.text().catch(() => 'unknown');
    // A page the file does not have: the service says how many it has.
    const noPage = res.status === 404 ? /"detail"\s*:\s*"(This file has [^"]+)"/.exec(body)?.[1] : undefined;
    if (noPage) throw AppError.notFound(404, noPage);
    throw new Error(`Document service /render failed: ${res.status} ${body}`);
  }

  const arrayBuf = await res.arrayBuffer();
  return Buffer.from(arrayBuf);
}

/** The statuses with which the document service says the file itself is the problem. */
const FILE_REFUSED = [400, 413, 422];

/** Sends a picture to the document service. 503 when the service cannot do its work. */
async function askWatermarkService(path: 'embed' | 'trace', formData: FormData, unavailable: string) {
  const res = await safeFetch(`${DOC_SERVICE}/watermark/${path}`, {
    method: 'POST',
    headers: serviceHeaders(),
    body: formData,
  }).catch(() => null);
  if (!res || (!res.ok && !FILE_REFUSED.includes(res.status))) {
    throw AppError.serviceUnavailable(503, unavailable);
  }
  return res;
}

/**
 * Embed an invisible forensic watermark into a picture via the document service.
 * Returns the marked picture (PNG). Throws when it could not be marked: an unmarked
 * picture is never handed back in its place.
 */
export async function embedInvisibleWatermark(
  imageBuffer: Buffer,
  watermarkId: string,
): Promise<Buffer> {
  const formData = new FormData();
  formData.append('file', new Blob([imageBuffer], { type: 'image/png' }), 'image.png');
  formData.append('payload', watermarkId.slice(0, 32)); // 32-hex chars = 128 bits

  const res = await askWatermarkService(
    'embed', formData, 'The watermarking service is not available, so this picture was not delivered.',
  );
  if (!res.ok) throw AppError.unprocessable(422, 'This picture cannot be watermarked, so it was not delivered.');
  return Buffer.from(await res.arrayBuffer());
}

/**
 * Decode the invisible watermark from an uploaded image via the document service.
 * Returns the raw hex payload and a confidence score (0–1). A trace that could not be run
 * throws: it must not read as "no mark found".
 * Used by the AUDIT_LOGGER /api/watermark/trace endpoint.
 */
export async function traceWatermark(
  imageBuffer: Buffer,
): Promise<{ payload: string | null; confidence: number }> {
  const formData = new FormData();
  formData.append('file', new Blob([imageBuffer], { type: 'image/png' }), 'trace.png');

  const res = await askWatermarkService('trace', formData, 'Watermark tracing is not available. The file was not checked.');
  if (!res.ok) throw AppError.unprocessable(422, 'This file could not be read as a picture, so it was not checked.');

  const data = await res.json() as { payload?: string; confidence?: number };
  return { payload: data.payload ?? null, confidence: data.confidence ?? 0 };
}
