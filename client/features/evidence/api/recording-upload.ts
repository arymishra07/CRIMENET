/**
 * Large recordings are sent in parts, straight from this tab. The sending lives outside the screens, so it goes on
 * while the officer looks at something else; it ends with the tab. What has arrived stays with the server.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { apiClient } from '@/lib/api/client';
import { AppError } from '@/lib/api/error';
import type { paths } from '@/lib/api/generated-types';
import { INLINE_ERRORS } from '@/lib/api/inline-errors';
import { unwrap, type ApiResult } from '@/lib/api/unwrap';
import { useCan } from '@/lib/hooks/use-can';
import type { Collection } from './file-times';

type ListAnswer = paths['/api/evidence/cases/{caseId}/uploads']['get']['responses'][200]['content']['application/json']['data'];
type DetailAnswer = paths['/api/evidence/uploads/{uploadId}']['get']['responses'][200]['content']['application/json']['data'];
export type RecordingUpload = ListAnswer['uploads'][number];

export interface Sending {
  file: File;
  phase: 'comparing' | 'sending' | 'waiting' | 'paused' | 'sent';
  /** Bytes the server has, or bytes compared. */
  done: number;
  problem?: string;
}

const AT_ONCE = 3;
const TRIES = 6;
export const WAIT = { busy: 60_000, lost: 5_000 };
const UPLOAD = '/api/evidence/uploads/{uploadId}';
const listKey = (caseId: string) => ['recording-uploads', caseId];

const sendings = new Map<string, Sending>();
const stops = new Map<string, AbortController>();
/** The file was compared with what the server has. A second choice after a closed tab may be another file. */
const compared = new Set<string>();
const listeners = new Set<() => void>();
let shown: ReadonlyMap<string, Sending> = new Map();
const NONE: ReadonlyMap<string, Sending> = new Map();

function warnOnLeave(event: BeforeUnloadEvent) {
  event.preventDefault();
}

function show(id: string, change: Partial<Sending> | null) {
  if (change) sendings.set(id, { ...sendings.get(id)!, ...change });
  else sendings.delete(id);
  shown = new Map(sendings);
  const busy = [...sendings.values()].some(({ phase }) => phase !== 'paused' && phase !== 'sent');
  window.removeEventListener('beforeunload', warnOnLeave);
  if (busy) window.addEventListener('beforeunload', warnOnLeave);
  listeners.forEach((listener) => listener());
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useSendings = () => useSyncExternalStore(subscribe, () => shown, () => NONE);

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const stop = () => (clearTimeout(timer), reject(new DOMException('Stopped', 'AbortError')));
    const timer = setTimeout(() => (signal.removeEventListener('abort', stop), resolve()), ms);
    signal.addEventListener('abort', stop, { once: true });
  });

