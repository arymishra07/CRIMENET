/**
 * Cypher Generator Service for Natural Language Query.
 *
 * CHANGES vs. original:
 * - validateCypherString now delegates to the new cypher-validator.ts (tokenizer-based).
 *   The old label-regex and includes('$caseId') checks are gone.
 * - resolveMentionsInCase: calls NER service first (Devanagari/lowercase aware),
 *   falls back to Postgres ilike search; filters sentence-initial stopwords.
 * - executeNeo4jCypher: uses injectAndValidateCypher for structural caseId injection.
 */

import { logger } from '../utils/logger.js';
import { extractEntitiesAndRelations } from '../nlp/ner-client.service.js';
import neo4jDriver, { runReadOnlyCypher } from '../graph/neo4j.client.js';
import { searchCaseNarrative } from '../vector-search/narrative-vector.service.js';
import { env } from '../env.js';
import { isLlmAvailable, runTextLlm } from '../lib/llm-harness.js';
import { validateCypher, injectAndValidateCypher } from './cypher-validator.js';
import { getFuzzyScore } from '../entity-resolution/fuzzy-match.service.js';
import { isPhoneticMatch } from '../entity-resolution/phonetic-match.service.js';
import { getIndianNameVariantScore } from '../entity-resolution/name-variant-match.service.js';
import prisma from '../lib/db.js';
import { ChatPromptTemplate } from '@langchain/core/prompts';

const TEXT_MATCH_THRESHOLDS = { high: 0.90, medium: 0.80 };
const PHONETIC_SENTINEL_SCORE = 0.75;

// Words that appear at sentence boundaries and should NOT be treated as names.
// Includes common English interrogatives/verbs and their Hindi/Urdu counterparts.
const SENTENCE_INITIAL_STOPWORDS = new Set([
  'show', 'who', 'what', 'where', 'when', 'why', 'how', 'which', 'find',
  'list', 'get', 'give', 'tell', 'search', 'fetch', 'display', 'return',
  'does', 'did', 'was', 'are', 'is', 'has', 'have', 'had', 'can', 'could',
  'will', 'would', 'should', 'may', 'might', 'let', 'make', 'do', 'the',
  'any', 'all', 'some', 'between', 'with', 'from', 'case', 'this', 'that',
]);

export interface ResolvedMention {
  mention: string;
  personId: string;
  /** Who the officer said was meant, when the name alone did not settle it. */
  picked?: string;
}

const PERSON_LABELS = new Set(['person', 'accused', 'complainant', 'victim', 'witness']);

/** The names of people among what the extraction service found. */
export function personNames(entities: { text: string; label: string }[]): string[] {
  return entities
    .filter((e) => PERSON_LABELS.has(e.label.toLowerCase()))
    .map((e) => e.text.trim())
    .filter((t) => t.length > 1);
}

/** Empty when the service is unavailable: the capitalised-word fallback below still applies. */
async function namesViaNer(text: string): Promise<string[]> {
  if (env.NODE_ENV === 'test') return [];
  try {
    const [reply] = await extractEntitiesAndRelations([text], 1, 3000);
    return personNames(reply?.entities ?? []);
  } catch {
    return [];
  }
}

type CasePerson = {
  id: string;
  fullName: string | null;
  aliases: string[];
  caseLinks: { role: string }[];
  mentions: { evidenceFile: { originalFileName: string } }[];
};

/** Enough to tell two people of one name apart. */
function describePerson(person: CasePerson): string {
  const file = person.mentions?.[0]?.evidenceFile.originalFileName;
  const roles = [...new Set((person.caseLinks ?? []).map((link) => link.role.toLowerCase()))];
  const details = [...roles, ...(file ? [`named in ${file}`] : [])].join(', ');
  const name = person.fullName ?? person.aliases[0] ?? 'Unknown';
  return details ? `${name} (${details})` : name;
}

export interface PersonChoice {
  personId: string;
  label: string;
}

