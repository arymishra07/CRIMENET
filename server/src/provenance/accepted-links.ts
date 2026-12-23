/**
 * The links between files of a case that count: those whose newest decision accepts them. A file that turned out to
 * be an FIR after that does not speak for or against another one any more, and one waits that nobody has said it about.
 */
import { WHAT_FIELDS, whatFileIs, type JudgedFile } from '../evidence/what-file-is.js';
import type { SourceRelationshipKind } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import { speaks } from './source-family.js';

export interface AcceptedLink { id: string; kind: SourceRelationshipKind; fromVersionId: string; toVersionId: string }

const maySpeak = (file: JudgedFile): boolean => { const { kind, question } = whatFileIs(file); return kind === 'EVIDENCE' && !question; };

export async function acceptedSourceLinks(caseId: string): Promise<AcceptedLink[]> {
  const shown = { evidenceFile: { isTripwire: false } };
  const links = await prisma.sourceRelationship.findMany({
    where: { caseId, from: shown, to: shown },
    select: {
      id: true, kind: true, fromVersionId: true, toVersionId: true, from: { select: { evidenceFile: { select: WHAT_FIELDS } } },
      reviews: { orderBy: { sequence: 'desc' }, take: 1, select: { decision: true } },
    },
  });
  return links
    .filter(({ kind, from, reviews }) => reviews[0]?.decision === 'ACCEPTED' && (!speaks(kind) || maySpeak(from.evidenceFile)))
    .map(({ reviews: _, from: __, ...link }) => link);
}
