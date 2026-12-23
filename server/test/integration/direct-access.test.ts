/** Needs a Postgres with the migrations applied: set PGVECTOR_TEST_URL. The database keeps these records, so use a throwaway one. */
import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { Client } from 'pg';

const url = Bun.env.PGVECTOR_TEST_URL;

if (!url) {
  describe.skip('Records of direct changes in the database (set PGVECTOR_TEST_URL)', () => {
    it('runs against a real Postgres', () => {});
  });
} else {
  const as = (program: string) => { const address = new URL(url); address.searchParams.delete('application_name'); return new Client({ connectionString: address.toString(), application_name: program }); };
  const [application, somebody] = [as('crimenet-server'), as('psql')];
  const tag = `direct-${Date.now()}`;
  let before = 0n;
  let owner = '';
  /** What was recorded since the last time this was asked. */
  const recorded = async () => {
    const { rows } = await somebody.query('SELECT * FROM "direct_row_change" WHERE "seq" > $1 ORDER BY "seq"', [before.toString()]);
    before = rows.length > 0 ? BigInt(rows.at(-1).seq) : before;
    return rows;
  };
  const said = async (db: Client, statement: string) => db.query(statement).then(() => 'accepted', (error: Error) => error.message);
  const change = (column: string, value: string) => `UPDATE "evidence_file" SET "${column}" = '${value}' WHERE "id" = '${tag}'`;

  beforeAll(async () => {
    await application.connect();
    await somebody.connect();
    owner = (await somebody.query('SELECT session_user::text AS name')).rows[0].name;
    const now = 'now()';
    await application.query(`INSERT INTO "police_station" ("id", "name", "code", "district", "state") VALUES ('${tag}', 'x', '${tag}', 'x', 'x')`);
    await application.query(`INSERT INTO "case" ("id", "firNumber", "firYear", "policeStationId", "offenseType", "narrative", "occurredAt", "registeredAt", "updatedAt")
      VALUES ('${tag}', '${tag}', 2026, '${tag}', 'x', 'x', ${now}, ${now}, ${now})`);
    before = BigInt((await somebody.query('SELECT coalesce(max("seq"), 0) AS seq FROM "direct_row_change"')).rows[0].seq);
    await application.query(`INSERT INTO "evidence_file" ("id", "caseId", "originalFileName", "declaredMimeType", "detectedMimeType", "sizeBytes", "sha256Hash", "sha512Hash", "storageKey")
      VALUES ('${tag}', '${tag}', 'Statement of Ramesh.pdf', 'text/plain', 'text/plain', 1, 'a', 'a', '${tag}')`);
  });
  afterAll(async () => { await application.end(); await somebody.end(); });

  describe('a direct change in the database', () => {
    it('is not recorded for the ordinary work of the application', async () => {
      await application.query(change('processingStatus', 'COMPLETED'));
      expect(await recorded()).toEqual([]);
    });

    it('is recorded with account, program and address, and without the content of the row', async () => {
      await somebody.query(change('sha512Hash', 'b'));
      const rows = await recorded();
      expect(rows).toMatchObject([{ kind: 'ROW', account: owner, actingAs: owner, program: 'psql', tableName: 'evidence_file', rowId: tag, caseId: tag, operation: 'UPDATE', columns: ['sha512Hash'], fixedColumn: true }]);
      expect(rows[0].address).toMatch(/^[0-9a-f.:]+$/);
      expect(rows[0].oldPrint).toMatch(/^[0-9a-f]{64}$/);
      expect(rows[0].newPrint).not.toBe(rows[0].oldPrint);
      expect(JSON.stringify(rows, (_, value) => (typeof value === 'bigint' ? value.toString() : value))).not.toContain('Ramesh');
    });

    it('is recorded for the application too, when it changes what never changes', async () => {
      await application.query(change('originalFileName', 'other.pdf'));
      expect(await recorded()).toMatchObject([{ program: 'crimenet-server', columns: ['originalFileName'], fixedColumn: true }]);
    });

    it('cannot hide behind the settings of a session', async () => {
      await somebody.query('SET session_replication_role = replica');
      await somebody.query(`SET application_name = 'crimenet-server'`);
      await somebody.query(change('sha512Hash', 'c'));
      await somebody.query('RESET session_replication_role');
      await somebody.query(`SET application_name = 'psql'`);
      expect(await recorded()).toMatchObject([{ operation: 'UPDATE', columns: ['sha512Hash'] }]);
    });

    it('is seen when a trigger is switched off first', async () => {
      await somebody.query('ALTER TABLE "evidence_file" DISABLE TRIGGER direct_change');
      expect((await somebody.query('SELECT missing_direct_watch() AS missing')).rows[0].missing).toEqual(['evidence_file.direct_change']);
      await somebody.query(change('sha512Hash', 'd'));
      await somebody.query('ALTER TABLE "evidence_file" ENABLE ALWAYS TRIGGER direct_change');
      expect(await recorded()).toMatchObject([
        { kind: 'SCHEMA', account: owner, program: 'psql', operation: 'ALTER TABLE', tableName: 'public.evidence_file', columns: ['evidence_file.direct_change'] }, { kind: 'SCHEMA', columns: [] },
      ]);
      expect((await somebody.query('SELECT missing_direct_watch() AS missing')).rows[0].missing).toEqual([]);
    });

    it('cannot be taken out of the records', async () => {
      for (const statement of ['DELETE FROM "direct_row_change"', `UPDATE "direct_row_change" SET "account" = 'x'`, 'TRUNCATE "direct_row_change"', 'TRUNCATE "direct_record"']) {
        expect(await said(somebody, statement)).toContain('keeps what was recorded');
      }
    });

    it('leaves no hole in the numbers when it was taken back: a hole means that a record was removed', async () => {
      await somebody.query('BEGIN');
      await somebody.query(change('sha512Hash', 'e'));
      await somebody.query('ROLLBACK');
      await somebody.query(change('sha512Hash', 'f'));
      expect(await recorded()).toHaveLength(1);
      expect((await somebody.query('SELECT count(*) = max("seq") - min("seq") + 1 AS whole FROM "direct_row_change"')).rows[0].whole).toBe(true);
    });
  });
}
