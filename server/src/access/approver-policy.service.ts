/**
 * X1 Approver Policy Engine.
 *
 * resolveApprovers(requestId) says who may decide each file in a request. Rules:
 *
 * - The file's case decides, not the case the requester linked: the originator keeps control.
 * - Same station: the OWNER and CO_INVESTIGATORS of the case that holds the file.
 * - Cross station: the SUPERVISORS and the STATION_HEAD of the station that holds the file.
 *   "Supervisor" below means both.
 * - The requester is never an approver.
 * - EXCLUDE_REQUESTER_CHAIN=true also leaves out the requester's supervisors. No reporting
 *   line is recorded, so that means every supervisor of the requester's station; when the
 *   rule would leave the file with nobody who can decide it, those supervisors are let back in.
 * - RESTRICTED files, DOWNLOAD of SENSITIVE files, and a requester with an open security
 *   alert need two approvers, at least one a SUPERVISOR (the alert itself stays hidden).
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { hasPermission, STATION_LEADS } from '../auth/policy/index.js';
import { Role } from '../auth/policy/types.js';

/** Being on the case is not enough: the person's role has to allow deciding a request. */
const DECIDING_ROLES = Object.values(Role).filter((role) => hasPermission(role, 'accessRequest', 'write'));

export interface ApproverRule {
  approverIds: string[];
  requireTwoApprovers: boolean;
}

export interface ApproverResolution extends ApproverRule {
  reason: string;
  /** The rule for each item; the top-level fields are the union over all of them. */
  perItem?: Record<string, ApproverRule>;
}

interface Candidates {
  /** Who the station rule names: case investigators, or supervisors across stations. */
  members: string[];
  supervisors: string[];
  twoNeeded: boolean;
  requesterId: string;
  chain: Set<string>;
}

function pickApprovers({ members, supervisors, twoNeeded, requesterId, chain }: Candidates): string[] {
  const notRequester = (ids: string[]) => [...new Set(ids)].filter((id) => id !== requesterId);
  const enough = (ids: string[]) =>
    twoNeeded ? ids.length >= 2 && ids.some((id) => supervisors.includes(id)) : ids.length >= 1;

  const named = twoNeeded ? [...members, ...supervisors] : members;
  const outsideChain = notRequester(named).filter((id) => !chain.has(id));
  return enough(outsideChain) ? outsideChain : notRequester([...members, ...supervisors]);
}

async function stationSupervisors(stationId: string): Promise<string[]> {
  const users = await prisma.user.findMany({
    where: { policeStationId: stationId, role: { in: STATION_LEADS }, banned: false },
    select: { id: true },
  });
  return users.map((u) => u.id);
}

async function caseInvestigators(caseId: string): Promise<string[]> {
  const assignments = await prisma.caseAssignment.findMany({
    where: {
      caseId,
      revokedAt: null,
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      role: { in: ['OWNER', 'CO_INVESTIGATOR'] },
      user: { banned: false, role: { in: DECIDING_ROLES } },
    },
    select: { userId: true },
  });
  return assignments.map((a) => a.userId);
}

/**
 * Resolve who can approve this access request.
 * Technically enforces separation of requester from approver.
 */
export async function resolveApprovers(requestId: string): Promise<ApproverResolution> {
  const request = await prisma.accessRequest.findUniqueOrThrow({
    where: { id: requestId },
    include: {
      items: {
        include: {
          evidenceFile: {
            select: { caseId: true, case: { select: { classification: true, policeStationId: true } } },
          },
        },
      },
      requester: { select: { id: true, policeStationId: true } },
      linkedCase: { select: { policeStationId: true } },
    },
  });

  const { requester, linkedCase, items } = request;

  // Hidden from approvers: an open alert only raises the number of people needed.
  const hasOpenAlert = await prisma.securityAlert.findFirst({
    where: { userId: requester.id, status: 'OPEN' },
    select: { id: true },
  }).then((r) => r !== null);

  const chain = new Set<string>(env.EXCLUDE_REQUESTER_CHAIN ? await buildReportingChain(requester.id) : []);

  const perItem: Record<string, ApproverRule> = {};
  let everySameStation = true;
  for (const item of items) {
    const owningCase = item.evidenceFile.case;
    const stationId = owningCase?.policeStationId ?? null;
    const sameStation = stationId !== null && stationId === linkedCase.policeStationId;
    everySameStation &&= sameStation;

    const twoNeeded =
      hasOpenAlert ||
      owningCase?.classification === 'RESTRICTED' ||
      (item.requestedLevel === 'DOWNLOAD' && owningCase?.classification === 'SENSITIVE');

    const supervisors = stationId ? await stationSupervisors(stationId) : [];
    const members = sameStation ? await caseInvestigators(item.evidenceFile.caseId) : supervisors;

    perItem[item.id] = {
      approverIds: pickApprovers({ members, supervisors, twoNeeded, requesterId: requester.id, chain }),
      requireTwoApprovers: twoNeeded,
    };
  }

  const rules = Object.values(perItem);
  return {
    approverIds: [...new Set(rules.flatMap((r) => r.approverIds))],
    requireTwoApprovers: rules.some((r) => r.requireTwoApprovers),
    reason: everySameStation
      ? 'same-station: investigators of the case that holds the file'
      : 'cross-station: originating station supervisors',
    perItem,
  };
}

/** Every SUPERVISOR and the STATION_HEAD at the user's station: no finer reporting line is recorded. */
export async function buildReportingChain(userId: string): Promise<string[]> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { policeStationId: true },
  });
  if (!user?.policeStationId) return [];

  const supervisors = await prisma.user.findMany({
    where: { policeStationId: user.policeStationId, role: { in: STATION_LEADS } },
    select: { id: true },
  });
  return supervisors.map((s) => s.id);
}
