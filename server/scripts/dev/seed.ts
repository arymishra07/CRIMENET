/**
 * Loads fictional sample cases through the running application: it signs in with the
 * development sign-in, registers cases, uploads files and imports them the way an officer
 * would, so everything on screen was produced by the real pipeline.
 *
 *   bun run dev:seed                      (stack on http://localhost:3000)
 *   CRIMENET_URL=http://host:port bun run dev:seed
 *
 * Needs AUTH_DEV_LOGIN, which the server refuses to enable in production. Running it again
 * adds nothing: cases that already exist are left as they are.
 */
import { browserCheck } from '../browser-check.js';
import { BANK_HOLDER, SAMPLE_CASES, TOWERS_CSV, bankCsv, callsCsv, firText } from './sample-data.js';

const BASE = (process.argv[2] ?? Bun.env['CRIMENET_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
/** Where officers open the web app. Differs from BASE only inside the stack's own network. */
const ORIGIN = Bun.env['CRIMENET_ORIGIN'] ?? BASE;
const cookies = new Map<string, string>();

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('origin', ORIGIN);
  if (cookies.size > 0) headers.set('cookie', [...cookies].map(([k, v]) => `${k}=${v}`).join('; '));
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');

  const response = await fetch(`${BASE}${path}`, { ...init, headers });
  for (const line of response.headers.getSetCookie()) {
    const [name, ...value] = line.split(';')[0]!.split('=');
    cookies.set(name!, value.join('='));
  }
  const body = (await response.json().catch(() => null)) as { data?: T; message?: string } | null;
  if (!response.ok) throw new Error(`${init.method ?? 'GET'} ${path}: ${response.status} ${body?.message ?? ''}`);
  return (body?.data ?? body) as T;
}

const post = <T>(path: string, body: unknown) => call<T>(path, { method: 'POST', body: JSON.stringify(body) });

async function upload(caseId: string, name: string, type: string, sourceType: string, text: string): Promise<string> {
  const form = new FormData();
  form.append('sourceType', sourceType);
  form.append('file', new File([text], name, { type }));
  const result = await call<{ results: { evidenceFileId: string }[] }>(`/api/evidence/cases/${caseId}`, {
    method: 'POST',
    body: form,
  });
  return result.results[0]!.evidenceFileId;
}

async function importFile(fileId: string, sourceType: string, extra: Record<string, unknown> = {}) {
  const preview = await post<{ profileMatch: { suggestedMapping: Record<string, string> } }>(
    `/api/evidence/${fileId}/import/preview`,
    { sourceType },
  );
  return post<{ inserted: number; skipped: number; errorRows: unknown[] }>(`/api/evidence/${fileId}/import/commit`, {
    sourceType,
    mapping: preview.profileMatch.suggestedMapping,
    ...extra,
  });
}

async function main(): Promise<void> {
  await call('/api/auth/dev/sign-in', { method: 'POST', body: JSON.stringify({ role: 'INSPECTOR' }), headers: await browserCheck(BASE, 'sample-sign-in', {}, ORIGIN) });
  const session = await call<{ user: { policeStationId: string } }>('/api/auth/get-session');
  const stationId = session.user.policeStationId;

  const now = Date.now();
  const year = new Date(now).getFullYear();
  let created = 0;

  const list = await call<{ firNumber: string }[] | { data: { firNumber: string }[] }>('/api/cases?pageSize=100');
  const existing = new Set((Array.isArray(list) ? list : list.data).map((row) => row.firNumber));

  for (const sample of SAMPLE_CASES) {
    if (existing.has(sample.firNumber)) {
      console.log(`${sample.firNumber}: already there, left as it is`);
      continue;
    }

    const occurredAt = new Date(now - sample.daysAgo * 24 * 60 * 60 * 1000);
    const record = await post<{ id: string }>('/api/cases', {
      firNumber: sample.firNumber,
      firYear: year,
      policeStationId: stationId,
      offenseType: sample.offenseType,
      narrative: sample.narrative,
      latitude: sample.latitude,
      longitude: sample.longitude,
      occurredAt: occurredAt.toISOString(),
      registeredAt: new Date(occurredAt.getTime() + 2 * 60 * 60 * 1000).toISOString(),
    });
    created++;
    console.log(`${sample.firNumber}: registered`);

    if (!sample.files) continue;
    await upload(record.id, `${sample.firNumber}-fir.txt`, 'text/plain', 'FIR', firText(sample));
    const calls = await upload(record.id, `${sample.firNumber}-calls.csv`, 'text/csv', 'CDR', callsCsv(occurredAt));
    const bank = await upload(record.id, `${sample.firNumber}-statement.csv`, 'text/csv', 'BANK_STATEMENT', bankCsv(occurredAt));
    const c = await importFile(calls, 'CDR');
    const b = await importFile(bank, 'BANK_STATEMENT', { holderAccount: BANK_HOLDER });
    console.log(`  call records: ${c.inserted} in, ${c.errorRows.length} refused; transfers: ${b.inserted} in, ${b.errorRows.length} refused`);
    const towers = await post<{ upserted: number }>(`/api/cases/${record.id}/cdr/towers/import`, { csv: TOWERS_CSV });
    console.log(`  cell towers: ${towers.upserted}`);
  }

  console.log(created === 0 ? 'Nothing to add.' : `Done: ${created} fictional cases added at ${ORIGIN}.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