async function hashOf(bytes: ArrayBuffer): Promise<string> {
  if (!globalThis.crypto?.subtle) throw new Error('This browser can send large recordings only over a secure connection (https).');
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readPart(file: File, upload: RecordingUpload, number: number): Promise<ArrayBuffer> {
  try {
    return await file.slice((number - 1) * upload.partBytes, number * upload.partBytes).arrayBuffer();
  } catch {
    throw new Error('The file can no longer be read. It may have been moved, changed or unplugged. Choose it again.');
  }
}

async function sendPart(upload: RecordingUpload, file: File, number: number, signal: AbortSignal): Promise<void> {
  const bytes = await readPart(file, upload, number);
  const sha256 = await hashOf(bytes);
  for (let tries = 1; ; tries++) {
    signal.throwIfAborted();
    let status = 0;
    let reason = 'The connection to the server was lost.';
    try {
      const result = (await apiClient.PUT(`${UPLOAD}/parts/{number}`, {
        params: { path: { uploadId: upload.id, number } },
        headers: { ...INLINE_ERRORS, 'Content-Type': 'application/octet-stream', 'X-Part-SHA256': sha256 },
        body: bytes,
        bodySerializer: (body: ArrayBuffer) => body,
        signal,
      })) as ApiResult;
      if (!result.error && result.data) return;
      status = result.response?.status ?? 0;
      reason = result.error?.message ?? reason;
    } catch (error) {
      if (signal.aborted) throw error;
    }
    // Refusals stay refusals. A busy server, a store that is away or a lost connection may pass.
    if (![0, 429, 502, 503, 504].includes(status) || tries === TRIES) throw new AppError(reason, status);
    show(upload.id, { phase: 'waiting', problem: reason });
    await pause(status === 429 ? WAIT.busy : WAIT.lost * tries, signal);
    show(upload.id, { phase: 'sending', problem: undefined });
  }
}

async function compare(upload: RecordingUpload, file: File, arrived: DetailAnswer['arrived'], signal: AbortSignal) {
  show(upload.id, { phase: 'comparing', done: 0 });
  for (const { number, sha256 } of arrived) {
    signal.throwIfAborted();
    if ((await hashOf(await readPart(file, upload, number))) !== sha256) {
      throw new Error('This is not the file the upload was started with. Choose the right one, or cancel this upload.');
    }
    show(upload.id, { done: Math.min(sendings.get(upload.id)!.done + upload.partBytes, file.size) });
  }
  compared.add(upload.id);
}

/** Sends what is missing and then says that all is there. Resolves when that is done, or when it was paused or failed. */
async function run(queryClient: QueryClient, caseId: string, upload: RecordingUpload, file: File): Promise<void> {
  const stop = new AbortController();
  stops.get(upload.id)?.abort();
  stops.set(upload.id, stop);
  const { signal } = stop;
  sendings.set(upload.id, { file, phase: 'sending', done: 0 });
  try {
    const path = { params: { path: { uploadId: upload.id } }, headers: INLINE_ERRORS, signal };
    const detail = unwrap<DetailAnswer>((await apiClient.GET(UPLOAD, path)) as ApiResult, (value) => Array.isArray(value.arrived));
    if (!compared.has(upload.id)) await compare(upload, file, detail.arrived, signal);
    const here = new Set(detail.arrived.map(({ number }) => number));
    const sizeOf = (number: number) => Math.min(upload.partBytes, file.size - (number - 1) * upload.partBytes);
    const missing = Array.from({ length: upload.partCount }, (_, index) => index + 1).filter((number) => !here.has(number));
    show(upload.id, { phase: 'sending', problem: undefined, done: [...here].reduce((sum, number) => sum + sizeOf(number), 0) });
    const next = async (number: number) => {
      await sendPart(upload, file, number, signal);
      show(upload.id, { done: sendings.get(upload.id)!.done + sizeOf(number) });
    };
    // The first part shows whether this is a recording at all, so nothing else is sent before it was accepted.
    if (missing[0] === 1) await next(missing.shift()!);
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      for (let number = missing.shift(); number !== undefined; number = missing.shift()) await next(number);
    }));
    unwrap((await apiClient.POST(`${UPLOAD}/finish`, { ...path, body: {} })) as ApiResult, () => true);
    show(upload.id, { phase: 'sent' });
  } catch (error) {
    // A newer run of the same upload took over, or it was cancelled.
    if (stops.get(upload.id) !== stop) return;
    const paused = signal.aborted;
    stop.abort();
    show(upload.id, { phase: 'paused', problem: paused ? undefined : error instanceof Error ? error.message : 'The upload stopped.' });
  } finally {
    if (stops.get(upload.id) === stop) stops.delete(upload.id);
    void queryClient.invalidateQueries({ queryKey: listKey(caseId) });
  }
}

async function fetchList(caseId: string): Promise<ListAnswer> {
  const result = (await apiClient.GET('/api/evidence/cases/{caseId}/uploads', { params: { path: { caseId } }, headers: INLINE_ERRORS })) as ApiResult;
  return unwrap<ListAnswer>(result, (value) => Array.isArray(value.uploads));
}

