/** Reading erasure requests: the list, one request with its progress, and the receipt. */
import prisma from '../../lib/db.js';
import { buildCaseScope } from '../../auth/case-access.service.js';
import { authoriseCase } from '../../auth/case-guard.js';
import { isOwnWork } from '../../auth/own-work.js';
import type { SessionUser } from '../../auth/session-user.js';
import type { ErasureRequest, ErasureStep, Prisma } from '../../generated/prisma/client.js';
import type { ErasureReceipt, ErasureSummary, ErasureView } from './erasure.schemas.js';
import { backupsEnd, placeOf, storedInventory } from './inventory.js';
import { approvedByTwoOthers, AWAITS_APPROVAL, canRehearse, canTakeInventory, CLOSED } from './state.js';

const iso = (at: Date | null) => at?.toISOString() ?? null;
const summary = (request: ErasureRequest, legalHold: boolean): ErasureSummary => ({
  id: request.id, caseId: request.caseId, state: request.status, legalHold, requestedAt: request.createdAt.toISOString(),
});

/** An administrator sees every request, as they also make and approve them; a supervisor or station head those of cases they answer for. */
export async function listErasures(user: SessionUser): Promise<ErasureSummary[]> {
  const requests = await prisma.erasureRequest.findMany({ orderBy: { createdAt: 'desc' }, take: 200 });
  const cases = await prisma.case.findMany({
    where: { AND: [user.role === 'ADMIN' ? {} : ((await buildCaseScope(user)) as Prisma.CaseWhereInput), { id: { in: requests.map(({ caseId }) => caseId) } }] },
    select: { id: true, legalHold: true },
  });
  const holds = new Map(cases.map(({ id, legalHold }) => [id, legalHold]));
  return requests.filter(({ caseId }) => user.role === 'ADMIN' || holds.has(caseId)).map((request) => summary(request, holds.get(request.caseId) ?? false));
}

async function load(id: string, user: SessionUser): Promise<{ request: ErasureRequest; steps: ErasureStep[] }> {
  const request = await prisma.erasureRequest.findUniqueOrThrow({ where: { id } });
  if (user.role !== 'ADMIN') await authoriseCase(user, request.caseId, 'approve');
  const steps = await prisma.erasureStep.findMany({ where: { requestId: id, run: request.run }, orderBy: { position: 'asc' } });
  // A new inventory leaves the steps of the last rehearsal behind.
  return { request, steps: request.status === 'INVENTORIED' ? [] : steps };
}

function mayDo(request: ErasureRequest, held: boolean, { id, role }: SessionUser): ErasureView['may'] {
  if (CLOSED.includes(request.status)) return [];
  const asked = request.requesterId === id;
  const [mine, other] = role === 'ADMIN' ? [request.adminId, request.supervisorId] : [request.supervisorId, request.adminId];
  const runs = role === 'ADMIN' && !held && approvedByTwoOthers(request);
  const may: ErasureView['may'] = [];
  if (!isOwnWork(id, [request.requesterId, other]) && !held && !mine && AWAITS_APPROVAL.includes(request.status)) may.push('APPROVE');
  may.push(asked ? 'WITHDRAW' : 'REFUSE');
  if (runs && canTakeInventory(request)) may.push('INVENTORY');
  if (runs && canRehearse(request)) may.push('REHEARSE');
  if (runs && request.status === 'RECONCILED') may.push('FINISH');
  return may;
}

