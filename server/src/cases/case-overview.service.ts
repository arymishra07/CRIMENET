/**
 * Everything the case overview screen shows, read from stored records. A section the
 * caller's role may not see is `null`, so the screen can say so instead of showing zero.
 */
import prisma from '../lib/db.js';
import { AppError } from '../types/app-error.js';
import { hasPermission } from '../auth/policy/index.js';
import type { SessionUser } from '../auth/session-user.js';
import { EVIDENCE_FILES, WHAT_FIELDS, whatFileIs } from '../evidence/what-file-is.js';
import { hideInAnswer } from '../sensitive/protected-text.js';
import { isSexualOffence, sexualOffencesOf } from '../sensitive/sexual-offence.js';
import { accountList, linkedCaseList, loadCasePeople, peopleList, phoneList, stillHidden, vehicleList } from './case-entities.service.js';

export const JOURNAL_LIMIT = 100;

const sectionSelect = {
  id: true,
  code: true,
  act: true,
  title: true,
  ipcEquivalent: true,
  category: true,
  isSexualOffence: true,
  isHeinous: true,
} as const;

async function loadCase(caseId: string) {
  const record = await prisma.case.findUnique({
    where: { id: caseId },
    select: {
      id: true,
      firNumber: true,
      firYear: true,
      offenseType: true,
      narrative: true,
      status: true,
      classification: true,
      legalHold: true,
      occurredAt: true,
      registeredAt: true,
      updatedAt: true,
      policeStation: { select: { name: true, code: true, district: true, state: true } },
      offenceSection: { select: sectionSelect },
      offenceSections: { select: { offenceSection: { select: sectionSelect } } },
      assignments: {
        where: { revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }] },
        orderBy: { createdAt: 'asc' },
        select: { role: true, user: { select: { id: true, name: true, role: true } } },
      },
    },
  });
  if (!record) throw AppError.notFound(404, `Case ${caseId} not found.`);

  const { offenceSection, offenceSections, assignments, ...details } = record;
  const sections = new Map(
    [offenceSection, ...offenceSections.map((s) => s.offenceSection)]
      .filter((s) => !!s)
      .map((s) => [s.id, s]),
  );
  return {
    case: details,
    offenceSections: [...sections.values()].map((section) => ({ ...section, isSexualOffence: isSexualOffence(section) })),
    officers: assignments.map((a) => ({
      id: a.user.id,
      name: a.user.name,
      userRole: a.user.role,
      assignmentRole: a.role,
    })),
  };
}

async function journalList(caseId: string) {
  const [total, entries] = await Promise.all([
    prisma.caseJournalEntry.count({ where: { caseId } }),
    prisma.caseJournalEntry.findMany({ where: { caseId }, orderBy: { createdAt: 'desc' }, take: JOURNAL_LIMIT }),
  ]);
  const authors = await prisma.user.findMany({
    where: { id: { in: [...new Set(entries.map((e) => e.userId))] } },
    select: { id: true, name: true, role: true },
  });
  const byId = new Map(authors.map((a) => [a.id, a]));
  return {
    total,
    items: entries.map((e) => ({
      id: e.id,
      kind: e.kind,
      summary: e.summary,
      refs: Array.isArray(e.refs) ? e.refs.filter((r): r is string => typeof r === 'string') : [],
      createdAt: e.createdAt,
      authorName: byId.get(e.userId)?.name ?? null,
      authorRole: byId.get(e.userId)?.role ?? null,
    })),
  };
}

async function evidenceCounts(caseId: string) {
  const [groups, files] = await Promise.all([
    prisma.evidenceFile.groupBy({ by: ['processingStatus'], where: { caseId, ...EVIDENCE_FILES }, _count: { _all: true } }),
    prisma.evidenceFile.findMany({ where: { caseId }, select: WHAT_FIELDS }),
  ]);
  const known = files.map(whatFileIs);
  return {
    total: groups.reduce((sum, g) => sum + g._count._all, 0),
    byStatus: Object.fromEntries(groups.map((g) => [g.processingStatus, g._count._all])),
    // An FIR is no evidence, so it is counted apart.
    fir: known.filter(({ kind }) => kind === 'FIR').length,
    looksLikeFir: known.filter(({ kind }) => kind === 'FIR_SUSPECTED').length,
    /** Part of `total`: no proof until an officer has said whether they are an FIR. */
    waiting: known.filter(({ kind, question }) => kind === 'EVIDENCE' && question).length,
  };
}

/** `shown`: people of this case whose names the officer opened with a reason in this sign-in. */
export async function getCaseOverview(caseId: string, user: SessionUser, shown: string[] = []) {
  const base = await loadCase(caseId);
  const can = {
    person: hasPermission(user.role, 'person', 'read'),
    cdr: hasPermission(user.role, 'cdr', 'read'),
    money: hasPermission(user.role, 'money', 'read'),
    evidence: hasPermission(user.role, 'evidence', 'read'),
    review: hasPermission(user.role, 'entityResolution', 'read'),
  };
  // Loaded for every caller: it also decides which numbers and accounts stay hidden.
  const everybody = await loadCasePeople(caseId);
  const casePeople = { ...everybody, protectedIds: stillHidden(everybody, shown) };

  const [journal, phones, accounts, vehicles, linkedCases, evidence, pendingReviews] = await Promise.all([
    journalList(caseId),
    can.cdr ? phoneList(caseId, casePeople) : null,
    can.money ? accountList(caseId, casePeople) : null,
    can.person ? vehicleList(caseId, casePeople) : null,
    can.person ? linkedCaseList(caseId, user, casePeople) : null,
    can.evidence ? evidenceCounts(caseId) : null,
    can.review ? prisma.entityResolutionCandidate.count({ where: { caseId, status: 'PENDING' } }) : null,
  ]);

  // The narrative and the journal are free text and may name a protected person.
  const written = await hideInAnswer(caseId, { case: base.case, journal }, shown);
  return {
    ...base,
    case: written.case,
    people: can.person ? { ...peopleList(everybody, shown), sexualOffences: await sexualOffencesOf(prisma, caseId) } : null,
    phones,
    accounts,
    vehicles,
    linkedCases,
    evidence,
    pendingReviews,
    journal: written.journal,
  };
}
