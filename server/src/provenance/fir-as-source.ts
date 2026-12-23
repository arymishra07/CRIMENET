/** Keeps an FIR from counting as the source of a claim, a finding or a link. */
import { assertMayProve } from '../evidence/fir-check.js';
import { WHAT_FIELDS } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import type { ReviewTarget } from './review.service.js';
import { speaks } from './source-family.js';

const UNDER_CLAIM = { select: { observations: { select: { observation: { select: { evidenceVersionId: true } } } } } } as const;
type UnderClaim = { observations: Array<{ observation: { evidenceVersionId: string } }> } | null;
const filesOf = (claim: UnderClaim) => (claim?.observations ?? []).map(({ observation }) => observation.evidenceVersionId);

/** The files that would speak for or against something if this record were accepted. */
async function speakingFiles(target: ReviewTarget, id: string): Promise<string[]> {
  if (target === 'claim') return filesOf(await prisma.claim.findUnique({ where: { id }, ...UNDER_CLAIM }));
  if (target === 'relationship') {
    const link = await prisma.sourceRelationship.findUnique({ where: { id }, select: { kind: true, fromVersionId: true } });
    return link && speaks(link.kind) ? [link.fromVersionId] : [];
  }
  const sources = await prisma.findingSource.findMany({
    where: { findingId: id, role: { in: ['SUPPORTS', 'CONTRADICTS'] } }, select: { claim: UNDER_CLAIM, observation: { select: { evidenceVersionId: true } } },
  });
  return sources.flatMap(({ claim, observation }) => [...filesOf(claim), ...(observation ? [observation.evidenceVersionId] : [])]);
}

/** A file may have turned out to be an FIR after something was built on it. That can be dismissed, not accepted. */
export async function assertMayBeAccepted(target: ReviewTarget, id: string): Promise<void> {
  const ids = [...new Set(await speakingFiles(target, id))];
  if (ids.length === 0) return;
  for (const file of await prisma.evidenceFile.findMany({ where: { id: { in: ids } }, select: { id: true, ...WHAT_FIELDS } })) await assertMayProve(file);
}

type Source = { role: string; evidenceFileIds: string[] };

/** What has to be said beside a result in which an FIR takes part, and whether the result still counts. Null: none does. */
export function firPartOf(sources: Source[], firs: Set<string>, unsettled: Set<string>): { counts: boolean; note: string; nextStep?: string } | null {
  const isIn = (files: Set<string>, ...roles: string[]) => sources.some(({ role, evidenceFileIds }) => roles.includes(role) && evidenceFileIds.some((id) => files.has(id)));
  if (isIn(firs, 'SUPPORTS', 'CONTRADICTS')) {
    return {
      counts: false, note: 'This result rests on a file that is an FIR or looks like one. Here an FIR is never proof, so this result does not count.',
      nextStep: 'Do not use this result. Compare again with a file that is evidence.',
    };
  }
  if (isIn(unsettled, 'SUPPORTS', 'CONTRADICTS')) {
    return {
      counts: false, note: 'This result rests on a file about which nobody has said yet whether it is an FIR. Until an officer has, this result does not count.',
      nextStep: 'Say first whether the file is an FIR: open the FIR part of the evidence page. If it is none, this result counts again.',
    };
  }
  return isIn(firs, 'SUBJECT') ? { counts: true, note: 'The value that was checked is what the FIR says. Only the other source speaks for it or against it.' } : null;
}