export async function readErasure(id: string, user: SessionUser): Promise<ErasureView> {
  const { request, steps } = await load(id, user);
  const { requesterId, supervisorId, adminId, closedById, closedAt, closeReason } = request;
  const [theCase, people] = await Promise.all([
    prisma.case.findUnique({ where: { id: request.caseId }, select: { legalHold: true } }),
    prisma.user.findMany({ where: { id: { in: [requesterId, supervisorId, adminId, closedById].filter((one) => one !== null) } }, select: { id: true, name: true } }),
  ]);
  const names = new Map(people.map((one) => [one.id, one.name]));
  const person = (one: string) => ({ id: one, name: names.get(one) ?? 'Account no longer on record' });
  const held = theCase?.legalHold ?? false;
  const inventory = request.inventory === null ? null : storedInventory(request.inventory);
  const progress = new Map(steps.map((step) => [step.place, step]));
  return {
    ...summary(request, held),
    execution: 'SUSPENDED',
    reason: request.reason,
    fence: request.fence,
    requestedBy: person(requesterId),
    approvals: {
      supervisor: supervisorId ? { by: person(supervisorId), at: iso(request.supervisorAt) } : null,
      administrator: adminId ? { by: person(adminId), at: iso(request.adminAt) } : null,
    },
    closed: closedById && closedAt ? { by: person(closedById), at: closedAt.toISOString(), reason: closeReason ?? '' } : null,
    may: mayDo(request, held, user),
    inventory: inventory && request.inventoryAt && request.inventoryHash
      ? { at: request.inventoryAt.toISOString(), hash: request.inventoryHash, backupsUntil: backupsEnd(request.inventoryAt, inventory.backupDays) } : null,
    run: request.run,
    places: (inventory?.places ?? []).flatMap(({ place, goes, shared, stays }) => {
      const known = placeOf(place);
      const step = progress.get(place);
      if (!known) return [];
      const { store, plan, what, note, blockedBy } = known;
      return [{
        place, store, plan, what, note: note ?? null, blockedBy: [...(blockedBy ?? [])], goes, shared, stays,
        progress: step ? { state: step.state, reported: step.reported, found: step.found, attempts: step.attempts, problem: step.problem } : null,
      }];
    }),
  };
}

export async function readReceipt(id: string, user: SessionUser): Promise<ErasureReceipt> {
  const { request, steps } = await load(id, user);
  const { supervisorId, adminId, closedById, closedAt, finishedById, finishedAt, inventoryAt, inventoryHash } = request;
  const inventory = request.inventory === null ? null : storedInventory(request.inventory);
  const results = new Map(steps.map((step) => [step.place, step.state]));
  const places = (inventory?.places ?? []).map(({ place, goes, shared, stays }) => ({
    place, plan: placeOf(place)?.plan ?? 'BY_HAND' as const, goes, shared, stays, result: results.get(place) ?? null,
  }));
  return {
    kind: 'REHEARSAL',
    statement: 'A rehearsal on made-up amounts against simulated stores. No data of the case was removed, and all of it is still held.',
    requestId: request.id,
    policyVersion: request.policyVersion,
    state: request.status,
    requestedBy: request.requesterId,
    requestedAt: request.createdAt.toISOString(),
    approvals: [
      ...(supervisorId ? [{ as: 'SUPERVISOR' as const, by: supervisorId, at: iso(request.supervisorAt) }] : []),
      ...(adminId ? [{ as: 'ADMIN' as const, by: adminId, at: iso(request.adminAt) }] : []),
    ],
    closed: closedById && closedAt ? { by: closedById, at: closedAt.toISOString() } : null,
    inventory: inventoryAt && inventoryHash ? { at: inventoryAt.toISOString(), sha256: inventoryHash } : null,
    run: request.run,
    finished: finishedById && finishedAt ? { by: finishedById, at: finishedAt.toISOString() } : null,
    places,
    stillHolding: {
      backups: true,
      backupsUntil: inventory && inventoryAt ? backupsEnd(finishedAt ?? inventoryAt, inventory.backupDays) : null,
      others: places.filter(({ plan }) => plan === 'STAYS' || plan === 'BY_HAND').map(({ place }) => place).filter((place) => place !== 'backups'),
    },
    blockedToday: places.filter(({ place }) => placeOf(place)?.blockedBy).map(({ place }) => place),
    notVerified: places.filter(({ plan, result }) => plan === 'BY_HAND' || (plan !== 'STAYS' && result !== 'VERIFIED')).map(({ place }) => place),
  };
}
