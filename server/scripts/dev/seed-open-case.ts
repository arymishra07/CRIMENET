/**
 * Loads one complete published case through the running application, the way an officer would: call and message tables
 * of two phones, mails, reports, photos and a video. Where it comes from: open-case/README.md.
 *
 *   bun run dev:seed:open-case              (stack on http://localhost:3000)
 *   CRIMENET_URL=http://host:port bun run dev:seed:open-case
 *
 * Running it again adds what is missing, and nothing when all is there. The files are read in the background afterwards.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Officer, type Answer } from '../demo-review/api.js';

const BASE = (process.argv[2] ?? Bun.env['CRIMENET_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
const FILES = join(import.meta.dir, 'open-case/files');
const FIR_NUMBER = 'NGDC-2012';
const TYPES: Record<string, string> = { '.csv': 'text/csv', '.txt': 'text/plain', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };
/** Which device a file came from, as the officer who took it over would write it down. */
const SOURCES: Array<[RegExp, string]> = [
  [/^carry-phone/, "Carry's phone"], [/^(tracy-phone|needs)/, "Tracy's phone"], [/./, "Carry's tablet"],
];

function taken(what: string, { status, message, data }: Answer) {
  if (status >= 300) throw new Error(`${what}: ${status} ${message}`);
  return data;
}

const officer = await Officer.signIn(BASE, 'INSPECTOR', Bun.env['CRIMENET_ORIGIN'] ?? BASE);
const listed = taken('The list of cases', await officer.get(`/api/cases?pageSize=100`));
const there = (Array.isArray(listed) ? listed : listed.data).find(({ firNumber }: { firNumber: string }) => firNumber === FIR_NUMBER) as { id: string } | undefined;

async function register(): Promise<string> {
  const { user } = (await (await officer.send('/api/auth/get-session')).json()) as { user: { policeStationId: string } };
  const { id } = taken('New case', await officer.post('/api/cases', {
    firNumber: FIR_NUMBER, firYear: 2012, policeStationId: user.policeStationId, offenseType: 'Theft',
    narrative: 'Published exercise, acted by volunteers in Washington in 2012: a plan to steal stamps from a gallery and to damage its pictures.',
    occurredAt: '2012-07-12T16:00:00.000Z', registeredAt: '2012-07-16T14:00:00.000Z', latitude: 38.8913, longitude: -77.0199,
  }));
  console.log(`${FIR_NUMBER}: registered`);
  return id;
}

const caseId = there?.id ?? await register();
const held = new Map<string, { id: string; importSummary: unknown }>();
if (there) {
  const { items, firs } = taken('The files of the case', await officer.get(`/api/evidence/cases/${caseId}?limit=500`));
  for (const file of [...items, ...firs]) held.set(file.originalFileName, file);
}

async function handOver(name: string, isTable: boolean): Promise<string> {
  const type = TYPES[extname(name)]!;
  const form = new FormData();
  if (isTable) form.append('sourceType', 'CDR');
  else if (type.startsWith('image/')) form.append('sourceType', 'PHOTO');
  else form.append('firAnswer', 'NOT_FIR');
  form.append('collection', JSON.stringify({ source: SOURCES.find(([start]) => start.test(name))![1] }));
  form.append('file', new Blob([new Uint8Array(readFileSync(join(FILES, name)))], { type }), name);
  const response = await officer.send(`/api/evidence/cases/${caseId}`, { method: 'POST', body: form });
  const answer = (await response.json()) as { message?: string; data?: { results: Array<{ evidenceFileId: string }> } };
  return taken(name, { status: response.status, message: answer.message ?? '', data: answer.data }).results[0].evidenceFileId;
}

let added = 0;
for (const name of readdirSync(FILES).sort()) {
  const isTable = /-(calls|messages)\.csv$/.test(name);
  const before = held.get(name);
  if (before && (!isTable || before.importSummary)) continue;
  const fileId = before?.id ?? await handOver(name, isTable);
  added++;
  if (!isTable) continue;
  // The tables name the zone of their times. Bare numbers are American, which the officer has to say.
  const words = { sourceType: 'CDR', country: 'US' };
  const { profileMatch, dates } = taken(`Columns of ${name}`, await officer.post(`/api/evidence/${fileId}/import/preview`, words));
  const { inserted, errorRows } = taken(`Import of ${name}`, await officer.post(`/api/evidence/${fileId}/import/commit`, { ...words, mapping: profileMatch.suggestedMapping, dateOrder: dates.order }));
  console.log(`  ${name}: ${inserted} rows in, ${errorRows.length} refused`);
}
console.log(added === 0 ? `${FIR_NUMBER}: already there, left as it is` : `  ${added} files handed over. They are read in the background; the case fills up over the next minutes.`);
