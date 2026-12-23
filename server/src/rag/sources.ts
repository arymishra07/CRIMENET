/** The passages an answer cites, with what an officer needs to open and check each one. */
import prisma from '../lib/db.js';
import { hasSourcePages } from '../evidence/source-place.js';
import { proofLabelOf, WHAT_FIELDS } from '../evidence/what-file-is.js';

export interface AnswerSource {
  label: string;
  chunkId: string;
  evidenceFileId: string | null;
  fileName: string | null;
  page: number | null;
  /** What to call it when it comes from an FIR, or from a file that looks like one; null on evidence. */
  fir: string | null;
  /** With `evidenceFileId`, the original the passage was read from. */
  sha256?: string;
  text: string;
}

/** Keeps the labels the answer really uses. A passage that was offered but not cited is no source. */
export function citedLabels(answer: string, offered: Record<string, string>): Record<string, string> {
  const used = new Set<string>();
  for (const group of answer.matchAll(/\[\s*[CG]\d+(?:\s*,\s*[CG]\d+)*\s*\]/g)) {
    for (const label of group[0].match(/[CG]\d+/g) ?? []) used.add(label);
  }
  return Object.fromEntries(Object.entries(offered).filter(([label]) => used.has(label)));
}

/** Scoped to the case asked about, so a citation can never name a passage from another file. */
export async function describeSources(
  caseId: string,
  citations: Record<string, string>,
  graph: { facts: string[]; files: (string | null)[] } = { facts: [], files: [] },
): Promise<AnswerSource[]> {
  const ids = Object.values(citations);
  if (ids.length === 0) return [];

  const chunks = await prisma.caseNarrativeEmbedding.findMany({
    where: { caseId, id: { in: ids } },
    select: { id: true, textSnippet: true, page: true, evidenceFileId: true },
  });
  const fileIds = [...chunks.map((c) => c.evidenceFileId), ...graph.files].flatMap((id) => (id ? [id] : []));
  const files = await prisma.evidenceFile.findMany({
    where: { caseId, id: { in: fileIds } },
    select: { id: true, originalFileName: true, sha256Hash: true, ...WHAT_FIELDS },
  });
  const fileOf = new Map(files.map((f) => [f.id, f]));
  const byId = new Map(chunks.map((c) => [c.id, c]));

  return Object.entries(citations).flatMap(([label, chunkId]): AnswerSource[] => {
    const fromChart = /^graph:(\d+)$/.exec(chunkId);
    if (fromChart) {
      const i = Number(fromChart[1]) - 1;
      const text = graph.facts[i];
      if (!text) return [];
      // A file of another case, or one that is gone, is not offered as something to open.
      const from = fileOf.get(graph.files[i] ?? '');
      return [{ label, chunkId, evidenceFileId: from?.id ?? null, fileName: from?.originalFileName ?? null, page: null, fir: from ? proofLabelOf(from) : null, text }];
    }
    const chunk = byId.get(chunkId);
    if (!chunk) return [];
    const file = chunk.evidenceFileId ? fileOf.get(chunk.evidenceFileId) : undefined;
    return [{
      label,
      chunkId,
      evidenceFileId: chunk.evidenceFileId,
      fileName: file?.originalFileName ?? null,
      page: hasSourcePages(file?.detectedMimeType) ? chunk.page : null,
      fir: file ? proofLabelOf(file) : null,
      sha256: file?.sha256Hash,
      text: chunk.textSnippet,
    }];
  });
}
