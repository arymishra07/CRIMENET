/** Links between files of one case, with why each was proposed and what officers decided about it. */
import { copiesTopic } from '../evidence/find-copies.service.js';
import { assertMayBeSpokenOf, assertMayProve } from '../evidence/fir-check.js';
import { assertMayOpen, SCAN_FIELDS } from '../evidence/scan-state.js';
import { KIND_FIELDS, kindOf, WHAT_FIELDS } from '../evidence/what-file-is.js';
import { unreadPages } from '../evidence/unread-pages.js';
import type { Prisma, SourceRelationshipKind } from '../generated/prisma/client.js';
import { graphStateOf } from '../graph/source-links.js';
import prisma from '../lib/db.js';
import { maskForCase } from '../sensitive/protected-text.js';
import { AppError } from '../types/app-error.js';
import { acceptedSourceLinks } from './accepted-links.js';
import { currentRun, recordRun } from './check-run.service.js';
import { speaks } from './source-family.js';
import type { Likeness, SourceLinksView, SourceLinkView } from './source-link.schemas.js';

/** These say the same in both directions, so each pair of files has one. */
const NO_DIRECTION: SourceRelationshipKind[] = ['DUPLICATE_OF', 'CONTRADICTS'];

const FILE = { select: { evidenceFile: { select: { id: true, originalFileName: true, uploadedAt: true, ...KIND_FIELDS } } } } as const;
const LINK = {
  select: {
    id: true, kind: true, detail: true, from: FILE, to: FILE,
    run: { select: { finishedAt: true, startedBy: { select: { id: true, name: true } } } },
    reviews: {
      orderBy: { sequence: 'asc' },
      select: { sequence: true, decision: true, reason: true, createdAt: true, reviewer: { select: { id: true, name: true } } },
    },
  },
} satisfies Prisma.SourceRelationshipDefaultArgs;
type LinkRow = Prisma.SourceRelationshipGetPayload<typeof LINK>;

const viewFile = ({ evidenceFile }: LinkRow['from']) => ({
  id: evidenceFile.id, fileName: evidenceFile.originalFileName, uploadedAt: evidenceFile.uploadedAt.toISOString(), kind: kindOf(evidenceFile),
});

function viewLink({ id, kind, detail, from, to, run, reviews }: LinkRow): SourceLinkView {
  const { reason = null, ...likeness } = (detail ?? {}) as Partial<Likeness> & { reason?: string };
  const last = reviews.at(-1)?.decision;
  return {
    id,
    kind,
    state: last === 'ACCEPTED' || last === 'DISMISSED' ? last : 'CANDIDATE',
    from: viewFile(from),
    to: viewFile(to),
    proposed: { by: run.startedBy, at: run.finishedAt.toISOString(), reason, likeness: likeness.how ? (likeness as Likeness) : null },
    reviews: reviews.map((review) => ({
      sequence: review.sequence, decision: review.decision, reason: review.reason,
      reviewer: { id: review.reviewer.id, name: review.reviewer.name }, createdAt: review.createdAt.toISOString(),
    })),
  };
}

export async function listSourceLinks(caseId: string): Promise<SourceLinksView> {
  const shown = { evidenceFile: { isTripwire: false } };
  const [links, files, compared, graph, unread] = await Promise.all([
    prisma.sourceRelationship.findMany({
      where: { caseId, from: shown, to: shown },
      orderBy: [{ run: { finishedAt: 'desc' } }, { id: 'asc' }],
      ...LINK,
    }),
    prisma.evidenceFile.findMany({
      where: { caseId, isTripwire: false }, orderBy: { uploadedAt: 'desc' }, select: { id: true, originalFileName: true },
    }),
    prisma.checkRun.findMany({ where: { caseId, method: 'near-copies', status: 'COMPLETED' }, distinct: ['topic'], select: { topic: true } }),
    acceptedSourceLinks(caseId).then((accepted) => graphStateOf(caseId, accepted)),
    unreadPages({ caseId, isTripwire: false }),
  ]);
  const done = new Set(compared.map((run) => run.topic));
  return maskForCase(caseId, {
    links: links.map(viewLink),
    notCompared: files.filter(({ id }) => !done.has(copiesTopic(id)) || unread.has(id)).map(({ id, originalFileName }) => ({ id, fileName: originalFileName })),
    graph,
  });
}

/** An officer's own link. It is a candidate like any other until it is accepted, and each is kept once. */
export async function proposeSourceLink(input: {
  caseId: string;
  officerId: string;
  fromFileId: string;
  toFileId: string;
  kind: SourceRelationshipKind;
  reason: string;
}): Promise<{ id: string; created: boolean }> {
  const { caseId, officerId, kind, reason } = input;
  const files = await prisma.evidenceFile.findMany({
    where: { caseId, isTripwire: false, id: { in: [input.fromFileId, input.toFileId] } }, select: { id: true, uploadedAt: true, ...SCAN_FIELDS, ...WHAT_FIELDS },
  });
  const [from, to] = [input.fromFileId, input.toFileId].map((id) => files.find((file) => file.id === id));
  if (!from || !to) throw AppError.notFound(404, 'This file is not part of the case.');
  [from, to].forEach(assertMayOpen);

  if (speaks(kind)) {
    await assertMayProve(from);
    await assertMayBeSpokenOf(to);
  }

  let ends = [from, to];
  // Evidence against what an FIR says keeps its direction: the evidence speaks.
  if (NO_DIRECTION.includes(kind) && !(speaks(kind) && kindOf(to) === 'FIR')) ends = ends.sort((a, b) => +b.uploadedAt - +a.uploadedAt || b.id.localeCompare(a.id));
  const [fromVersionId, toVersionId] = ends.map(({ id }) => id) as [string, string];
  const pair = { fromVersionId, toVersionId, kind };
  const find = () => prisma.sourceRelationship.findUnique({ where: { fromVersionId_toVersionId_kind: pair }, select: { id: true } });

  const there = await find();
  if (there) return { id: there.id, created: false };
  const topic = `link:${kind}:${fromVersionId}:${toVersionId}`;
  const { replayed } = await recordRun({
    caseId, topic, method: 'officer-link', methodVersion: '1', evidenceVersionIds: [fromVersionId, toVersionId], startedAt: new Date(),
    startedById: officerId, expectedVersion: (await currentRun(caseId, topic))?.version ?? 0,
  }, { relationships: [{ ...pair, detail: { reason } }] });
  return { id: (await find())!.id, created: !replayed };
}
