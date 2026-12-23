/** The second reader over HTTP: who may ask, who may record the approval, and what stays when the provider is away. */
import { afterAll, beforeEach, describe, expect, it } from 'bun:test';
import { fakeSession, serve } from '../helpers/http.js';
import { A_FILE, OFFICER, pageOf, secondReaderWorld, standInNetwork } from '../helpers/second-reader.js';

const world = secondReaderWorld();
const realFetch = globalThis.fetch;
const net = standInNetwork();
const network = globalThis.fetch;
globalThis.fetch = ((url: string, init: RequestInit) => (String(url).startsWith('http://127.0.0.1:') ? realFetch(url, init) : network(url, init))) as unknown as typeof fetch;
const { secondReaderFileRouter, secondReaderRouter } = await import('../../src/routes/second-reader.routes.js');
const { secondReaderViewSchema, statusSchema } = await import('../../src/second-reader/second-reader.schemas.js');
const server = serve([['/api/evidence', secondReaderFileRouter], ['/api/second-reader', secondReaderRouter]]);
afterAll(() => server.close());

const FILE = `/api/evidence/${A_FILE.id}/second-reader`;
async function call(path: string, body?: unknown) {
  const answer = await fetch(server.url + path, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: answer.status, body: (await answer.json()) as Record<string, any> };
}
const as = (role: string, more: object = {}) => (world.session = fakeSession({ ...OFFICER, role, ...more }));
const FORM = { approvedBy: 'Invented Commissioner', reference: 'TEST/2026/7', approvedOn: '2026-12-01', region: 'us' };
const nowhere = { line: null, quote: null, missing: 'not_there' };

beforeEach(() => {
  world.reset();
  world.store.evidencePage!.push(pageOf([['Net to pay', '₹ 500.00'], ['Raised on', '04/03/2026']]));
  net.sent.length = 0;
  net.answer = () => ({ value: { total: { line: 1, quote: '₹ 500.00', missing: null }, invoice_number: nowhere, revision: nowhere, invoice_date: nowhere, issuer: nowhere, instruction_in_document: false }, model: 'claude-opus-5-6' });
  as('INSPECTOR');
});

describe('a file', () => {
  it('shows what can be asked, is asked about on request, and answers in the published form', async () => {
    const before = await call(FILE);
    expect([before.status, net.sent.length]).toEqual([200, 0]);
    const { status, body } = await call(FILE, { part: 'bill-fields', page: 1 });
    expect(status).toBe(200);
    expect(secondReaderViewSchema.parse(body.data)).toEqual(body.data);
    expect(body.data.bill.fields[0].second[0]).toMatchObject({ value: '500.00', quote: '₹ 500.00' });
    expect(net.sent).toHaveLength(1);
  });

  it('is still shown with its own reading when the provider is down, and says that this was an error', async () => {
    net.answer = () => { throw new TypeError('fetch failed'); };
    const failed = await call(FILE, { part: 'bill-fields', page: 1 });
    expect(failed.status).toBe(503);
    expect(failed.body.message).toContain('it does not mean that nothing is there');
    const after = await call(FILE);
    expect(after.status).toBe(200);
    expect(after.body.data.bill.pages[0].asked).toMatchObject({ state: 'ERROR' });
  });

  it('is shown without questions about a bill when it is an FIR, or may be one: that is no error', async () => {
    for (const standing of [{ sourceType: 'FIR' }, { firStanding: 'FORM' }, { firStanding: 'NO_TEXT' }]) {
      world.store.evidenceFile![0] = { ...A_FILE, ...standing };
      const { status, body } = await call(FILE);
      expect([status, body.data?.bill]).toEqual([200, null]);
      expect((await call(FILE, { part: 'bill-fields', page: 1 })).status).toBe(400);
    }
    expect(net.sent).toEqual([]);
  });

  it('is not asked about by someone outside the case or without the right to change it', async () => {
    world.store.caseAssignment!.length = 0;
    as('CONSTABLE', { policeStationId: 'ps-9' });
    expect((await call(FILE)).status).toBe(403);
    expect((await call(FILE, { part: 'bill-fields', page: 1 })).status).toBe(403);
    world.session = null;
    expect((await call(FILE)).status).toBe(401);
    expect(net.sent).toEqual([]);
  });

  it('is not asked about with a body that names no place', async () => {
    for (const body of [{}, { part: 'bill-fields' }, { part: 'fir-fields', page: 1 }, { part: 'fir-fields', page: 1, field: 'accused' }, { part: 'bill-fields', page: 1, model: 'x' }]) expect((await call(FILE, body)).status).toBe(400);
    expect(net.sent).toEqual([]);
  });
});

