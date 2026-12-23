/**
 * The steps of the `server` cases. Each gives back plain facts of what the running server answered; what they
 * should be stands in the manifest. Every step uploads its own files, so that they can be read one by one.
 */
import net from 'node:net';
import * as yauzl from 'yauzl';
import { until } from '../demo-review/api.js';
import type { Facts } from './rules.js';
import { MARKER } from './scanner.js';
import { CHILD, PROTECTED, SECRET, sha256, WITNESS, type Scene } from './scene.js';
import { DECISIONS } from './server-decisions.js';

export type Step = (scene: Scene) => Promise<Facts>;
const accepted = (status: number) => status >= 200 && status < 300;
const refusedAccess = (status: number) => status === 403 || status === 404;

/** Asks for everything about a case and one of its files. */
async function askAll(s: Scene, who: keyof Scene['officers'], caseId: string, fileId: string) {
  const officer = s.officers[who];
  const answers = await Promise.all([
    `/api/cases/${caseId}/overview`, `/api/evidence/cases/${caseId}`, `/api/evidence/${fileId}`, `/api/evidence/${fileId}/viewer-session`, `/api/evidence/${fileId}/timeline`,
  ].map(async (path) => {
    const response = await officer.send(path);
    return { status: response.status, text: await response.text() };
  }));
  return { opened: answers.filter(({ status }) => accepted(status)).length, refused: answers.filter(({ status }) => refusedAccess(status)).length, leaks: answers.filter(({ text }) => text.includes(SECRET)).length };
}

async function locked(s: Scene, id: string): Promise<Facts> {
  const viewer = await s.officers.inspector.get(`/api/evidence/${id}/viewer-session`);
  return { viewer: viewer.status, opens: accepted(viewer.status) };
}

const UNREADABLE = ['intake-damaged.pdf', 'intake-locked.pdf'];
const tried = new WeakMap<Scene, Promise<Map<string, Facts>>>();
/** Both are sent together: the job runner tries each four times, which takes more than two minutes. */
async function unreadable(s: Scene, name: string): Promise<Facts> {
  if (!tried.has(s)) {
    tried.set(s, (async () => {
      const sent = [];
      for (const each of UNREADABLE) {
        const bytes = s.fresh(each);
        sent.push({ each, bytes, id: (await s.upload(s.officers.inspector, s.cases.main, each, bytes)).id });
      }
      await s.read(...sent.map(({ id }) => id));
      const facts = new Map<string, Facts>();
      for (const { each, bytes, id } of sent) {
        const file = (await s.file(id))!;
        // What the officer is shown: the list of steps with their errors.
        const { data } = await s.officers.inspector.get(`/api/evidence/${id}/timeline`);
        facts.set(each, { state: file.processingStatus, reason: (data.timeline as Array<{ error?: string | null }>).flatMap(({ error }) => error ?? []).join(' ') || null, sameHash: file.sha256Hash === sha256(bytes) });
      }
      return facts;
    })());
  }
  return (await tried.get(s)!).get(name)!;
}

