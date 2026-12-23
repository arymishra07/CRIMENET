/** Finds passages of a case by the words of a question. It asks no model, so it also works where none may be asked. */
import prisma from '../lib/db.js';
import { dropDecoys } from '../dlp/tripwire-scope.js';
import type { RetrievedChunk } from './retriever.js';

const MOST_WORDS = 12;

/** Words that ask, and say nothing about what is looked for: English, Hindi, and Hindi in Latin letters. */
const ASKING = new Set(
  `about all and any anything are been between can case cases could describe detail details did does everything explain file files find fir for
  from get give had happen happened has have how info information into list main many may much please say said says shall should show some
  summarise summarize summary tell than that the their them then there these they this those was were what when where which who whom whose
  why will with would you your
  aur baare bare batao bataiye bataye bhi dikhao hai hain hua hui iska iske iski kab kaha kahan kahaan kaise kaun kitna kitne kon kya kyu kyun
  mein mera mujhe raha rahe tha thi uska uske uski woh yeh
  इस उस और का की के को क्या क्यों कब कहाँ कहां कितना कितने कैसे केस कौन था थी थे ने पर बताइए बताओ बारे मामला मामले में यह वह से हुआ हुई है हैं`.split(/\s+/),
);

/** A plural also finds the singular; the other way round it is a part of the longer word anyway. */
const stem = (word: string) => (/^[a-z]{4,}[^s]s$/.test(word) ? word.slice(0, -1) : word);

export function searchWords(question: string): string[] {
  const words = question.normalize('NFC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const telling = words.filter((word) => !ASKING.has(word) && word.length >= (/^[a-z0-9]+$/.test(word) ? 3 : 2));
  return [...new Set(telling.map(stem))].slice(0, MOST_WORDS);
}

/** The passages with the most of these words come first; among equals, those with the rarer ones. */
export async function findByWords(caseId: string, words: string[], limit: number): Promise<RetrievedChunk[]> {
  if (words.length === 0) return [];
  const found = await prisma.$queryRaw<Array<{ id: string; text: string; evidenceFileId: string | null }>>`
    WITH hit AS (
      SELECT c.id, w.word FROM case_narrative_embedding c
      JOIN unnest(${words}::text[]) AS w(word) ON c."textSnippet" ILIKE '%' || w.word || '%'
      WHERE c."caseId" = ${caseId}
    ), spread AS (SELECT word, count(*) AS passages FROM hit GROUP BY word)
    SELECT c.id, c."textSnippet" AS text, c."evidenceFileId"
    FROM hit JOIN spread USING (word) JOIN case_narrative_embedding c ON c.id = hit.id
    GROUP BY c.id
    ORDER BY count(*) DESC, sum(1.0 / spread.passages) DESC, c."evidenceFileId", c."chunkIndex"
    LIMIT ${limit * 2}`;
  return (await dropDecoys('EVIDENCE_FILE', found, ({ evidenceFileId }) => evidenceFileId)).slice(0, limit)
    .map(({ id, text, evidenceFileId }) => ({ chunkId: id, text, metadata: { chunkId: id, evidenceFileId }, score: 1 }));
}