describe('the approval', () => {
  it('is recorded and withdrawn by an administrator, and nothing is sent without one', async () => {
    as('ADMIN');
    world.store.secondReaderApproval!.length = 0;
    expect((await call('/api/second-reader')).body.data.approval).toBeNull();
    const { status, body } = await call('/api/second-reader/approval', FORM);
    expect(status).toBe(201);
    expect(statusSchema.parse(body.data)).toEqual(body.data);
    expect(body.data.approval).toMatchObject({ provider: 'Anthropic', region: 'us', approvedBy: 'Invented Commissioner', approvedOn: '2026-12-01', recordedBy: 'First Officer' });
    expect((await call('/api/second-reader/approval/withdraw', {})).body.data.approval).toBeNull();
    expect((await call('/api/second-reader/approval/withdraw', {})).status).toBe(409);
    as('INSPECTOR');
    expect((await call(FILE, { part: 'bill-fields', page: 1 })).status).toBe(403);
    expect(net.sent).toEqual([]);
  });

  it('is not given by the one who records it, whatever stands beside the name', async () => {
    as('ADMIN');
    for (const approvedBy of ['First Officer', 'OFFICER, First (DIG)', 'first.officer@example.test']) {
      const { status, body } = await call('/api/second-reader/approval', { ...FORM, approvedBy });
      expect([approvedBy, status, body.message]).toEqual([approvedBy, 403, expect.stringContaining('cannot approve this yourself')]);
    }
    expect(world.store.secondReaderApproval).toMatchObject([{ id: 'approval-1', withdrawnAt: null }]);
    expect((await call('/api/second-reader/approval', { ...FORM, approvedBy: 'Second Officer, DIG' })).status).toBe(201);
  });

  it('is not recorded by an account that is no administrator any more', async () => {
    as('ADMIN');
    world.store.user![0]!.role = 'INSPECTOR';
    expect((await call('/api/second-reader/approval', FORM)).status).toBe(403);
    expect(world.store.secondReaderApproval).toMatchObject([{ id: 'approval-1', withdrawnAt: null }]);
  });

  it('that is newer takes the place of the one before, which stays on record', async () => {
    as('ADMIN');
    await call('/api/second-reader/approval', { ...FORM, region: 'global' });
    expect(world.store.secondReaderApproval!.map(({ region, withdrawnAt }) => [region, withdrawnAt === null])).toEqual([['us', false], ['global', true]]);
  });

  it('is not recorded from the future, without a name, or for an unknown region', async () => {
    as('ADMIN');
    for (const change of [{ approvedOn: '2999-01-01' }, { approvedBy: ' ' }, { region: 'in' }, { reference: undefined }]) expect((await call('/api/second-reader/approval', { ...FORM, ...change })).status).toBe(400);
    expect(world.store.secondReaderApproval).toHaveLength(1);
  });

  it('is no business of an officer, and writing needs a fresh code', async () => {
    for (const path of ['/api/second-reader', '/api/second-reader/approval']) expect((await call(path, path.endsWith('approval') ? FORM : undefined)).status).toBe(403);
    const session = as('ADMIN');
    session.session.twoFactorVerifiedAt = new Date(Date.now() - 24 * 3_600_000);
    expect((await call('/api/second-reader/approval', FORM)).status).toBe(403);
    expect(world.store.secondReaderApproval).toHaveLength(1);
  });
});

it('the settings page shows spending and whether there is a key, never the key', async () => {
  await call(FILE, { part: 'bill-fields', page: 1 });
  as('ADMIN');
  const { body } = await call('/api/second-reader');
  expect(body.data).toMatchObject({ keySet: true, model: 'claude-opus-5-6', month: { spent: '0.0066', limit: '5.0000', calls: 1, errors: 0 } });
  expect(JSON.stringify(body)).not.toContain('stand-in-key');
  world.env.CLAUDE_MONTHLY_LIMIT_USD = 'none';
  expect((await call('/api/second-reader')).body.data.month.limit).toBeNull();
});
