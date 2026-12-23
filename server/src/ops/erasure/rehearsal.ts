/**
 * The rehearsal of an erasure. It goes through every place of the inventory in order, against simulated stores.
 * What is planned is stored before the first call, and what each place answered is stored before the next.
 * No real store is written to anywhere in this file, and no setting changes that.
 */
import prisma from '../../lib/db.js';
import type { ErasureRequest, ErasureStep, ErasureStepState, Prisma } from '../../generated/prisma/client.js';
import { AppError } from '../../types/app-error.js';
import { inventoryHash, placeOf, POLICY_VERSION, sameWork, storedInventory, takeInventory, type Inventory } from './inventory.js';
import type { PlaceId, Store } from './places.js';
import { simulatedStores, type Amount, type Stores } from './simulated-stores.js';
import { approvedByTwoOthers, canRehearse, canTakeInventory, CHANGED, goForward, note, refuseStep } from './state.js';

const LEASE_MS = 60_000;
const find = (id: string) => prisma.erasureRequest.findUniqueOrThrow({ where: { id } });

/** The request as the caller saw it, or a refusal. A repeat of an old order fails here. */
async function asSeen(id: string, expectedFence: number, allowed: (request: ErasureRequest) => boolean, otherwise: string): Promise<ErasureRequest> {
  const request = await find(id);
  if (!allowed(request)) throw AppError.conflict(409, otherwise);
  if (request.fence !== expectedFence) throw AppError.conflict(409, CHANGED);
  if (!approvedByTwoOthers(request)) throw AppError.conflict(409, 'This request needs the approval of two people who did not make it.');
  return request;
}

export async function makeInventory(id: string, officerId: string, expectedFence: number): Promise<void> {
  const request = await asSeen(id, expectedFence, (row) => canTakeInventory(row), 'An inventory can be made once both approvals are given and no rehearsal is running.');
  const held = (await prisma.case.findUnique({ where: { id: request.caseId }, select: { legalHold: true } }))?.legalHold;
  if (held) {
    const outcome = await goForward(request, request.status, {});
    return refuseStep(outcome === 'TAKEN' ? 'TAKEN' : 'HELD', request, officerId);
  }
  const inventory = await takeInventory(request.caseId);
  const hash = inventoryHash(inventory);
  const outcome = await goForward(request, request.status, {
    status: 'INVENTORIED', inventory: inventory as unknown as Prisma.InputJsonValue, inventoryHash: hash, inventoryAt: new Date(),
    policyVersion: POLICY_VERSION, fence: { increment: 1 }, leaseUntil: null,
  });
  if (outcome !== 'DONE') return refuseStep(outcome, request, officerId);
  await note(request, officerId, 'inventory', { inventoryHash: hash });
}

async function unchangedInventory({ caseId, inventory }: ErasureRequest): Promise<Inventory> {
  const stored = storedInventory(inventory);
  if (!sameWork(stored, await takeInventory(caseId))) {
    throw AppError.conflict(409, 'The case has changed since the inventory was made. Make a new one first.');
  }
  return stored;
}

const STARTS_AS: Record<string, ErasureStepState> = { STAYS: 'STAYS', BY_HAND: 'BY_HAND' };
const planned = (requestId: string, run: number, { places }: Inventory): Prisma.ErasureStepCreateManyInput[] =>
  places.map(({ place, goes }, position) => {
    const state = STARTS_AS[placeOf(place)!.plan] ?? 'PLANNED';
    return { requestId, run, place, position, state, expected: state === 'PLANNED' ? goes : null };
  });

const amountsOf = (steps: ErasureStep[]): Amount[] =>
  steps.flatMap(({ place, state, expected }) => {
    const store = placeOf(place)?.store;
    return store && expected !== null ? [{ place: place as PlaceId, store, amount: state === 'VERIFIED' ? 0 : expected }] : [];
  });

type Answer = Pick<ErasureStep, 'state' | 'reported' | 'found' | 'problem'>;

/** Asks a store to remove, then reads again. Only what the second reading says counts. */
async function call(stores: Stores, place: PlaceId): Promise<Answer> {
  let reported: number | null = null;
  try {
    reported = await stores.remove(place);
  } catch {
    return { state: 'FAILED', reported, found: null, problem: 'NO_ANSWER' };
  }
  try {
    const found = await stores.left(place);
    return found === 0 ? { state: 'VERIFIED', reported, found, problem: null } : { state: 'FAILED', reported, found, problem: 'STILL_THERE' };
  } catch {
    return { state: 'NOT_VERIFIED', reported, found: null, problem: 'NO_SECOND_READING' };
  }
}

export interface RehearsalOptions {
  expectedFence: number;
  /** Simulated stores that are to be out of reach this time. */
  outage?: readonly Store[];
  /** For tests. */
  connect?: (amounts: Amount[], outage: readonly Store[]) => Stores;
}

