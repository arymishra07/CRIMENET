/**
 * The home screen of each role, counted from the records the caller may see.
 * Nothing here is assumed or defaulted: what cannot be counted is not reported.
 */
import prisma from '../lib/db.js';
import { buildCaseScope } from '../auth/case-access.service.js';
import { decoyIds, notDecoy } from '../dlp/tripwire-scope.js';
import { EVIDENCE_FILES, FIR_FILES } from '../evidence/what-file-is.js';
import { listAccessRequests } from '../access/access-view.service.js';
import { CASE_ROLES } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import type { DashboardSummary } from './dashboard.schemas.js';

const SHOWN = 8;
const OPEN_STATES = ['OPEN', 'UNDER_INVESTIGATION'] as const;

async function caseSection(user: SessionUser) {
  const [allowed, decoyCases, decoyFiles] = await Promise.all([buildCaseScope(user), decoyIds('CASE'), decoyIds('EVIDENCE_FILE')]);
  const scope = decoyCases.length ? { AND: [allowed, notDecoy(decoyCases)] } : allowed;
  const where = { AND: [scope, { status: { in: [...OPEN_STATES] } }] };
  const [open, rows, grouped] = await Promise.all([
    prisma.case.count({ where }),
    prisma.case.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: SHOWN,
      select: {
        id: true,
        firNumber: true,
        firYear: true,
        offenseType: true,
        updatedAt: true,
        policeStation: { select: { name: true } },
        _count: { select: { evidenceFiles: { where: { ...notDecoy(decoyFiles), ...EVIDENCE_FILES } } } },
      },
    }),
    prisma.evidenceFile.groupBy({
      by: ['processingStatus'],
      where: { case: scope, ...notDecoy(decoyFiles), ...EVIDENCE_FILES },
      _count: { _all: true },
    }),
  ]);
  // An FIR is no evidence, so it is counted apart.
  const firs = await prisma.evidenceFile.groupBy({
    by: ['caseId'], where: { caseId: { in: rows.map((c) => c.id) }, ...notDecoy(decoyFiles), ...FIR_FILES }, _count: { _all: true },
  });
  const count = (status: string) => grouped.find((g) => g.processingStatus === status)?._count._all ?? 0;

  return {
    cases: {
      open,
      items: rows.map((c) => ({
        id: c.id,
        number: `${c.firNumber}/${c.firYear}`,
        offence: c.offenseType,
        station: c.policeStation.name,
        updatedAt: c.updatedAt,
        files: c._count.evidenceFiles,
        firs: firs.find((group) => group.caseId === c.id)?._count._all ?? 0,
      })),
    },
    files: { processing: count('PROCESSING'), needsReview: count('NEEDS_REVIEW'), failed: count('FAILED') },
  };
}

async function toDecide(user: SessionUser) {
  const inbox = await listAccessRequests('inbox', {
    userId: user.id,
    role: user.role,
    stationId: user.policeStationId,
  });
  return inbox.slice(0, SHOWN).map((r) => ({
    id: r.id,
    requester: r.requester.name,
    purpose: r.purposeCode,
    caseNumber: `${r.linkedCase.firNumber}/${r.linkedCase.firYear}`,
    urgency: r.urgency,
    dueAt: r.slaDueAt,
  }));
}

async function myRequests(userId: string) {
  const rows = await prisma.accessRequest.findMany({
    where: { requesterId: userId, status: { in: ['PENDING', 'IN_REVIEW'] } },
    orderBy: { slaDueAt: 'asc' },
    take: SHOWN,
    select: { id: true, status: true, slaDueAt: true, linkedCase: { select: { firNumber: true, firYear: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    caseNumber: `${r.linkedCase.firNumber}/${r.linkedCase.firYear}`,
    status: r.status,
    dueAt: r.slaDueAt,
  }));
}

async function securitySection() {
  const [alerts, tripwireHits, emergencyAccess] = await Promise.all([
    prisma.securityAlert.groupBy({ by: ['severity'], where: { status: 'OPEN' }, _count: { _all: true } }),
    prisma.auditLog.count({ where: { action: 'TRIPWIRE_HIT' } }),
    prisma.auditLog.count({ where: { action: 'BREAK_GLASS' } }),
  ]);
  return {
    openAlerts: alerts.map((a) => ({ severity: a.severity, count: a._count._all })),
    tripwireHits,
    emergencyAccess,
  };
}

async function accountSection() {
  const [users, pendingInvites, withTwoStep] = await Promise.all([
    prisma.user.count(),
    prisma.invitedUser.count({ where: { status: 'PENDING', expiresAt: { gt: new Date() } } }),
    prisma.user.count({ where: { twoFactorEnabled: true } }),
  ]);
  return { users, pendingInvites, withTwoStep };
}

export async function getHomeSummary(user: SessionUser): Promise<DashboardSummary> {
  const summary: DashboardSummary = {
    role: user.role,
    cases: null,
    files: null,
    toDecide: null,
    myRequests: null,
    security: null,
    accounts: null,
    generatedAt: new Date(),
  };

  // The auditor and the administrator run the system; neither is shown case content here.
  if (user.role === 'AUDIT_LOGGER') return { ...summary, security: await securitySection() };
  if (user.role === 'ADMIN') return { ...summary, accounts: await accountSection() };
  // The others that no case is open to have a page of their own.
  if (!CASE_ROLES.includes(user.role)) return summary;

  const [work, inbox, mine] = await Promise.all([caseSection(user), toDecide(user), myRequests(user.id)]);
  return { ...summary, ...work, toDecide: inbox, myRequests: mine };
}
