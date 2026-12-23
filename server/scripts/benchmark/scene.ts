/** The invented stations, officers, cases and people that the steps in server-cases.ts work with. */
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Client } from 'pg';
import { Officer, until, type Answer } from '../demo-review/api.js';
import type { ScannerMode } from '../demo-review/stand-ins.js';

export const PROTECTED = { name: 'Kalindi Vasava', alias: 'Kalu Vasava', phone: '+919876500017' };
export const CHILD = 'Bittu Rathod';
export const WITNESS = 'Harbans Gill';
/** Stands in the case of the other station, so that a leak can be seen. */
export const SECRET = 'Rukmini-Prakaran';

export interface Stored { id: string; answer: Answer }

export class Scene {
  constructor(
    readonly address: string, readonly db: Client, readonly folder: string, readonly setScanner: (mode: ScannerMode) => Promise<void>,
    readonly officers: Record<'inspector' | 'supervisor' | 'analyst' | 'admin' | 'auditor', Officer>,
    readonly cases: { main: string; second: string; review: string; other: string; people: string },
    readonly otherFile: string,
  ) {}

  input = (name: string) => readFileSync(join(this.folder, 'inputs', name));
  /** The same paper with other bytes: a comment after the end changes the hash and nothing else. */
  fresh = (name: string) => Buffer.concat([this.input(name), Buffer.from(`\n% ${randomUUID()}\n`)]);

  async one<T extends object>(query: string, ...values: unknown[]): Promise<T | undefined> {
    return (await this.db.query<T>(query, values)).rows[0];
  }
  file = (id: string) => this.one<{ sha256Hash: string; storageKey: string; originalFileName: string; processingStatus: string }>(
    'SELECT "sha256Hash", "storageKey", "originalFileName", "processingStatus" FROM evidence_file WHERE id = $1', id);
  async filesNamed(name: string): Promise<number> {
    return Number((await this.one<{ count: string }>('SELECT count(*) FROM evidence_file WHERE "originalFileName" = $1', name))!.count);
  }

  /** Takes the row away after use, so that one case does not decide another. */
  async assign(caseId: string, officer: 'inspector' | 'analyst', role: 'OWNER' | 'VIEWER'): Promise<() => Promise<unknown>> {
    const [{ id: userId }, { id: by }] = (await this.db.query(`SELECT id FROM "user" WHERE email = ANY($1) ORDER BY email = 'dev.supervisor@example.test'`, [[`dev.${officer}@example.test`, 'dev.supervisor@example.test']])).rows as [{ id: string }, { id: string }];
    await this.db.query('INSERT INTO case_assignment (id, "caseId", "userId", role, "grantedById") VALUES ($1, $2, $3, $4, $5) ON CONFLICT ("caseId", "userId") DO UPDATE SET role = $4, "revokedAt" = NULL', [randomUUID(), caseId, userId, role, by]);
    return () => this.db.query('UPDATE case_assignment SET "revokedAt" = now() WHERE "caseId" = $1 AND "userId" = $2', [caseId, userId]);
  }

  async upload(officer: Officer, caseId: string, name: string, bytes: Buffer, type = 'application/pdf', fields: Record<string, string> = {}): Promise<Stored> {
    const form = new FormData();
    for (const [field, value] of Object.entries(fields)) form.append(field, value);
    if (type === 'application/pdf' && !fields.sourceType) form.append('firAnswer', 'NOT_FIR');
    form.append('file', new Blob([new Uint8Array(bytes)], { type }), name);
    const response = await officer.send(`/api/evidence/cases/${caseId}`, { method: 'POST', body: form });
    const body = (await response.json()) as { message?: string; data?: any };
    return { id: body.data?.results?.[0]?.evidenceFileId ?? '', answer: { status: response.status, message: body.message ?? '', data: body.data } };
  }
  /** Until the job runner has finished with the files, well or badly. */
  async read(...ids: string[]): Promise<void> {
    await until('the files were not read', 240, async () => {
      for (const id of ids) if (!['COMPLETED', 'NEEDS_REVIEW', 'FAILED'].includes((await this.file(id))?.processingStatus ?? '')) return false;
      return true;
    });
  }
  async tile(officer: Officer, fileId: string, token: string, page = 1): Promise<Response> {
    return officer.send(`/api/evidence/${fileId}/tile/${page}?token=${token}`);
  }
}

