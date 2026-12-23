/** The rehearsal of an erasure, on tables and simulated stores in memory: who may go on, when, and what is written down. */
import { afterAll, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { erasureMemory } from './helpers/erasure-memory.js';
import { fakeSession, serve } from './helpers/http.js';

const memory = erasureMemory();
const audits: Array<Record<string, any>> = [];
const record = async (event: Record<string, unknown>) => void audits.push(event);
let session: ReturnType<typeof fakeSession>;

mock.module('../src/lib/auth.js', () => ({ auth: { api: { getSession: async () => session } } }));
mock.module('../src/lib/db.js', () => ({ default: memory.db }));
mock.module('../src/audit/audit.service.js', () => ({ audit: { record, recordRead: record }, logAuditAction: record }));

const real = await import('../src/ops/erasure/inventory.js');
const { PLACES } = await import('../src/ops/erasure/places.js');
type Inventory = Awaited<ReturnType<typeof real.takeInventory>>;
let counted: Inventory;
mock.module('../src/ops/erasure/inventory.js', () => ({ ...real, takeInventory: async () => structuredClone(counted) }));

const { simulatedStores } = await import('../src/ops/erasure/simulated-stores.js');
const { finishRehearsal, makeInventory, rehearse } = await import('../src/ops/erasure/rehearsal.js');
const { erasureRouter } = await import('../src/routes/erasure.routes.js');
const server = serve([['/api/erasure', erasureRouter]]);
afterAll(() => server.close());

const REASON = 'Order 12/2026 about Asha Verma';
const people = {
  asker: fakeSession({ id: 'adm-1', role: 'ADMIN' }),
  admin: fakeSession({ id: 'adm-2', role: 'ADMIN' }),
  supervisor: fakeSession({ id: 'sup-1', role: 'SUPERVISOR', policeStationId: 'ps-1' }),
  elsewhere: fakeSession({ id: 'sup-9', role: 'SUPERVISOR', policeStationId: 'ps-9' }),
  inspector: fakeSession({ id: 'insp-1', role: 'INSPECTOR', policeStationId: 'ps-1' }),
  auditor: fakeSession({ id: 'aud-1', role: 'AUDIT_LOGGER' }),
};
type Who = keyof typeof people;

async function send(who: Who, method: string, path: string, body?: object) {
  session = people[who];
  const res = await fetch(`${server.url}/api/erasure${path}`, {
    method, headers: { 'content-type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const { data, message } = (await res.json()) as { data: any; message: string };
  return { status: res.status, data, message };
}
const post = (who: Who, step: string, body: object = {}) => send(who, 'POST', `/er-1/${step}`, body);
const view = async () => (await send('admin', 'GET', '/er-1')).data;
const request = () => memory.store.erasureRequest!.find(({ id }) => id === 'er-1')!;
const steps = () => memory.store.erasureStep!.filter(({ run }) => run === request().run);
const stepOf = (place: string) => steps().find((step) => step.place === place)!;
const steppedTo = () => audits.flatMap(({ metadata }) => metadata?.step ?? []);
const hold = (legalHold: boolean) => void (memory.store.case![0]!.legalHold = legalHold);
const byHand = PLACES.filter(({ plan }) => plan === 'BY_HAND').map(({ id }) => id);

const approved = { supervisorId: 'sup-1', supervisorAt: new Date(), adminId: 'adm-2', adminAt: new Date(), status: 'APPROVED_FULL' };
const start = (extra: object = {}) => {
  memory.store.erasureRequest = [{
    id: 'er-1', caseId: 'case-1', requesterId: 'adm-1', reason: REASON, supervisorId: null, supervisorAt: null, adminId: null, adminAt: null, status: 'PENDING',
    policyVersion: null, closedById: null, closedAt: null, closeReason: null, inventory: null, inventoryHash: null, inventoryAt: null, run: 0, fence: 0,
    leaseUntil: null, finishedById: null, finishedAt: null, createdAt: new Date(), ...extra,
  }];
};
/** Approved and counted. */
async function ready() {
  start(approved);
  await makeInventory('er-1', 'adm-2', 0);
}
const run = (options: Partial<Parameters<typeof rehearse>[2]> = {}) => rehearse('er-1', 'adm-2', { expectedFence: request().fence, ...options });
const refusal = async (work: Promise<unknown>) => work.then(() => 'done', (error: { statusCode?: number }) => error.statusCode);

beforeEach(() => {
  memory.store.case = [{ id: 'case-1', policeStationId: 'ps-1', classification: 'ROUTINE', status: 'OPEN', legalHold: false }];
  memory.store.user = Object.values(people).map(({ user }) => ({ id: user.id, role: user.role, name: `Officer ${user.id}` }));
  memory.store.erasureStep = [];
  audits.length = 0;
  counted = {
    policyVersion: real.POLICY_VERSION,
    backupDays: 180,
    places: PLACES.map(({ id, plan }) => ({ place: id, goes: plan === 'REMOVE' || plan === 'CLEAR' ? 2 : 0, shared: id === 'Person' ? 3 : 0, stays: plan === 'BY_HAND' ? null : 1 })),
  };
  start();
});

describe('approvals', () => {
  it('come from two people, and neither is the one who asked', async () => {
    expect((await post('asker', 'approve')).status).toBe(403);
    expect(request()).toMatchObject({ status: 'PENDING', adminId: null });
    expect((await post('supervisor', 'approve')).status).toBe(200);
    expect((await post('supervisor', 'approve')).status).toBe(409);
    expect(request()).toMatchObject({ status: 'APPROVED_PARTIAL', supervisorId: 'sup-1', adminId: null });
    expect((await post('admin', 'approve')).status).toBe(200);
    expect(request()).toMatchObject({ status: 'APPROVED_FULL', adminId: 'adm-2' });
    expect(request().supervisorAt).toBeInstanceOf(Date);
  });

  it('cannot both come from one person whose role has changed', async () => {
    start({ supervisorId: 'adm-2', status: 'APPROVED_PARTIAL' });
    expect((await post('admin', 'approve')).status).toBe(403);
    expect(request().adminId).toBeNull();
  });

  it('count once when two supervisors approve at the same moment', async () => {
    const { approveErasure } = await import('../src/ops/erasure.service.js');
    const second = { ...people.supervisor.user, id: 'sup-2' };
    memory.store.user!.push({ id: 'sup-2', role: 'SUPERVISOR', name: 'Officer sup-2' });
    const answers = await Promise.all([people.supervisor.user, second].map((user) => refusal(approveErasure('er-1', user as never))));
    expect(answers.filter((answer) => answer === 409)).toHaveLength(1);
    expect(request()).toMatchObject({ status: 'APPROVED_PARTIAL', adminId: null });
  });

  it('are not taken while the case is on hold, and can be given after it', async () => {
    hold(true);
    expect((await post('supervisor', 'approve')).status).toBe(409);
    expect(request()).toMatchObject({ status: 'ON_HOLD', supervisorId: null });
    hold(false);
    expect((await post('supervisor', 'approve')).status).toBe(200);
    expect(request()).toMatchObject({ status: 'APPROVED_PARTIAL', supervisorId: 'sup-1' });
  });

  it('from before this rule do not let a self-approved request go on', async () => {
    start({ ...approved, requesterId: 'adm-2' });
    expect((await post('asker', 'inventory', { expectedFence: 0 })).status).toBe(409);
    expect(request().status).toBe('APPROVED_FULL');
  });
});

describe('who may read and act', () => {
  it('is an administrator, or a supervisor who answers for the case', async () => {
    for (const path of ['/er-1', '/er-1/receipt']) {
      expect((await send('admin', 'GET', path)).status).toBe(200);
      expect((await send('supervisor', 'GET', path)).status).toBe(200);
      for (const who of ['elsewhere', 'inspector', 'auditor'] as const) expect((await send(who, 'GET', path)).status).toBe(403);
    }
    expect((await send('admin', 'GET', '/')).data).toHaveLength(1);
    expect((await send('supervisor', 'GET', '/')).data).toHaveLength(1);
    expect((await send('elsewhere', 'GET', '/')).data).toEqual([]);
    expect((await send('inspector', 'GET', '/')).status).toBe(403);
  });

  it('leaves the rehearsal to administrators', async () => {
    start(approved);
    for (const step of ['inventory', 'rehearse', 'finish', 'withdraw', 'execute']) {
      for (const who of ['supervisor', 'elsewhere', 'inspector', 'auditor'] as const) {
        expect((await post(who, step, { expectedFence: 0, checkedByHand: [], reason: 'x' })).status).toBe(403);
      }
    }
    expect((await post('elsewhere', 'approve')).status).toBe(403);
    expect((await post('elsewhere', 'refuse', { reason: 'x' })).status).toBe(403);
    expect(request()).toMatchObject({ status: 'APPROVED_FULL', fence: 0 });
  });

  it('asks for a fresh second-factor code before every step', async () => {
    const fresh = people.admin.session.twoFactorVerifiedAt;
    people.admin.session.twoFactorVerifiedAt = new Date(Date.now() - 86_400_000);
    try {
      for (const step of ['approve', 'refuse', 'withdraw', 'inventory', 'rehearse', 'finish', 'execute']) {
        expect((await post('admin', step, { expectedFence: 0, checkedByHand: [], reason: 'x' })).status).toBe(403);
      }
    } finally {
      people.admin.session.twoFactorVerifiedAt = fresh;
    }
    expect(request()).toMatchObject({ status: 'PENDING', fence: 0 });
  });

  it('says what the signed-in person can do next', async () => {
    expect((await send('admin', 'GET', '/er-1')).data.may).toEqual(['APPROVE', 'REFUSE']);
    expect((await send('asker', 'GET', '/er-1')).data.may).toEqual(['WITHDRAW']);
    start(approved);
    expect((await send('admin', 'GET', '/er-1')).data.may).toEqual(['REFUSE', 'INVENTORY']);
    expect((await send('supervisor', 'GET', '/er-1')).data.may).toEqual(['REFUSE']);
    hold(true);
    expect((await send('admin', 'GET', '/er-1')).data.may).toEqual(['REFUSE']);
  });
});

describe('before anything is called', () => {
  it('both approvals, the inventory, the whole plan, a lease and an audit entry are there', async () => {
    await ready();
    const seen: Array<Record<string, unknown>> = [];
    await run({
      connect: (amounts, outage) => {
        const stores = simulatedStores(amounts, outage);
        return { ...stores, remove: async (place) => {
          const { status, leaseUntil, supervisorId, adminId } = request();
          seen.push({
            place, status, approvals: [supervisorId, adminId], leased: leaseUntil > new Date(), planned: steps().length,
            step: stepOf(place).state, audited: steppedTo().includes('rehearsal_started'), open: memory.state.inTransaction,
          });
          return stores.remove(place);
        } };
      },
    });
    const calls = PLACES.filter(({ plan }) => plan === 'REMOVE' || plan === 'CLEAR').map(({ id }) => id);
    expect(seen).toEqual(calls.map((place) => ({
      place, status: 'REHEARSING', approvals: ['sup-1', 'adm-2'], leased: true, planned: PLACES.length, step: 'CALLING', audited: true, open: false,
    })));
  });

  it('nothing is called without approvals, without an inventory, on hold, or for an old order', async () => {
    let calls = 0;
    const connect = () => { calls += 1; return simulatedStores([]); };
    const attempt = (expectedFence = request().fence) => refusal(rehearse('er-1', 'adm-2', { expectedFence, connect }));
    for (const extra of [{}, { supervisorId: 'sup-1', status: 'APPROVED_PARTIAL' }, approved, { ...approved, status: 'REJECTED' }, { ...approved, status: 'WITHDRAWN' },
      { ...approved, adminId: null, status: 'INVENTORIED', inventory: counted }, { ...approved, status: 'COMPLETED' }, { ...approved, status: 'ON_HOLD' }]) {
      start(extra);
      expect(await attempt()).toBe(409);
    }
    await ready();
    expect(await attempt(0)).toBe(409);
    hold(true);
    expect(await attempt()).toBe(409);
    expect(request().status).toBe('ON_HOLD');
    expect(memory.store.erasureStep).toEqual([]);
    expect(calls).toBe(0);
  });

  it('nothing is called when the audit log cannot be written', async () => {
    await ready();
    let calls = 0;
    const push = audits.push;
    audits.push = () => { throw new Error('no audit log'); };
    try {
      expect(await run({ connect: () => { calls += 1; return simulatedStores([]); } }).then(() => 'done', (error: Error) => error.message)).toBe('no audit log');
    } finally {
      audits.push = push;
    }
    expect(calls).toBe(0);
  });

  it('a case that has changed since the inventory needs a new one', async () => {
    await ready();
    counted.places[0]!.goes += 1;
    expect(await refusal(run())).toBe(409);
    expect(request().status).toBe('INVENTORIED');
    counted.places[0]!.goes -= 1;
    // The audit log grows with this procedure itself.
    counted.places.find(({ place }) => place === 'AuditLog')!.stays! += 5;
    await run();
    expect(request().status).toBe('RECONCILED');
  });

  it('refuses stores that are not marked as simulated', async () => {
    await ready();
    let calls = 0;
    const stores = { remove: async () => { calls += 1; return 0; }, left: async () => 0 };
    expect(await refusal(run({ connect: () => stores as never }))).toBe(500);
    expect(calls).toBe(0);
  });
});

describe('a legal hold', () => {
  it('stops a rehearsal that is running at its next step', async () => {
    await ready();
    const called: string[] = [];
    const answer = await refusal(run({
      connect: (amounts) => {
        const stores = simulatedStores(amounts);
        return { ...stores, remove: async (place) => {
          called.push(place);
          if (called.length === 3) hold(true);
          return stores.remove(place);
        } };
      },
    }));
    expect(answer).toBe(409);
    expect(called).toHaveLength(3);
    expect(request()).toMatchObject({ status: 'ON_HOLD', leaseUntil: null });
    expect(steppedTo()).toContain('stopped_by_legal_hold');
    // What was answered before the hold is kept.
    expect(stepOf(called[2]!).state).toBe('VERIFIED');

    hold(false);
    expect(request().status).toBe('ON_HOLD');
    expect(await refusal(run())).toBe(409);
    await makeInventory('er-1', 'adm-2', request().fence);
    await run();
    expect(request()).toMatchObject({ status: 'RECONCILED', run: 2 });
  });

  it('set after the last place keeps the rehearsal from being finished', async () => {
    await ready();
    await run();
    hold(true);
    expect((await post('admin', 'finish', { expectedFence: request().fence, checkedByHand: byHand })).status).toBe(409);
    expect(request()).toMatchObject({ status: 'ON_HOLD', finishedAt: null });
  });
});

describe('a partial outage', () => {
  it('stops at the first place without an answer and goes on there', async () => {
    await ready();
    const first = await post('admin', 'rehearse', { expectedFence: request().fence, outage: ['GRAPH'] });
    expect(first.data.state).toBe('WAITING');
    expect(stepOf('graph-links')).toMatchObject({ state: 'FAILED', problem: 'NO_ANSWER', attempts: 1, found: null });
    expect(stepOf('OutboxEvent').state).toBe('VERIFIED');
    expect(stepOf('Case').state).toBe('PLANNED');
    expect((await post('admin', 'finish', { expectedFence: request().fence, checkedByHand: byHand })).status).toBe(409);

    const second = await post('admin', 'rehearse', { expectedFence: request().fence });
    expect(second.data).toMatchObject({ state: 'RECONCILED', run: 1 });
    expect(stepOf('graph-links')).toMatchObject({ state: 'VERIFIED', problem: null, attempts: 2 });
    expect(stepOf('OutboxEvent').attempts).toBe(1);
    expect(steppedTo()).toEqual(['inventory', 'rehearsal_started', 'rehearsal_waiting', 'rehearsal_continued', 'rehearsal_reconciled']);
  });

  it('is not taken for success when the second reading disagrees or is not possible', async () => {
    await ready();
    await run({ connect: (amounts) => ({ ...simulatedStores(amounts), left: async () => 1 }) });
    expect(request().status).toBe('WAITING');
    expect(stepOf('OutboxEvent')).toMatchObject({ state: 'FAILED', problem: 'STILL_THERE', reported: 2, found: 1 });

    await run({ connect: (amounts) => ({ ...simulatedStores(amounts), left: async () => { throw new Error('away: postgres://secret'); } }) });
    expect(request().status).toBe('WAITING');
    expect(stepOf('OutboxEvent')).toMatchObject({ state: 'NOT_VERIFIED', problem: 'NO_SECOND_READING', reported: 2, found: null });
    expect(JSON.stringify([memory.store, audits])).not.toContain('secret');
  });
});

describe('workers', () => {
  /** A store whose first call waits until it is let go. */
  function slow() {
    let letGo = () => {};
    const waits = new Promise<void>((resolve) => (letGo = resolve));
    let arrived = () => {};
    const called = new Promise<void>((resolve) => (arrived = resolve));
    const connect: Parameters<typeof rehearse>[2]['connect'] = (amounts) => {
      const stores = simulatedStores(amounts);
      return { ...stores, remove: async (place) => { arrived(); await waits; return stores.remove(place); } };
    };
    return { connect, called, letGo: () => letGo() };
  }

  it('two at once: one runs, the other is refused', async () => {
    await ready();
    const { fence } = request();
    const answers = await Promise.all([1, 2].map(() => refusal(rehearse('er-1', 'adm-2', { expectedFence: fence }))));
    expect(answers.sort()).toEqual([409, 'done']);
    expect(request()).toMatchObject({ status: 'RECONCILED', run: 1 });
    expect(steps().filter(({ attempts }) => attempts > 1)).toEqual([]);
  });

  it('one that lost its lease cannot write any more', async () => {
    await ready();
    const { connect, called, letGo } = slow();
    const old = refusal(run({ connect }));
    await called;
    expect(await refusal(run())).toBe(409); // still leased
    request().leaseUntil = new Date(Date.now() - 1);
    await run();
    const after = structuredClone([request(), steps()]);
    letGo();
    expect(await old).toBe(409);
    expect([request(), steps()]).toEqual(after as never);
  });

  it('a request that is withdrawn or refused meanwhile stays so', async () => {
    for (const [who, step, state] of [['asker', 'withdraw', 'WITHDRAWN'], ['supervisor', 'refuse', 'REJECTED']] as const) {
      await ready();
      memory.store.erasureStep = [];
      const { connect, called, letGo } = slow();
      const running = refusal(run({ connect }));
      await called;
      expect((await post(who, step, { reason: 'Order set aside' })).status).toBe(200);
      letGo();
      expect(await running).toBe(409);
      expect(request()).toMatchObject({ status: state, leaseUntil: null });
    }
  });

  it('an old order that comes again after the end changes nothing', async () => {
    await ready();
    const early = request().fence;
    await run();
    const last = request().fence;
    await finishRehearsal('er-1', 'adm-2', last, byHand);
    const end = structuredClone(request());
    for (const fence of [early, last, request().fence]) {
      expect(await refusal(rehearse('er-1', 'adm-2', { expectedFence: fence }))).toBe(409);
      expect(await refusal(finishRehearsal('er-1', 'adm-2', fence, byHand))).toBe(409);
      expect(await refusal(makeInventory('er-1', 'adm-2', fence))).toBe(409);
    }
    expect((await post('supervisor', 'refuse', { reason: 'late' })).status).toBe(409);
    expect(request()).toEqual(end);
  });
});

describe('the end of a request', () => {
  it('needs every place the server cannot reach to be gone through', async () => {
    await ready();
    await run();
    const finish = (checkedByHand: string[]) => post('admin', 'finish', { expectedFence: request().fence, checkedByHand });
    expect((await finish(byHand.slice(1))).status).toBe(400);
    expect(request().status).toBe('RECONCILED');
    expect(stepOf(byHand[1]!).state).toBe('BY_HAND');
    const { status, data } = await finish(byHand);
    expect(status).toBe(200);
    expect(data).toMatchObject({ state: 'REHEARSED', execution: 'SUSPENDED', may: [] });
    expect((await post('admin', 'execute')).status).toBe(409);
    expect(request().status).toBe('REHEARSED');
  });

  it('is withdrawn by the one who asked, and refused by the others', async () => {
    expect((await post('admin', 'withdraw', { reason: 'x' })).status).toBe(403);
    expect((await post('asker', 'refuse', { reason: 'x' })).status).toBe(403);
    expect((await post('supervisor', 'refuse', { reason: ' ' })).status).toBe(400);
    const { data } = await post('supervisor', 'refuse', { reason: 'Appeal is open' });
    expect(data).toMatchObject({ state: 'REJECTED', closed: { by: { id: 'sup-1' }, reason: 'Appeal is open' }, may: [] });
    expect((await post('asker', 'withdraw', { reason: 'x' })).status).toBe(409);
    expect((await post('admin', 'approve')).status).toBe(400);
  });
});

describe('the receipt', () => {
  it('has ids, times, counts and the hash, and nothing about the case', async () => {
    memory.store.case![0]!.narrative = 'narrative of the case';
    await ready();
    await run();
    await finishRehearsal('er-1', 'adm-2', request().fence, byHand);
    const { data } = await send('admin', 'GET', '/er-1/receipt');
    expect(data).toMatchObject({
      kind: 'REHEARSAL', requestId: 'er-1', policyVersion: real.POLICY_VERSION, state: 'REHEARSED', requestedBy: 'adm-1',
      approvals: [{ as: 'SUPERVISOR', by: 'sup-1' }, { as: 'ADMIN', by: 'adm-2' }],
      inventory: { sha256: real.inventoryHash(counted) }, finished: { by: 'adm-2' }, notVerified: byHand,
    });
    expect(data.places).toContainEqual({ place: 'Person', plan: 'REMOVE', goes: 2, shared: 3, stays: 1, result: 'VERIFIED' });
    expect(data.stillHolding).toMatchObject({ backups: true, backupsUntil: new Date(request().finishedAt.getTime() + 180 * 86_400_000).toISOString() });
    expect(data.blockedToday).toEqual(PLACES.filter((place) => 'blockedBy' in place && place.blockedBy).map(({ id }) => id));
    expect(data.blockedToday).toContain('Finding');
    expect(data.stillHolding.others).toEqual(expect.arrayContaining(['ledger', 'AuditLog', 'copies-handed-out']));
    const text = JSON.stringify(data);
    for (const secret of ['case-1', REASON, 'Asha', 'narrative of', 'Officer', 'ps-1']) expect(text).not.toContain(secret);
  });

  it('says that the end of the backups is not known when nobody has set it', async () => {
    counted.backupDays = null;
    await ready();
    const { data } = await send('admin', 'GET', '/er-1/receipt');
    expect(data.stillHolding.backupsUntil).toBeNull();
    expect(data.notVerified).toContain('Person');
    expect((await view()).inventory.backupsUntil).toBeNull();
  });
});

describe('the code of a rehearsal', () => {
  const folder = join(import.meta.dir, '../src/ops/erasure');
  const sources = [...readdirSync(folder).map((file) => join(folder, file)), join(folder, '../erasure.service.ts'), join(folder, '../../routes/erasure.routes.ts')]
    .map((file) => ({ file, text: readFileSync(file, 'utf8') }));

  it('has no way to remove anything real', () => {
    const removes = /\.delete(Many)?\(|\bDELETE\b(?! )|DETACH|DELETE FROM|TRUNCATE|DROP |deleteCase|clearCaseEdges|deleteObject|\$executeRaw|withWriteSession|object-store|vector-deletion|inngest[/.]|outboxEvent\.(create|update)/i;
    expect(sources.length).toBeGreaterThan(9);
    expect(sources.filter(({ text }) => removes.test(text.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, ''))).map(({ file }) => file)).toEqual([]);
  });

  it('never says that something was deleted', () => {
    const claims = /\b(was|were|been|is|are|has|have) (now |permanently )?(deleted|erased|removed)\b/i;
    const lines = sources.flatMap(({ text }) => text.split('\n')).filter((line) => claims.test(line) && !/nothing|no data|not|if the data had|has removed/i.test(line));
    expect(lines).toEqual([]);
  });
});
