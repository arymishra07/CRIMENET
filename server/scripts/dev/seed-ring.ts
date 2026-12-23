/**
 * Loads one larger fictional case: a fraud ring with a boss, three lieutenants, handlers, account
 * holders ("mules"), telecallers and victims. It goes in through the running application the way an
 * officer would put it in, so the link chart, money trail, phone records and map all have something
 * to show. Run it after `bun run dev:seed`, or alone.
 *
 *   bun run dev:seed:ring                     (stack on http://localhost:3000)
 *   CRIMENET_URL=http://host:port bun run dev:seed:ring
 *
 * Running it again adds nothing. Every name, number and account is made up.
 *
 * Who owns which phone or account is not something a file can say, so the last step writes those
 * claims, marked confirmed, straight into the local database (ring-people.ts).
 */
import { spawn } from 'node:child_process';
import { browserCheck } from '../browser-check.js';
import { ACC, FIR, PEOPLE, type Who, addPeopleAndOwners } from './ring-people.js';

const BASE = (process.argv[2] ?? Bun.env['CRIMENET_URL'] ?? 'http://localhost:3000').replace(/\/$/, '');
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

async function upload(caseId: string, name: string, type: string, sourceType: string | null, text: string): Promise<string> {
  const form = new FormData();
  if (sourceType) form.append('sourceType', sourceType);
  form.append('file', new File([text], name, { type }));
  const result = await call<{ results: { evidenceFileId: string }[] }>(`/api/evidence/cases/${caseId}`, { method: 'POST', body: form });
  return result.results[0]!.evidenceFileId;
}

async function importFile(fileId: string, sourceType: string, extra: Record<string, unknown> = {}) {
  const preview = await post<{ profileMatch: { suggestedMapping: Record<string, string> } }>(`/api/evidence/${fileId}/import/preview`, { sourceType });
  return post<{ inserted: number; errorRows: unknown[] }>(`/api/evidence/${fileId}/import/commit`, {
    sourceType,
    mapping: preview.profileMatch.suggestedMapping,
    ...extra,
  });
}