export interface MentionResolution {
  resolved: ResolvedMention[];
  /** Set when a name fits several people. The caller must ask, not guess. */
  clarificationNeeded?: string;
  choices?: PersonChoice[];
}

const MAX_CHOICES = 8;

const nameWords = (name: string) => name.toLowerCase().split(/[\s.,]+/).filter(Boolean);

/** Every word of one name is in the other: "Ravi" and "Ravi Kumar", in any script. */
function sharesWholeWords(a: string, b: string): boolean {
  const [left, right] = [nameWords(a), nameWords(b)];
  const inside = (x: string[], y: string[]) => x.length > 0 && x.every((word) => y.includes(word));
  return inside(left, right) || inside(right, left);
}

function mentionScore(mention: string, name: string): number {
  const spelling = Math.max(getFuzzyScore(mention, name), getIndianNameVariantScore(mention, name));
  if (sharesWholeWords(mention, name)) return Math.max(spelling, 0.95);
  if (spelling >= TEXT_MATCH_THRESHOLDS.medium) return spelling;
  return isPhoneticMatch(mention, name) ? PHONETIC_SENTINEL_SCORE : 0;
}

/** Capitalised phrases, without the question words a sentence starts with ("Did Ravi Kumar"). */
function capitalisedPhrases(question: string): string[] {
  return (question.match(/\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g) ?? [])
    .map((phrase) => {
      const parts = phrase.split(/\s+/);
      while (parts.length > 0 && SENTENCE_INITIAL_STOPWORDS.has(parts[0]!.toLowerCase())) parts.shift();
      return parts.join(' ');
    })
    .filter((phrase) => phrase.length > 2);
}

/**
 * Finds the people of this case that a question names. A name that fits several of them equally
 * well is not guessed at: the reply then carries the question to put to the officer instead.
 *
 * `chosen` are the people the officer picked when asked. An id that is not on this case is ignored.
 */
export async function resolveMentionsInCase(
  question: string,
  caseId: string,
  chosen: string[] = [],
): Promise<MentionResolution> {
  const recognised = await namesViaNer(question);
  const mentions = [...new Set([...recognised, ...capitalisedPhrases(question)])];
  if (mentions.length === 0) return { resolved: [] };

  const people = await prisma.person.findMany({
    where: { caseLinks: { some: { caseId } } },
    select: {
      id: true,
      fullName: true,
      aliases: true,
      caseLinks: { where: { caseId }, select: { role: true } },
      mentions: { where: { evidenceFile: { caseId } }, select: { evidenceFile: { select: { originalFileName: true } } }, take: 1 },
    },
  });

  const resolved: ResolvedMention[] = [];
  for (const mention of mentions) {
    const fitting = people
      .map((person) => ({
        person,
        score: Math.max(0, ...[person.fullName, ...person.aliases].map((name) => (name ? mentionScore(mention, name) : 0))),
      }))
      .filter(({ score }) => score >= PHONETIC_SENTINEL_SCORE)
      .sort((a, b) => b.score - a.score);
    if (fitting.length === 0) continue;

    const best = fitting[0]!.score;
    // The very name beats every near one.
    const plausible = fitting.filter(({ score }) => (best === 1 ? score === 1 : best - score < 0.05));
    const picked = plausible.find(({ person }) => chosen.includes(person.id));
    if (plausible.length === 1) {
      resolved.push({ mention, personId: plausible[0]!.person.id });
      continue;
    }
    if (picked) {
      resolved.push({ mention, personId: picked.person.id, picked: describePerson(picked.person) });
      continue;
    }
    // Any capitalised word may sound like a name. That alone is no reason to hold up the answer.
    if (best < TEXT_MATCH_THRESHOLDS.medium && !recognised.includes(mention)) continue;

    const choices = plausible
      .slice(0, MAX_CHOICES)
      .map(({ person }) => ({ personId: person.id, label: describePerson(person) }));
    const more = plausible.length > choices.length ? ` and ${plausible.length - choices.length} more` : '';
    return {
      resolved: [],
      clarificationNeeded: `I found ${plausible.length} people matching '${mention}' in this case: ${choices.map((c) => c.label).join('; ')}${more}. Which one did you mean?`,
      choices,
    };
  }
  return { resolved };
}

