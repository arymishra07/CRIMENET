/** Near copies of the file in its case: what was found, what waits for an officer, and copies that state another total. */
import prisma from '../../lib/db.js';
import { currentRun } from '../../provenance/check-run.service.js';
import { copiesTopic } from '../find-copies.service.js';
import { entry, iso, type CheckReader } from './check-reader.js';
import type { CheckState } from './checks.schemas.js';
import type { Answer } from './clashes.js';
import { stands } from './results.js';

const NAME = 'Search for copies';
/** What the reader of papers calls the one sum a paper states. */
const TOTALS = ['invoice_total', 'supplier_confirmed_total', 'amount_paid', 'document_total'];

async function totalOf(caseId: string, fileId: string) {
  const run = await currentRun(caseId, `read-amounts:${fileId}`);
  const claim = run && await prisma.claim.findFirst({
    where: { caseId, runId: run.id, kind: { in: TOTALS }, normalizedValue: { not: null } },
    select: { kind: true, normalizedValue: true, unit: true, scope: true, run: { select: { finishedAt: true, method: true, methodVersion: true } }, observations: { select: { observation: { select: { kind: true, rawValue: true, place: true } } } } },
  });
  if (!claim) return null;
  const seen = claim.observations.map(({ observation }) => observation).find(({ kind }) => kind === claim.kind);
  const place = seen?.place as { kind?: string; page?: number } | null | undefined;
  const { invoiceId, revision } = claim.scope as { invoiceId?: string | null; revision?: string | null };
  return { fileId, amount: claim.normalizedValue!, unit: claim.unit, invoiceId, revision, read: seen?.rawValue ?? claim.normalizedValue, page: place?.kind === 'page' ? place.page ?? null : null, run: claim.run };
}
type ReadTotal = NonNullable<Awaited<ReturnType<typeof totalOf>>>;
/** Another number or another revision is another paper, so its total may well be another. */
const isOnePaper = (a: ReadTotal, b: ReadTotal) => (['invoiceId', 'revision'] as const).every((field) => !a[field] || !b[field] || a[field] === b[field]);

async function searchSays(caseId: string, fileId: string, undecided: number, run: { version: number } | null): Promise<[CheckState, string]> {
  if (undecided) return ['NEEDS_OFFICER', undecided === 1 ? 'One file looks like a copy of this one. An officer has to decide on it.' : `${undecided} files look like copies of this one. An officer has to decide on them.`];
  if (run) return ['NO_PROBLEM_FOUND', 'No file of this case is waiting to be judged as a copy of this one.'];
  const step = await prisma.evidenceStageLog.findFirst({ where: { evidenceFileId: fileId, stage: 'FIND_COPIES' }, orderBy: { startedAt: 'desc' }, select: { status: true } });
  if (step?.status === 'ERROR') return ['FAILED', 'The search for copies broke off.'];
  if (step?.status === 'COMPLETED') return ['NOT_POSSIBLE', 'The file has too little text and no picture to compare it by.'];
  return ['NOT_FINISHED', 'The file has not been compared with the other files of the case yet.'];
}

export const copies: CheckReader = {
  forOthers: true,
  async read(file, { findings }) {
    const { id, caseId } = file;
    const shown = { evidenceFile: { isTripwire: false } };
    const links = (await prisma.sourceRelationship.findMany({
      where: { caseId, kind: 'DUPLICATE_OF', from: shown, to: shown, OR: [{ fromVersionId: id }, { toVersionId: id }] }, orderBy: { id: 'asc' },
      select: { id: true, fromVersionId: true, toVersionId: true, reviews: { orderBy: { sequence: 'desc' }, take: 1, select: { decision: true } } },
    })).filter(({ reviews }) => reviews[0]?.decision !== 'DISMISSED');
    const run = await currentRun(caseId, copiesTopic(id));
    const about = run && await prisma.checkRun.findUniqueOrThrow({ where: { id: run.id }, select: { finishedAt: true, method: true, methodVersion: true } });

    const mine = links.length ? await totalOf(caseId, id) : null;
    const answers: Answer[] = [];
    for (const link of mine ? links : []) {
      const other = await totalOf(caseId, link.fromVersionId === id ? link.toVersionId : link.fromVersionId);
      if (!other || !isOnePaper(mine!, other)) continue;
      const results = findings.filter((one) => stands(one) && one.sources.some(({ claim }) =>
        claim && TOTALS.includes(claim.kind) && claim.observations.some(({ evidenceFileId }) => evidenceFileId === id || evidenceFileId === other.fileId)));
      for (const total of [mine!, other]) {
        answers.push({
          id: `${link.id}:${total.fileId}`, file: total.fileId, check: NAME, question: 'TOTAL_OF_PAPER', about: link.id, says: { amount: total.amount, unit: total.unit }, text: 'This total was read from the file.', read: total.read,
          place: { part: 'LINKS', evidenceFileId: total.fileId, page: total.page }, at: iso(total.run.finishedAt), rule: { id: total.run.method, version: total.run.methodVersion }, results: results.map((one) => one.id),
        });
      }
    }
    const undecided = links.filter(({ reviews }) => reviews[0]?.decision !== 'ACCEPTED').length;
    const [state, text] = await searchSays(caseId, id, undecided, run);
    return { checks: [entry(file, 'copies', NAME, 'LINKS', state, text, { at: iso(about?.finishedAt), rule: about && { id: about.method, version: about.methodVersion } })], answers };
  },
};