// A small seeded generator, so every run draws the same ring.
function generator(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const random = generator(501);
const between = (low: number, high: number) => low + Math.floor(random() * (high - low + 1));
const two = (n: number) => String(n).padStart(2, '0');

/** Who rings whom, and about how often, over the ten days. */
const CALLS: [Who, Who, number][] = [
  ['vikram', 'sanjay', 9], ['vikram', 'imran', 7], ['vikram', 'dinesh', 6],
  ['sanjay', 'harish', 8], ['sanjay', 'naveen', 5], ['imran', 'meera', 7], ['dinesh', 'harish', 4], ['dinesh', 'naveen', 3],
  ['harish', 'amit', 6], ['harish', 'komal', 6], ['naveen', 'suresh', 5], ['meera', 'farhan', 5], ['meera', 'suresh', 3],
  ['arjun', 'sanjay', 6], ['manoj', 'imran', 5], ['arjun', 'manoj', 5],
  ['arjun', 'ravi', 4], ['arjun', 'sunita', 3], ['manoj', 'anil', 4], ['manoj', 'ravi', 2],
  ['amit', 'komal', 2], ['farhan', 'suresh', 2],
];

function stamp(daysAgo: number, hour: number, minute: number): { date: string; time: string; at: Date } {
  const at = new Date(Date.now() - daysAgo * 86_400_000);
  at.setUTCHours(hour - 6, minute - 30, 0, 0); // hour and minute are India time
  const india = new Date(at.getTime() + 5.5 * 3_600_000);
  return {
    date: `${two(india.getUTCDate())}-${two(india.getUTCMonth() + 1)}-${india.getUTCFullYear()}`,
    time: `${two(india.getUTCHours())}:${two(india.getUTCMinutes())}:00`,
    at,
  };
}

function callsCsv(): string {
  const rows: string[] = [];
  for (const [a, b, count] of CALLS) {
    for (let i = 0; i < count; i++) {
      const [from, to] = random() < 0.5 ? [a, b] : [b, a];
      const when = stamp(between(1, 10), between(9, 22), between(0, 59));
      rows.push(`${PEOPLE[from].phone},${PEOPLE[to].phone},${when.date},${when.time},${between(20, 420)},VOICE,${2001 + between(0, 7)},55`);
    }
  }
  return `A Party,B Party,Call Date,Call Time,Duration,Call Type,First Cell ID,LAC\n${rows.join('\n')}\n`;
}

interface Move { from: string; to: string; amount: number; day: number; hour: number }
/** Victim to account holder to collector to boss to an exchange, each transfer once. */
function transfers(): Move[] {
  const moves: Move[] = [];
  const victimTo: [string, string][] = [['ravi', 'amit'], ['ravi', 'komal'], ['sunita', 'amit'], ['sunita', 'suresh'], ['anil', 'farhan'], ['anil', 'suresh']];
  const collector: Record<string, string> = { amit: 'harish', komal: 'harish', suresh: 'naveen', farhan: 'naveen' };
  const sent = new Map<string, number>();
  for (const [victim, holder] of victimTo) {
    for (let i = 0; i < 3; i++) {
      const day = between(2, 9);
      const amount = between(18, 64) * 1000;
      moves.push({ from: victim, to: holder, amount, day, hour: between(10, 15) });
      const passed = Math.round(amount * 0.96);
      moves.push({ from: holder, to: collector[holder]!, amount: passed, day: day - 1 < 1 ? 1 : day - 1, hour: between(16, 21) });
      sent.set(collector[holder]!, (sent.get(collector[holder]!) ?? 0) + passed);
    }
  }
  for (const [boss, total] of sent) moves.push({ from: boss, to: 'vikram', amount: Math.round(total * 0.95), day: 1, hour: 11 });
  const intoBoss = [...sent.values()].reduce((a, b) => a + Math.round(b * 0.95), 0);
  moves.push({ from: 'vikram', to: 'exchange', amount: Math.round(intoBoss * 0.97), day: 1, hour: 18 });
  return moves;
}

/**
 * One holder's statement: what came in is a deposit, what went out a withdrawal. A transfer is
 * written in one statement only, or it would be counted twice: account holders record both what
 * they received and what they passed on, collectors and the boss record only what they sent on.
 */
const RECORDS_ONLY_SENDS = new Set(['harish', 'naveen', 'vikram']);
function statementCsv(holder: string, moves: Move[]): string {
  const sendsOnly = RECORDS_ONLY_SENDS.has(holder);
  const mine = moves
    .filter((m) => m.from === holder || (!sendsOnly && m.to === holder))
    .sort((a, b) => b.day - a.day || a.hour - b.hour);
  let balance = 20_000 + (sendsOnly ? mine.reduce((sum, m) => sum + m.amount, 0) : 0);
  const rows = mine.map((m) => {
    const out = m.from === holder;
    balance += out ? -m.amount : m.amount;
    const other = ACC[out ? m.to : m.from]!;
    const when = stamp(m.day, m.hour, between(0, 59));
    return [
      when.date,
      `${out ? 'IMPS to' : 'UPI from'} ${other.holder}`,
      out ? String(m.amount) : '',
      out ? '' : String(m.amount),
      String(Math.max(balance, 0)),
      other.number,
      other.ifsc,
      other.holder,
    ].join(',');
  });
  return `Date,Narration,Withdrawal Amt,Deposit Amt,Closing Balance,Counterparty Account,Counterparty IFSC,Counterparty Name\n${rows.join('\n')}\n`;
}

const TOWERS = [
  'cellId,lac,lat,lng,address',
  '2001,55,28.6315,77.2167,Connaught Place',
  '2002,55,28.5355,77.3910,Noida Sector 18',
  '2003,55,28.4595,77.0266,Gurugram Cyber Hub',
  '2004,55,28.7041,77.1025,Rohini',
  '2005,55,28.5672,77.2100,Lajpat Nagar',
  '2006,55,28.6139,77.2090,India Gate',
  '2007,55,28.6692,77.4538,Ghaziabad',
  '2008,55,28.4089,77.3178,Faridabad',
].join('\n') + '\n';

const FIR_TEXT = `FIRST INFORMATION REPORT (FICTIONAL SAMPLE)
FIR number: ${FIR}
Offence: Organised online fraud using mule accounts

Complainants Ravi Verma, Sunita Sharma and Anil Kumar reported that telecallers posing as bank officers took money from them by phone.
The complainants named the callers as Arjun Mehta and Manoj Tiwari.
The money was sent to accounts held by Amit Choudhary, Komal Arora, Suresh Bhatia and Farhan Ali.
`;

const STATEMENTS: [string, string][] = [
  ['complaints.txt', `Statements of the complainants, recorded in December 2026.
Arjun Mehta called Ravi Verma. Arjun Mehta called Sunita Sharma. Manoj Tiwari called Anil Kumar. Manoj Tiwari called Ravi Verma.
Each caller asked for an OTP and said the account would be closed. Ravi Verma, Sunita Sharma and Anil Kumar then sent money by UPI.
`],
  ['phone-analysis.txt', `Analysis of the seized phones.
Vikram Rathore called Sanjay Rawat. Vikram Rathore called Imran Qureshi. Vikram Rathore called Dinesh Chauhan.
Sanjay Rawat called Harish Yadav. Sanjay Rawat called Naveen Bansal. Imran Qureshi called Meera Pillai. Dinesh Chauhan called Harish Yadav.
Harish Yadav called Amit Choudhary. Harish Yadav called Komal Arora. Naveen Bansal called Suresh Bhatia. Meera Pillai called Farhan Ali.
Arjun Mehta called Sanjay Rawat. Manoj Tiwari called Imran Qureshi.
`],
  ['bank-analysis.txt', `Analysis of the bank statements.
Amit Choudhary transferred Rs 95000 to Harish Yadav. Komal Arora transferred Rs 82000 to Harish Yadav.
Suresh Bhatia transferred Rs 110000 to Naveen Bansal. Farhan Ali transferred Rs 76000 to Naveen Bansal.
Harish Yadav transferred Rs 170000 to Vikram Rathore. Naveen Bansal transferred Rs 180000 to Vikram Rathore.
`],
  ['surveillance.txt', `Surveillance note, 12 December 2026.
Sanjay Rawat was seen at Connaught Place Metro with Vikram Rathore. Imran Qureshi was seen at Noida Sector 18 with Vikram Rathore.
Dinesh Chauhan was seen at Gurugram Cyber Hub with Harish Yadav.
`],
];

/** The last step needs the database, so it runs in a container of the stack; started there, it is done right here. */
async function peopleAndOwners(): Promise<void> {
  if (Bun.env['CRIMENET_ORIGIN']) return void (await addPeopleAndOwners());
  const code = await new Promise<number | null>((resolve) => {
    const child = spawn('docker', ['compose', 'run', '--rm', '--no-deps', '-T', 'setup', 'bun', 'scripts/dev/ring-people.ts'], {
      cwd: new URL('../../../', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'), stdio: 'inherit',
    });
    child.on('error', () => resolve(null));
    child.on('close', resolve);
  });
  if (code !== 0) console.log('The people and the owners of phones and accounts could not be added.');
}

async function settle(caseId: string): Promise<void> {
  const deadline = Date.now() + 5 * 60_000;
  while (Date.now() < deadline) {
    const files = (await call<{ items: { processingStatus: string }[] }>(`/api/evidence/cases/${caseId}`)).items;
    if (files.every((f) => ['COMPLETED', 'NEEDS_REVIEW', 'FAILED'].includes(f.processingStatus))) return;
    await new Promise((r) => setTimeout(r, 4000));
  }
  console.log('Some files were still being read after five minutes.');
}

async function main(): Promise<void> {
  await call('/api/auth/dev/sign-in', { method: 'POST', body: JSON.stringify({ role: 'INSPECTOR' }), headers: await browserCheck(BASE, 'sample-sign-in', {}, ORIGIN) });
  const session = await call<{ user: { policeStationId: string } }>('/api/auth/get-session');
  const list = await call<{ firNumber: string }[] | { data: { firNumber: string }[] }>('/api/cases?pageSize=100');
  if ((Array.isArray(list) ? list : list.data).some((row) => row.firNumber === FIR)) {
    console.log(`${FIR}: already there, left as it is`);
    return;
  }

  const occurred = new Date(Date.now() - 10 * 86_400_000);
  const record = await post<{ id: string }>('/api/cases', {
    firNumber: FIR,
    firYear: new Date().getFullYear(),
    policeStationId: session.user.policeStationId,
    offenseType: 'Organised online fraud',
    narrative: 'Fictional sample. Telecallers posing as bank officers took OTPs and money from three complainants. The money moved through four account holders and two collectors to a company account run by the ring leader.',
    latitude: 28.6315,
    longitude: 77.2167,
    occurredAt: occurred.toISOString(),
    registeredAt: new Date(occurred.getTime() + 3 * 3_600_000).toISOString(),
  });
  console.log(`${FIR}: registered`);

  await upload(record.id, `${FIR}-fir.txt`, 'text/plain', 'FIR', FIR_TEXT);
  for (const [name, text] of STATEMENTS) await upload(record.id, name, 'text/plain', null, text);

  const calls = await importFile(await upload(record.id, `${FIR}-calls.csv`, 'text/csv', 'CDR', callsCsv()), 'CDR');
  console.log(`  call records: ${calls.inserted} in, ${calls.errorRows.length} refused`);

  const moves = transfers();
  for (const holder of ['amit', 'komal', 'suresh', 'farhan', 'harish', 'naveen', 'vikram']) {
    const a = ACC[holder]!;
    const file = await upload(record.id, `${FIR}-${holder}-statement.csv`, 'text/csv', 'BANK_STATEMENT', statementCsv(holder, moves));
    const done = await importFile(file, 'BANK_STATEMENT', { holderAccount: { accountNumber: a.number, ifsc: a.ifsc, bankName: a.bank, holderName: a.holder } });
    console.log(`  ${a.holder}: ${done.inserted} transfers, ${done.errorRows.length} refused`);
  }
  const towers = await post<{ upserted: number }>(`/api/cases/${record.id}/cdr/towers/import`, { csv: TOWERS });
  console.log(`  cell towers: ${towers.upserted}`);

  console.log('  waiting for the files to be read...');
  await settle(record.id);
  await peopleAndOwners();
  console.log(`Done: ${FIR} added at ${ORIGIN}.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