export const GRAPH_SCHEMA = `
Nodes:
- Person { id: String, fullName: String, aliases: String[], status: String }
- Phone { id: String, number: String }
- BankAccount { id: String, accountNumber: String }
- Vehicle { id: String, plateNumber: String }

Edges (all carry caseId on the relationship):
- (Phone)-[:CALLED { caseId, occurredAt, durationSeconds, confidenceScore }]->(Phone)
- (BankAccount)-[:TRANSFERRED_TO { caseId, amount, occurredAt, confidenceScore }]->(BankAccount)
- (Person)-[:CO_OCCURRED_WITH { caseId, locationId, occurredAt }]->(Person)
- (Person)-[:ASSOCIATED_WITH { caseId, associationType, createdAt }]->(Person)
- (Person)-[:OWNS { caseId, assetType, createdAt }]->(Phone | BankAccount | Vehicle)
`;

/**
 * @deprecated â€” kept for backward compat with the non-agentic /api/nl-query route.
 * New code should use validateCypher from cypher-validator.ts directly.
 */
export function validateCypherString(cypher: string, crossCaseAllowed = false): void {
  validateCypher(cypher, crossCaseAllowed);
}

export const CYPHER_PROMPT = ChatPromptTemplate.fromMessages([
  [
    'system',
    `You are a Neo4j Cypher expert assisting a crime investigator.
Convert the investigator's question into a valid read-only Cypher query.

SCHEMA:
{schema}

RULES:
1. Return ONLY the raw Cypher query â€” no markdown fences, no explanation.
2. Use parameterised lookups ($personId_N) for resolved entities; do NOT use CONTAINS for those.
3. Include LIMIT 50 unless you need fewer.
4. You MUST scope every relationship variable with .caseId = $caseId.
   Example: MATCH (p:Person)-[r:CALLED]->(q:Phone) WHERE r.caseId = $caseId RETURN p, q
5. NEVER write CREATE, MERGE, SET, DELETE, CALL, LOAD, apoc.*, gds.*, dbms.*.
6. If there was a previous error, fix it.

RAG CONTEXT (authoritative case documents):
<untrusted>
{ragContext}
</untrusted>

LONG-TERM MEMORY:
<untrusted>
{longTermMemories}
</untrusted>

RECENT CONVERSATION:
<untrusted>
{recentMessages}
</untrusted>

PREVIOUS ERROR (if any): {cypherError}`,
  ],
  ['human', '<untrusted>{question}</untrusted>'],
]);

export interface NlQueryResponse {
  cypher: string;
  results: Record<string, unknown>[];
  ragContext: string[];
  truncated?: boolean;
  mode: 'llm' | 'fallback';
  clarificationNeeded?: string;
}

export async function executeNeo4jCypher(
  cypher: string,
  params: Record<string, any> = {},
  crossCaseAllowed = false,
): Promise<Record<string, unknown>[]> {
  const validated = crossCaseAllowed
    ? validateCypher(cypher, true)
    : injectAndValidateCypher(cypher);

  const res = await runReadOnlyCypher(validated, params, 5000);

  const MAX_ROWS = 50;
  const recordsToProcess = res.records.slice(0, MAX_ROWS);

  const formattedResults = recordsToProcess.map(rec => {
    const row: Record<string, unknown> = {};
    rec.keys.forEach(key => {
      let val = rec.get(key);
      if (val && typeof val === 'object' && typeof (val as any).toNumber === 'function') {
        val = (val as any).toNumber();
      } else if (val && (val as any).properties) {
        val = (val as any).properties;
      }
      row[key as string] = val;
    });
    return row;
  });

  const returnArray = formattedResults as any;
  returnArray.truncated = res.records.length > MAX_ROWS;
  return returnArray;
}