/** The officer's own uploads of this case, and what this tab is sending. */
export function useRecordingUploads(caseId: string) {
  const queryClient = useQueryClient();
  const allowed = useCan('evidence', 'add');
  const list = useQuery({
    queryKey: listKey(caseId), queryFn: () => fetchList(caseId), enabled: allowed && caseId !== '', retry: false,
    refetchInterval: (query) => (query.state.data?.uploads.some(({ state }) => state === 'CHECKING') ? 10_000 : false),
  });
  const recorded = list.data?.uploads.filter(({ state }) => state === 'RECORDED').length ?? 0;
  useEffect(() => {
    if (recorded === 0) return;
    void queryClient.invalidateQueries({ queryKey: ['evidence', caseId] });
    void queryClient.invalidateQueries({ queryKey: ['uploads', 'receipts'] });
  }, [recorded, queryClient, caseId]);
  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const stop = stops.get(id);
      stops.delete(id);
      stop?.abort();
      const result = (await apiClient.POST(`${UPLOAD}/cancel`, { params: { path: { uploadId: id } }, body: {}, headers: INLINE_ERRORS })) as ApiResult;
      unwrap(result, () => true);
    },
    onSuccess: (_, id) => show(id, null),
    onError: (error, id) => {
      if (sendings.has(id)) show(id, { phase: 'paused', problem: error.message });
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: listKey(caseId) }),
  });
  return {
    uploads: list.data?.uploads ?? [],
    cancel,
    pause: (id: string) => stops.get(id)?.abort(),
    /** With the file chosen again after a closed tab, or with the one this tab still has. */
    goOn: (upload: RecordingUpload, file: File) => {
      if (sendings.get(upload.id)?.file !== file) compared.delete(upload.id);
      return run(queryClient, caseId, upload, file);
    },
  };
}

const looksLikeRecording = (file: File) => /^(video|audio)\//.test(file.type) ||
  /\.(mp4|m4v|mov|3gp|3g2|mkv|webm|avi|wmv|asf|ts|mts|m2ts|mpg|mpeg|vob|dat|flv|dav|h26[45]|hevc|wav|mp3|m4a|aac|amr|ogg|oga|opus|flac|wma|aiff?|caf)$/i.test(file.name);

/** The upload that was begun with this very file. Recorders give many files the same name and length, so a part has to agree. */
async function begunWith(file: File, uploads: RecordingUpload[]): Promise<RecordingUpload | undefined> {
  for (const upload of uploads.filter(({ state, fileName, sizeBytes }) => state === 'RECEIVING' && fileName === file.name && sizeBytes === file.size)) {
    const result = (await apiClient.GET(UPLOAD, { params: { path: { uploadId: upload.id } }, headers: INLINE_ERRORS })) as ApiResult;
    const { state, arrived } = unwrap<DetailAnswer>(result, (value) => Array.isArray(value.arrived));
    const [first] = arrived;
    if (state === 'RECEIVING' && first && (await hashOf(await readPart(file, upload, first.number))) === first.sha256) return upload;
  }
  return undefined;
}

/** Takes a recording that is too large for one piece and starts to send it, or goes on with it. False: the file goes the usual way. */
export async function takeLargeRecording(
  queryClient: QueryClient, caseId: string, file: File, sourceType?: string, collection?: Collection | null,
): Promise<false | 'STARTED' | 'GOES_ON'> {
  if (!looksLikeRecording(file)) return false;
  // Without an answer the usual way is tried, and that says what is wrong.
  const list = await queryClient.ensureQueryData({ queryKey: listKey(caseId), queryFn: () => fetchList(caseId) }).catch(() => null);
  if (!list || file.size <= list.onePieceBytes) return false;
  // Without an answer it starts anew, as any other file.
  const begun = await begunWith(file, list.uploads).catch(() => undefined);
  if (begun) {
    if (!stops.has(begun.id)) void run(queryClient, caseId, begun, file);
    return 'GOES_ON';
  }
  const result = (await apiClient.POST('/api/evidence/cases/{caseId}/uploads', {
    params: { path: { caseId } },
    body: { fileName: file.name, mimeType: file.type, sizeBytes: file.size, ...(sourceType ? { sourceType } : {}), ...(collection ? { collection } : {}) },
    headers: INLINE_ERRORS,
  })) as ApiResult;
  const upload = unwrap<RecordingUpload>(result, (value) => typeof value.id === 'string');
  compared.add(upload.id);
  void run(queryClient, caseId, upload, file);
  await queryClient.invalidateQueries({ queryKey: listKey(caseId) });
  return 'STARTED';
}
