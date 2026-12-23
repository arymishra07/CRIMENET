/**
 * Read side of the approvals screens: request lists and the caller's grants.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { resolveApprovers, type ApproverResolution } from './approver-policy.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { leadsStation, type Role } from '../auth/policy/types.js';
import type { AccessGrantView, AccessRequestView } from './access-view.schemas.js';

export type AccessBox = 'mine' | 'inbox' | 'audit';

export interface AccessCaller {
  userId: string;
  role: Role;
  stationId?: string | null;
}

const PAGE_SIZE = 50;
/** Upper bound of open requests checked against the approver policy per call. */
const INBOX_CANDIDATES = 200;
const POLICY_BATCH = 10;

const requestInclude = {
  requester: { select: { id: true, name: true, role: true, policeStation: { select: { name: true } } } },
  linkedCase: { select: { id: true, firNumber: true, firYear: true, offenseType: true, classification: true } },
  items: {
    include: {
      evidenceFile: {
        select: {
          originalFileName: true,
          detectedMimeType: true,
          sizeBytes: true,
          case: { select: { id: true, firNumber: true, firYear: true, classification: true, policeStationId: true } },
        },
      },
      decidedBy: { select: { name: true } },
    },
  },
  approvalSteps: {
    select: {
      id: true,
      itemId: true,
      approverId: true,
      decision: true,
      at: true,
      note: true,
      approver: { select: { name: true } },
    },
    orderBy: { at: 'asc' },
  },
} satisfies Prisma.AccessRequestInclude;

type RequestRow = Prisma.AccessRequestGetPayload<{ include: typeof requestInclude }>;

/** Where one item stands for the person looking at the inbox. */
function standing(row: RequestRow, itemId: string, open: boolean, policy?: { resolution: ApproverResolution; userId: string }) {
  const approvals = row.approvalSteps.filter(
    (step) => step.itemId === itemId && (step.decision === 'APPROVED' || step.decision === 'APPROVED_AS_VIEW'),
  );
  const rule = policy ? (policy.resolution.perItem?.[itemId] ?? policy.resolution) : null;
  return {
    requiresTwoApprovers: rule ? rule.requireTwoApprovers : null,
    approvedBy: approvals.map((step) => step.approver.name),
    needsAnotherApprover: Boolean(open && rule?.requireTwoApprovers && rule.approverIds.length < 2),
    canDecide: Boolean(
      open && policy && rule?.approverIds.includes(policy.userId) && !approvals.some((s) => s.approverId === policy.userId),
    ),
  };
}

type FileCase = RequestRow['items'][number]['evidenceFile']['case'];

/**
 * @param mayName - whether the reader may see what an item that is not approved is. The requester
 *   has not earned file metadata (L1) until then.
 */
function toRequestView(
  row: RequestRow,
  mayName: (fileCase: FileCase) => boolean,
  policy?: { resolution: ApproverResolution; userId: string },
): AccessRequestView {
  const open = row.status === 'PENDING' || row.status === 'IN_REVIEW';
  return {
    id: row.id,
    purposeCode: row.purposeCode,
    justification: row.justification,
    urgency: row.urgency,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    slaDueAt: row.slaDueAt.toISOString(),
    requiresTwoApprovers: policy ? policy.resolution.requireTwoApprovers : null,
    requester: {
      id: row.requester.id,
      name: row.requester.name,
      role: row.requester.role,
      stationName: row.requester.policeStation?.name ?? null,
    },
    linkedCase: {
      id: row.linkedCase.id,
      firNumber: row.linkedCase.firNumber,
      firYear: row.linkedCase.firYear,
      offenseType: row.linkedCase.offenseType,
      classification: row.linkedCase.classification,
    },
    items: row.items.map((item) => {
      const file = item.evidenceFile;
      const approved = item.status === 'APPROVED' || item.status === 'APPROVED_AS_VIEW';
      const visible = approved || mayName(file.case);
      return {
        id: item.id,
        evidenceFileId: item.evidenceFileId,
        // A file name can carry a person's name, so it waits for the approval like the rest.
        originalFileName: visible ? file.originalFileName : 'Name shown after approval',
        mimeType: visible ? file.detectedMimeType : null,
        sizeBytes: visible ? Number(file.sizeBytes) : null,
        classification: visible ? file.case.classification : null,
        originatingCase: visible
          ? { id: file.case.id, firNumber: file.case.firNumber, firYear: file.case.firYear }
          : null,
        requestedLevel: item.requestedLevel,
        status: item.status,
        decisionReason: item.decisionReason,
        decidedAt: item.decidedAt?.toISOString() ?? null,
        decidedByName: item.decidedBy?.name ?? null,
        ...standing(row, item.id, open && (item.status === 'PENDING' || item.status === 'INFO_REQUESTED'), policy),
      };
    }),
    decisions: row.approvalSteps.map((step) => ({
      id: step.id,
      approverName: step.approver.name,
      decision: step.decision as AccessRequestView['decisions'][number]['decision'],
      decidedAt: step.at?.toISOString() ?? null,
      note: step.note,
    })),
  };
}