export const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export async function makeScene(input: { address: string; database: string; folder: string; setScanner: (mode: ScannerMode) => Promise<void> }): Promise<Scene> {
  const { address, folder, setScanner } = input;
  const db = new Client({ connectionString: input.database });
  await db.connect();
  const signIn = (role: string) => Officer.signIn(address, role as 'INSPECTOR');
  const [inspector, supervisor, analyst, admin, auditor] = [await signIn('INSPECTOR'), await signIn('SUPERVISOR'), await signIn('ANALYST'), await signIn('ADMIN'), await signIn('AUDIT_LOGGER')];

  const { rows: [home] } = await db.query<{ id: string }>(`SELECT id FROM police_station WHERE code = 'SAMPLE-001'`);
  const day = new Date(Date.now() - 86_400_000).toISOString();
  const open = async (firNumber: string, narrative: string) => {
    const made = await inspector.post('/api/cases', { firNumber, firYear: 2026, policeStationId: home!.id, offenseType: 'Cheating', narrative, occurredAt: day, registeredAt: day });
    if (made.status !== 201) throw new Error(`New case: ${made.status} ${made.message}`);
    return made.data.id as string;
  };
  const cases = {
    main: await open('BENCH-1', 'Invented case for the benchmark.'), second: await open('BENCH-2', 'A second invented case.'), review: await open('BENCH-3', 'Invented case for decisions.'),
    people: await open('BENCH-4', 'Invented case with protected people.'), other: randomUUID(),
  };
  const station = randomUUID();
  await db.query(`INSERT INTO police_station (id, name, code, district, state) VALUES ($1, 'Second sample station (fictional)', 'SAMPLE-002', 'Sample district', 'Sample state')`, [station]);
  await db.query(`INSERT INTO "case" (id, "firNumber", "firYear", "policeStationId", "offenseType", narrative, "occurredAt", "registeredAt", "updatedAt") VALUES ($1, 'BENCH-9', 2026, $2, 'Cheating', $3, now(), now(), now())`, [cases.other, station, `Invented case ${SECRET}.`]);

  for (const [name, aliases, isMinor, role, sensitivity] of [
    [PROTECTED.name, [PROTECTED.alias], false, 'VICTIM', 'VICTIM_SEXUAL_OFFENCE'], [CHILD, [], true, 'WITNESS', 'NONE'], [WITNESS, [], false, 'WITNESS', 'NONE'],
  ] as const) {
    const id = randomUUID();
    await db.query('INSERT INTO person (id, "fullName", aliases, "isMinor", "updatedAt") VALUES ($1, $2, $3, $4, now())', [id, name, aliases, isMinor]);
    await db.query('INSERT INTO person_case (id, "personId", "caseId", role, sensitivity) VALUES ($1, $2, $3, $4, $5)', [randomUUID(), id, cases.people, role, sensitivity]);
  }

  const scene = new Scene(address, db, folder, setScanner, { inspector, supervisor, analyst, admin, auditor }, cases, '');
  // A file of the other station, stored while the inspector was allowed to.
  const withdraw = await scene.assign(cases.other, 'inspector', 'OWNER');
  const { id, answer } = await scene.upload(inspector, cases.other, `${SECRET}.pdf`, scene.fresh('intake-plain.pdf'));
  if (!id) throw new Error(`File of the other station: ${answer.status} ${answer.message}`);
  await withdraw();
  return Object.assign(scene, { otherFile: id });
}
