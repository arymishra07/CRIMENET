/** What the officers do with the files of a case. Keeps the answers as they came and judges nothing. */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import { Client } from 'pg';
import { Officer, until, type Answer } from '../demo-review/api.js';

const TYPES: Record<string, string> = {
  '.csv': 'text/csv', '.txt': 'text/plain', '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.mp4': 'video/mp4', '.mp3': 'audio/mpeg',
};
const CALLS = ['carry-phone-calls.csv', 'carry-phone-messages.csv', 'tracy-phone-calls.csv', 'tracy-phone-messages.csv'];
/** The two owners as the phones themselves name them, and the two people both or one of them wrote to most. */
const ASKED = { carry: '+12027252124', tracy: '+17033409661', pat: '+15713083236', terry: '+17038296071' };
/** Which device a file came from, as the officer who took it over would write it down. */
const SOURCES: Array<[RegExp, string]> = [[/carry-tablet|map_english|securedownload|funny video/, "Carry's tablet"], [/carry/, "Carry's phone"], [/keylogger/, "Tracy's computer, mails of a key logger"], [/./, "Tracy's phone"]];

export async function play({ address, database, given, folder, allPictures }: { address: string; database: string; given: string; folder: string; allPictures: boolean }) {
  const inspector = await Officer.signIn(address, 'INSPECTOR');
  const supervisor = await Officer.signIn(address, 'SUPERVISOR');
  const answers: Record<string, unknown> = {};
  const keep = <T>(name: string, value: T): T => {
    answers[name] = value;
    return value;
  };
  const ask = async (name: string, path: string, body?: unknown, officer = inspector) =>
    keep(name, await (body === undefined ? officer.get(path) : officer.post(path, body)).catch((error): Answer => ({ status: 0, message: String(error), data: null })));

  const station = ((await (await inspector.send('/api/auth/get-session')).json()) as { user: { policeStationId: string } }).user.policeStationId;
  const opened = await ask('case', '/api/cases', {
    firNumber: 'NGDC-2012', firYear: 2012, policeStationId: station, offenseType: 'Theft',
    narrative: 'Published exercise, acted by volunteers: a plan to steal stamps from a gallery and to damage its pictures.',
    occurredAt: '2012-07-12T16:00:00.000Z', registeredAt: '2012-07-16T14:00:00.000Z', latitude: 38.8913, longitude: -77.0199,
  });
  if (opened.status !== 201) throw new Error(`New case: ${opened.status} ${opened.message}`);
  const caseId = opened.data.id as string;

  const paths = (readdirSync(given, { recursive: true }) as string[]).map((path) => path.replaceAll('\\', '/'))
    .filter((path) => statSync(join(given, path)).isFile())
    // Two of five days, the ones the messages speak of, unless all are wanted: each picture is looked through for text.
    .filter((path) => allPictures || !path.startsWith('pictures-carry-tablet/') || /2012071[12]/.test(path)).sort();
  const idOf = new Map<string, string>();
  const uploads: Record<string, unknown> = keep('uploads', {});
  for (const path of paths) {
    const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
    const form = new FormData();
    if (CALLS.includes(path)) form.append('sourceType', 'CDR');
    else if (type.startsWith('image/')) form.append('sourceType', 'PHOTO');
    else form.append('firAnswer', 'NOT_FIR');
    form.append('collection', JSON.stringify({ source: SOURCES.find(([name]) => name.test(path))![1] }));
    form.append('file', new Blob([new Uint8Array(readFileSync(join(given, path)))], { type }), path.split('/').at(-1)!);
    const response = await inspector.send(`/api/evidence/cases/${caseId}`, { method: 'POST', body: form });
    const { message, data } = (await response.json()) as { message?: string; data?: any };
    uploads[path] = { status: response.status, message, result: data?.results?.[0] };
    if (data?.results?.[0]?.evidenceFileId) idOf.set(path, data.results[0].evidenceFileId);
  }
  console.log(`${paths.length} files handed over, ${idOf.size} taken.`);

  const started = Date.now();
  const db = new Client({ connectionString: database });
  await db.connect();
  // Tables wait for the officer who imports them. Asked in the database: the list of files gives the newest only.
  await until('the files were not read', 3600, async () => {
    const { rows } = await db.query(`SELECT count(*)::int AS open FROM evidence_file WHERE "processingStatus" NOT IN ('COMPLETED', 'NEEDS_REVIEW', 'FAILED') AND "sourceType" IS DISTINCT FROM 'CDR'`);
    await Bun.sleep(2000);
    return rows[0].open === 0;
  }).catch((error) => keep('notRead', String(error)));
  await db.end();
  console.log(`Read after ${Math.round((Date.now() - started) / 1000)} s.`);

  for (const name of CALLS) {
    const id = idOf.get(name);
    if (!id) continue;
    const { data: seen } = await ask(`preview ${name}`, `/api/evidence/${id}/import/preview`, { sourceType: 'CDR', country: 'US' });
    // The officer is asked to confirm the columns and agrees with what is suggested. He knows that the phones are American,
    // and that the days are written the American way where the table shows it.
    await ask(`import ${name}`, `/api/evidence/${id}/import/commit`, { sourceType: 'CDR', mapping: seen?.profileMatch.suggestedMapping, country: 'US', dateOrder: seen?.dates.order });
  }

  // The graph and the files that may belong together are worked out in the background.
  await Bun.sleep(30_000);

  await ask('files', `/api/evidence/cases/${caseId}`);
  const cdr = `/api/cases/${caseId}/cdr`;
  await ask('numbers', `${cdr}/numbers`);
  await ask('common', `${cdr}/common-numbers`, { targets: [ASKED.carry, ASKED.tracy] });
  await ask('conference', `${cdr}/conference-calls`, {});
  for (const [who, target] of Object.entries(ASKED)) {
    await ask(`contacts ${who}`, `${cdr}/top-contacts`, { target });
    await ask(`hours ${who}`, `${cdr}/activity-heatmap`, { target });
    await ask(`places ${who}`, `${cdr}/location-trail`, { target });
    await ask(`bursts ${who}`, `${cdr}/burst-detection`, { target, windowMinutes: 60, threshold: 3 });
  }
  for (const [a, b] of [['carry', 'tracy'], ['tracy', 'pat'], ['carry', 'pat'], ['tracy', 'terry']] as const) {
    await ask(`first-last ${a} ${b}`, `${cdr}/first-last`, { target: ASKED[a], counterparty: ASKED[b] });
    await ask(`then ${a} ${b}`, `${cdr}/follow-up-calls`, { a: ASKED[a], b: ASKED[b] });
  }

  await ask('chart', `/api/graph/${caseId}/chart`);
  // These three are worked out when somebody asks for the first time.
  for (const [name, what] of [['groups', 'communities'], ['central', 'centrality'], ['ties-to-check', 'link-predictions']] as const) {
    for (let tries = 0; tries < 30 && (await ask(name, `/api/graph/${caseId}/${what}`)).status === 202; tries++) await Bun.sleep(3000);
  }
  await ask('unusual', `/api/graph/${caseId}/anomalies`);
  await ask('timeline', `/api/cases/${caseId}/timeline`);
  await ask('overview', `/api/cases/${caseId}/overview`);
  await ask('map', '/api/map/incidents');
  await ask('people', '/api/people?pageSize=100');
  await ask('file-links', `/api/cases/${caseId}/source-links`);
  await ask('name-links', `/api/entity-resolution/cases/${caseId}/name-links`);

  await ask('export-preview', `/api/cases/${caseId}/export/preview`, {}, supervisor);
  const { data: made } = await ask('export', `/api/cases/${caseId}/export`, { reason: 'Trial with a published case.' }, supervisor);
  if (made?.id) {
    const zip = await supervisor.send(`/api/cases/${caseId}/export/${made.id}/download`);
    keep('export-download', zip.status);
    if (zip.ok) writeFileSync(join(folder, 'export.zip'), Buffer.from(await zip.arrayBuffer()));
  }
  // One file after the other comes last, and what no comparison needs at the very end: an officer has a limit of requests.
  for (const [path, id] of idOf) {
    await ask(`file ${path}`, `/api/evidence/${id}`);
    await ask(`times ${path}`, `/api/evidence/${id}/times`);
    if (/\.(mp4|mp3)$/.test(path)) await ask(`media ${path}`, `/api/evidence/${id}/media`);
  }
  for (const [path, id] of idOf) await ask(`checks ${path}`, `/api/cases/${caseId}/evidence/${id}/checks`);
  return answers;
}