/** Open requests the approver policy lets this caller decide. Never their own. */
async function listInbox({ userId, role, stationId }: AccessCaller): Promise<AccessRequestView[]> {
  // Narrow to the two ways the policy can name someone, then ask the policy itself.
  const investigates = { some: { userId, revokedAt: null, role: { in: ['OWNER' as const, 'CO_INVESTIGATOR' as const] } } };
  const scopes: Prisma.AccessRequestWhereInput[] = [
    { items: { some: { evidenceFile: { case: { assignments: investigates } } } } },
  ];
  if (leadsStation(role) && stationId) {
    scopes.push({ items: { some: { evidenceFile: { case: { policeStationId: stationId } } } } });
  }

  const candidates = await prisma.accessRequest.findMany({
    where: { status: { in: ['PENDING', 'IN_REVIEW'] }, requesterId: { not: userId }, OR: scopes },
    include: requestInclude,
    orderBy: { slaDueAt: 'asc' },
    take: INBOX_CANDIDATES,
  });

  const others = candidates.filter((row) => row.requesterId !== userId);
  const inbox: AccessRequestView[] = [];
  for (let i = 0; i < others.length && inbox.length < PAGE_SIZE; i += POLICY_BATCH) {
    const batch = others.slice(i, i + POLICY_BATCH);
    const resolutions = await Promise.all(batch.map((row) => resolveApprovers(row.id)));
    batch.forEach((row, index) => {
      const resolution = resolutions[index]!;
      if (resolution.approverIds.includes(userId)) {
        inbox.push(toRequestView(row, () => true, { resolution, userId }));
      }
    });
  }
  return inbox.slice(0, PAGE_SIZE);
}

export async function listAccessRequests(box: AccessBox, caller: AccessCaller): Promise<AccessRequestView[]> {
  if (box === 'inbox') return listInbox(caller);

  if (box === 'audit' && !leadsStation(caller.role) && caller.role !== 'AUDIT_LOGGER' && caller.role !== 'ADMIN') {
    throw AppError.forbidden(403, 'You are not allowed to audit access requests.');
  }

  const station = caller.stationId ?? '__none__';
  const audited: Prisma.AccessRequestWhereInput = !leadsStation(caller.role) ? {} : {
    OR: [
      { requester: { policeStationId: station } },
      { linkedCase: { policeStationId: station } },
      { items: { some: { evidenceFile: { case: { policeStationId: station } } } } },
    ],
  };
  const rows = await prisma.accessRequest.findMany({
    where: box === 'mine' ? { requesterId: caller.userId } : audited,
    include: requestInclude,
    orderBy: { requestedAt: 'desc' },
    take: PAGE_SIZE,
  });
  // Reading the requests is not reading the cases: only the station's own files are named here.
  const ownFile = (fileCase: FileCase) =>
    box === 'audit' && leadsStation(caller.role) && fileCase.policeStationId === caller.stationId && fileCase.classification !== 'RESTRICTED';
  return rows.map((row) => toRequestView(row, ownFile));
}

/** The caller's own grants that are neither revoked nor expired. */
export async function listOwnGrants(userId: string): Promise<AccessGrantView[]> {
  const caseRef = { select: { id: true, firNumber: true, firYear: true } } as const;
  const grants = await prisma.accessGrant.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    include: {
      user: { select: { id: true, name: true, policeStation: { select: { name: true } } } },
      evidenceFile: { select: { originalFileName: true, case: caseRef } },
      case: caseRef,
    },
    orderBy: { expiresAt: 'asc' },
  });

  return grants.map((grant) => ({
    id: grant.id,
    level: grant.level,
    expiresAt: grant.expiresAt.toISOString(),
    maxViews: grant.maxViews,
    viewCount: grant.viewCount,
    maxDownloads: grant.maxDownloads,
    downloadCount: grant.downloadCount,
    watermarkProfile: grant.watermarkProfile,
    holder: { id: grant.user.id, name: grant.user.name, stationName: grant.user.policeStation?.name ?? null },
    evidenceFileId: grant.evidenceFileId,
    fileName: grant.evidenceFile?.originalFileName ?? null,
    originatingCase: grant.evidenceFile?.case ?? grant.case ?? null,
  }));
}
