/** An FIR in an answer: named as the complaint to the model and on screen, and never the only support without saying so. */
import { withStandings } from '../evidence/fir-check.js';
import { NOT_SETTLED, proofLabelOf, WHAT_FIELDS } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import type { GraphFact } from './graph-facts.js';
import type { RetrievedChunk } from './retriever.js';
import type { AnswerSource } from './sources.js';

export const ONLY_FIR = 'Only the FIR says this. No evidence in this case has been cited for it.';
/** Some of the files wait for an officer, so nobody can say that it is only the FIR. */
export const NO_PROOF = 'Nothing cited here is proof yet: each file is an FIR, or it is not settled whether it is one.';

/** The label of each of these files that may not be used as proof. */
async function firLabels(caseId: string, ids: Array<string | null>): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.flatMap((id) => (id ? [id] : [])))];
  if (!wanted.length) return new Map();
  const files = await withStandings(await prisma.evidenceFile.findMany({ where: { caseId, id: { in: wanted } }, select: { id: true, ...WHAT_FIELDS } }));
  return new Map(files.flatMap((file): Array<[string, string]> => {
    const label = proofLabelOf(file);
    return label ? [[file.id, label]] : [];
  }));
}

/** The file is looked up by the passage: not every search says which file a passage comes from. */
export async function markFirPassages(caseId: string, chunks: RetrievedChunk[]): Promise<RetrievedChunk[]> {
  if (!chunks.length) return chunks;
  const rows = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId, id: { in: chunks.map(({ chunkId }) => chunkId) } }, select: { id: true, evidenceFileId: true },
  });
  const labels = await firLabels(caseId, rows.map(({ evidenceFileId }) => evidenceFileId));
  const fileOf = new Map(rows.map(({ id, evidenceFileId }) => [id, evidenceFileId]));
  return chunks.map((chunk) => {
    const fir = labels.get(fileOf.get(chunk.chunkId) ?? '');
    return fir ? { ...chunk, fir } : chunk;
  });
}

export async function markFirFacts(caseId: string, facts: GraphFact[]): Promise<GraphFact[]> {
  const labels = await firLabels(caseId, facts.map(({ evidenceFileId }) => evidenceFileId));
  return facts.map((fact) => {
    const label = labels.get(fact.evidenceFileId ?? '');
    return label ? { ...fact, text: `${label}: ${fact.text}` } : fact;
  });
}

/** The sentence is the server's alone: one that the model wrote is taken out first. */
export function endWithFirNote(answer: string, sources: AnswerSource[]): string {
  const own = answer.replaceAll(ONLY_FIR, '').replaceAll(NO_PROOF, '').trim();
  if (sources.length === 0 || !sources.every(({ fir }) => fir)) return own;
  return `${own}\n\n${sources.some(({ fir }) => fir === NOT_SETTLED) ? NO_PROOF : ONLY_FIR}`;
}