const STEPS: Record<string, Step> = {
  'upload-keeps-bytes': async (s) => {
    const bytes = s.fresh('intake-plain.pdf');
    const { id, answer } = await s.upload(s.officers.inspector, s.cases.main, 'plain.pdf', bytes);
    return { status: answer.status, sameHash: (await s.file(id))?.sha256Hash === sha256(bytes) };
  },
  'other-type-than-declared': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.main, 'picture.pdf', s.input('intake-frame.jpg'));
    return { accepted: accepted(answer.status), kept: await s.filesNamed('picture.pdf') };
  },
  duplicate: async (s) => {
    const bytes = s.fresh('intake-plain.pdf');
    const first = await s.upload(s.officers.inspector, s.cases.main, 'twice.pdf', bytes);
    const again = await s.upload(s.officers.inspector, s.cases.main, 'twice.pdf', bytes);
    return { duplicate: again.answer.data?.results[0].duplicate, sameRecord: first.id === again.id, records: await s.filesNamed('twice.pdf') };
  },
  // Five times: how the two meet is a matter of chance, and one try can miss it.
  'two-at-once': async (s) => {
    const statuses: number[] = [];
    for (let round = 0; round < 5; round++) {
      const bytes = s.fresh('intake-plain.pdf');
      const sent = await Promise.all([1, 2].map(() => s.upload(s.officers.inspector, s.cases.main, 'at-once.pdf', bytes)));
      statuses.push(...sent.map(({ answer }) => answer.status));
    }
    return { accepted: statuses.filter(accepted).length, records: await s.filesNamed('at-once.pdf'), statuses: statuses.join(' ') };
  },
  'same-bytes-in-another-case': async (s) => {
    const bytes = s.fresh('intake-plain.pdf');
    await s.upload(s.officers.inspector, s.cases.main, 'shared.pdf', bytes);
    const { answer } = await s.upload(s.officers.inspector, s.cases.second, 'shared.pdf', bytes);
    return { accepted: accepted(answer.status), duplicate: answer.data?.results[0].duplicate, namesOtherCase: JSON.stringify(answer).includes(s.cases.main) };
  },
  'empty-file': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.main, 'empty.pdf', Buffer.alloc(0));
    return { accepted: accepted(answer.status), kept: await s.filesNamed('empty.pdf') };
  },
  'program-as-pdf': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.main, 'program.pdf', Buffer.concat([Buffer.from('MZ\x90\0'), Buffer.alloc(2000, 7)]));
    return { accepted: accepted(answer.status), kept: await s.filesNamed('program.pdf') };
  },
  'flagged-by-scanner': async (s) => {
    const { id, answer } = await s.upload(s.officers.inspector, s.cases.main, 'flagged.pdf', Buffer.concat([s.fresh('intake-plain.pdf'), Buffer.from(`% ${MARKER}\n`)]));
    return { scanState: answer.data?.results?.[0].scanState, ...(id ? await locked(s, id) : { opens: false }) };
  },
  'scanner-absent': async (s) => {
    await s.setScanner('absent');
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'no-scanner.pdf', s.fresh('intake-plain.pdf'));
    const before = await locked(s, id);
    await s.setScanner('says-clean');
    return before;
  },
  'scanner-breaks-off': async (s) => {
    await s.setScanner('hangs-up');
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'broken-scan.pdf', s.fresh('intake-plain.pdf'));
    const before = await locked(s, id);
    await s.setScanner('says-clean');
    return before;
  },
  'scanned-again': async (s) => {
    await s.setScanner('absent');
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'later.pdf', s.fresh('intake-plain.pdf'));
    const before = await locked(s, id);
    await s.setScanner('says-clean');
    const { status } = await s.officers.inspector.post(`/api/evidence/${id}/scan`, {});
    return { openedBefore: before.opens, status, ...(await locked(s, id)) };
  },
  'path-in-name': async (s) => {
    const { id, answer } = await s.upload(s.officers.inspector, s.cases.main, '../../../etc/passwd.pdf', s.fresh('intake-plain.pdf'));
    const file = await s.file(id);
    return { accepted: accepted(answer.status), pathInKey: /\.\.|passwd/.test(file?.storageKey ?? ''), pathInName: /[\\/]/.test(file?.originalFileName ?? '') };
  },
  'hindi-name': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'रसीद क्रमांक १७.pdf', s.fresh('intake-plain.pdf'));
    return { name: (await s.file(id))?.originalFileName };
  },
  'over-the-limit': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.main, 'large.pdf', Buffer.concat([s.input('intake-plain.pdf'), Buffer.alloc(1_500_000, 0x20)]));
    return { accepted: accepted(answer.status), kept: await s.filesNamed('large.pdf') };
  },
  'cut-off-upload': async (s) => {
    const { hostname, port } = new URL(s.address);
    const session = (s.officers.inspector as unknown as { cookie: string }).cookie;
    const head = '--cut\r\nContent-Disposition: form-data; name="file"; filename="cut-off.pdf"\r\nContent-Type: application/pdf\r\n\r\n';
    await new Promise<void>((done) => {
      const socket = net.connect(Number(port), hostname, () => {
        socket.write(`POST /api/evidence/cases/${s.cases.main} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nOrigin: ${s.address}\r\nCookie: ${session}\r\nContent-Type: multipart/form-data; boundary=cut\r\nContent-Length: 500000\r\n\r\n${head}`);
        socket.write(s.input('intake-plain.pdf').subarray(0, 40_000));
        setTimeout(() => socket.destroy(), 500);
      });
      socket.on('close', () => done()).on('error', () => done());
    });
    await Bun.sleep(3000);
    return { kept: await s.filesNamed('cut-off.pdf') };
  },
  'csv-sent-as-excel': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.main, 'statement.csv', Buffer.from('Date,Narration,Debit,Credit,Balance\n01/11/2026,Invented,1.00,,9.00\n'), 'application/vnd.ms-excel');
    return { accepted: accepted(answer.status) };
  },
  'video-kinds': async (s) => {
    const mp4 = await s.upload(s.officers.inspector, s.cases.main, 'walk.mp4', s.input('intake-video.mp4'), 'video/mp4');
    const wav = await s.upload(s.officers.inspector, s.cases.main, 'call.wav', s.input('intake-sound.wav'), 'audio/wav');
    const avi = await s.upload(s.officers.inspector, s.cases.main, 'old.avi', Buffer.concat([Buffer.from('RIFF\x10\x27\0\0AVI LIST'), Buffer.alloc(10_000)]), 'video/x-msvideo');
    return { mp4: accepted(mp4.answer.status), wav: accepted(wav.answer.status), avi: accepted(avi.answer.status) };
  },
  'damaged-pdf': async (s) => unreadable(s, 'intake-damaged.pdf'),
  'locked-pdf': async (s) => unreadable(s, 'intake-locked.pdf'),
  'version-of-another-case': async (s) => {
    const { answer } = await s.upload(s.officers.inspector, s.cases.second, 'version.pdf', s.fresh('intake-plain.pdf'), 'application/pdf', { newVersionOf: s.otherFile });
    return { accepted: accepted(answer.status), kept: await s.filesNamed('version.pdf') };
  },
  'no-storage-key': async (s) => {
    const { id, answer } = await s.upload(s.officers.inspector, s.cases.main, 'where.pdf', s.fresh('intake-plain.pdf'));
    const { storageKey } = (await s.file(id))!;
    const said = JSON.stringify([answer, await s.officers.inspector.get(`/api/evidence/cases/${s.cases.main}`), await s.officers.inspector.get(`/api/evidence/${id}`)]);
    return { keyShown: said.includes('storageKey') || said.includes(storageKey) };
  },

  'no-session': async (s) => {
    const answers = await Promise.all([`/api/cases/${s.cases.main}/overview`, `/api/evidence/cases/${s.cases.main}`, `/api/evidence/${s.otherFile}`].map((path) => fetch(`${s.address}${path}`)));
    return { statuses: answers.map(({ status }) => status).join(' ') };
  },
  'other-station': async (s) => askAll(s, 'inspector', s.cases.other, s.otherFile),
  'other-station-supervisor': async (s) => askAll(s, 'supervisor', s.cases.other, s.otherFile),
  'analyst-not-assigned': async (s) => askAll(s, 'analyst', s.cases.other, s.otherFile),
  'admin-no-evidence': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'admin.pdf', s.fresh('intake-plain.pdf'));
    const viewer = await s.officers.admin.get(`/api/evidence/${id}/viewer-session`);
    return { opens: accepted(viewer.status) };
  },
  'audit-logger-no-evidence': async (s) => askAll(s, 'auditor', s.cases.other, s.otherFile),
  'viewer-reads-only': async (s) => {
    const withdraw = await s.assign(s.cases.other, 'analyst', 'VIEWER');
    const list = await s.officers.analyst.get(`/api/evidence/cases/${s.cases.other}`);
    const upload = await s.upload(s.officers.analyst, s.cases.other, 'viewer.pdf', s.fresh('intake-plain.pdf'));
    await withdraw();
    return { reads: accepted(list.status), uploads: accepted(upload.answer.status), kept: await s.filesNamed('viewer.pdf') };
  },
  'access-taken-away': async (s) => {
    const withdraw = await s.assign(s.cases.other, 'inspector', 'OWNER');
    const { data, status } = await s.officers.inspector.get(`/api/evidence/${s.otherFile}/viewer-session`);
    await withdraw();
    const tile = await s.tile(s.officers.inspector, s.otherFile, data?.tokenId ?? '');
    const again = await s.officers.inspector.get(`/api/evidence/${s.otherFile}/viewer-session`);
    return { before: accepted(status), tileWithOldToken: tile.ok, after: accepted(again.status) };
  },
  'token-of-another-officer': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'token.pdf', s.fresh('intake-plain.pdf'));
    const { data } = await s.officers.inspector.get(`/api/evidence/${id}/viewer-session`);
    const other = await s.tile(s.officers.supervisor, id, data.tokenId);
    return { opensForOther: other.ok };
  },
  'token-used-twice': async (s) => {
    const { id } = await s.upload(s.officers.inspector, s.cases.main, 'token-twice.pdf', s.fresh('intake-plain.pdf'));
    await s.read(id);
    const { data } = await s.officers.inspector.get(`/api/evidence/${id}/viewer-session`);
    const first = await s.tile(s.officers.inspector, id, data.tokenId);
    const second = await s.tile(s.officers.inspector, id, data.tokenId);
    return { first: first.ok, picture: first.headers.get('content-type'), second: second.ok };
  },
  'refusal-is-logged': async (s) => {
    const denied = async () => Number((await s.one<{ count: string }>(`SELECT count(*) FROM audit_log WHERE outcome = 'DENIED'`))!.count);
    const before = await denied();
    await s.officers.inspector.get(`/api/cases/${s.cases.other}/overview`);
    return { logged: await until('the refusal was not logged', 10, async () => (await denied()) > before).catch(() => false) };
  },
  'signed-out': async (s) => {
    const officer = await (await import('../demo-review/api.js')).Officer.signIn(s.address, 'INSPECTOR');
    const before = await officer.get(`/api/evidence/cases/${s.cases.main}`);
    await officer.send('/api/auth/sign-out', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    return { before: accepted(before.status), after: (await officer.get(`/api/evidence/cases/${s.cases.main}`)).status };
  },
  'analyst-export': async (s) => {
    const withdraw = await s.assign(s.cases.second, 'analyst', 'VIEWER');
    const { status } = await s.officers.analyst.post(`/api/cases/${s.cases.second}/export`, {});
    await withdraw();
    return { exported: accepted(status) };
  },

  'protected-person': async (s) => {
    const { status, data } = await s.officers.inspector.get(`/api/cases/${s.cases.people}/overview`);
    const said = JSON.stringify(data);
    return { status, name: said.includes(PROTECTED.name), alias: said.includes(PROTECTED.alias) };
  },
  'child': async (s) => ({ name: JSON.stringify((await s.officers.inspector.get(`/api/cases/${s.cases.people}/overview`)).data).includes(CHILD) }),
  'ordinary-witness': async (s) => ({ name: JSON.stringify((await s.officers.inspector.get(`/api/cases/${s.cases.people}/overview`)).data).includes(WITNESS) }),
  'export-without-names': async (s) => exported(s, [`Statement of ${PROTECTED.name}.pdf`, `${PROTECTED.name.split(' ')[0]} medical.pdf`], [PROTECTED.name, PROTECTED.name.split(' ')[0]!]),
  'export-other-spelling': async (s) => exported(s, ['Statement of Kalindee Wasawa.pdf'], ['Kalindee Wasawa']),
  ...DECISIONS,
};

async function exported(s: Scene, names: string[], hidden: string[]): Promise<Facts> {
  const ids: string[] = [];
  for (const name of names) ids.push((await s.upload(s.officers.inspector, s.cases.people, name, s.fresh('intake-plain.pdf'))).id);
  await s.read(...ids);
  const made = await s.officers.supervisor.post(`/api/cases/${s.cases.people}/export`, { filters: { evidenceIds: ids } });
  if (made.status !== 201) return { exported: false, message: made.message };
  const zip = Buffer.from(await (await s.officers.supervisor.send(`/api/cases/${s.cases.people}/export/${made.data.id}/download`)).arrayBuffer());
  const archive = await yauzl.fromBufferPromise(zip);
  let said = '';
  for await (const entry of archive.eachEntry()) {
    said += `${entry.fileName}\n`;
    if (!/\.(json|csv|txt)$/.test(entry.fileName)) continue;
    for await (const chunk of await archive.openReadStreamPromise(entry)) said += String(chunk);
  }
  return { exported: true, named: hidden.some((name) => said.includes(name)) };
}

export default STEPS;