/** Starts a rehearsal, or goes on with one that broke off. It stops at the first place that is not verified. */
export async function rehearse(id: string, officerId: string, { expectedFence, outage = [], connect = simulatedStores }: RehearsalOptions): Promise<void> {
  const request = await asSeen(id, expectedFence, (row) => canRehearse(row), 'A rehearsal can start after the inventory, or go on where it broke off.');
  const goesOn = request.status !== 'INVENTORIED';
  const inventory = await unchangedInventory(request);

  // The lease and the whole plan are stored together, and the audit log knows, before anything is called.
  const run = goesOn ? request.run : request.run + 1;
  const lease = () => new Date(Date.now() + LEASE_MS);
  const taken = await goForward(
    request, request.status, { status: 'REHEARSING', run, fence: { increment: 1 }, leaseUntil: lease() },
    async (tx) => { if (!goesOn) await tx.erasureStep.createMany({ data: planned(id, run, inventory) }); },
  );
  if (taken !== 'DONE') return refuseStep(taken, request, officerId);
  const mine = { ...request, fence: request.fence + 1 };
  await note(request, officerId, goesOn ? 'rehearsal_continued' : 'rehearsal_started', { simulated: true, run, fence: mine.fence });

  const steps = await prisma.erasureStep.findMany({ where: { requestId: id, run }, orderBy: { position: 'asc' } });
  const stores = connect(amountsOf(steps), outage);
  if (stores.simulated !== true) throw AppError.internal(500, 'A rehearsal runs on simulated stores only.');

  for (const { place, state } of steps) {
    if (state === 'VERIFIED' || state === 'STAYS' || state === 'BY_HAND') continue;
    const step = { requestId_run_place: { requestId: id, run, place } };
    const begun = await goForward(mine, 'REHEARSING', { leaseUntil: lease() }, (tx) =>
      tx.erasureStep.update({ where: step, data: { state: 'CALLING', attempts: { increment: 1 }, calledAt: new Date(), problem: null } }));
    if (begun !== 'DONE') return refuseStep(begun, request, officerId);

    const answer = await call(stores, place as PlaceId);
    const verified = answer.state === 'VERIFIED';
    // The answer is written down even when a hold has come in the meantime; the next step then stops.
    const kept = await prisma.$transaction(async (tx) => {
      const { count } = await tx.erasureRequest.updateMany({
        where: { id, status: 'REHEARSING', fence: mine.fence },
        data: verified ? { leaseUntil: lease() } : { status: 'WAITING', fence: { increment: 1 }, leaseUntil: null },
      });
      if (count === 1) await tx.erasureStep.update({ where: step, data: { ...answer, checkedAt: new Date() } });
      return count === 1;
    });
    if (!kept) return refuseStep('TAKEN', request, officerId);
    if (!verified) return note(request, officerId, 'rehearsal_waiting', { simulated: true, run, place, problem: answer.problem });
  }

  const done = await goForward(mine, 'REHEARSING', { status: 'RECONCILED', fence: { increment: 1 }, leaseUntil: null });
  if (done !== 'DONE') return refuseStep(done, request, officerId);
  await note(request, officerId, 'rehearsal_reconciled', { simulated: true, run });
}

/** The places no server can read are gone through by a person. Only then is every place accounted for. */
export async function finishRehearsal(id: string, officerId: string, expectedFence: number, checkedByHand: readonly string[]): Promise<void> {
  const request = await asSeen(id, expectedFence, ({ status }) => status === 'RECONCILED', 'A rehearsal can be finished once every place has been read a second time.');
  await unchangedInventory(request);
  const ofRun = { requestId: id, run: request.run };
  const outcome = await goForward(
    request, 'RECONCILED', { status: 'REHEARSED', finishedAt: new Date(), finishedById: officerId, fence: { increment: 1 } },
    async (tx) => {
      const steps = await tx.erasureStep.findMany({ where: ofRun });
      const byHand = steps.filter(({ state }) => state === 'BY_HAND').map(({ place }) => place);
      const open = steps.filter(({ state }) => state !== 'VERIFIED' && state !== 'STAYS' && state !== 'BY_HAND');
      if (steps.length === 0 || open.length > 0) throw AppError.conflict(409, 'Not every place is verified.');
      if (byHand.some((place) => !checkedByHand.includes(place))) {
        throw AppError.badRequest(400, 'Go through every place that has to be checked by hand first.');
      }
      await tx.erasureStep.updateMany({ where: { ...ofRun, state: 'BY_HAND' }, data: { state: 'CHECKED_BY_HAND', checkedAt: new Date() } });
    },
  );
  if (outcome !== 'DONE') return refuseStep(outcome, request, officerId);
  await note(request, officerId, 'rehearsal_finished', { simulated: true, run: request.run, inventoryHash: request.inventoryHash });
}
