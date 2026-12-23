/**
 * What the case chart says about the people a question names, as short statements the answer can
 * cite. Which queries run is decided here, not by the model, and every one is scoped to the case.
 */
import { centralityTop, commonContacts, getProfile, neighbors, pathBetween } from '../agent/tools/graph-tools.js';
import { dropDecoys } from '../dlp/tripwire-scope.js';

const MAX_PEOPLE = 3;
const MAX_FACTS = 30;
const ABOUT_CENTRALITY = /\b(key|central|main|most (connected|important|linked))\b/i;

export interface GraphFact {
  text: string;
  evidenceFileId: string | null;
}

const WORDS: Record<string, string> = {
  CALLED: 'called or was called by',
  CO_OCCURRED_WITH: 'appears in the same record as',
  ASSOCIATED_WITH: 'is recorded as associated with',
  FAMILY: 'is recorded as family of',
  MENTIONED_IN: 'is mentioned in',
  OWNS: 'is recorded as holding',
  TRANSFERRED_TO: 'has a money transfer with',
  TRANSACTS: 'has a money transfer with',
};
const words = (type: unknown) => WORDS[String(type)] ?? `is linked (${String(type).toLowerCase().replaceAll('_', ' ')}) to`;

export const graphTools = { centralityTop, commonContacts, getProfile, neighbors, pathBetween };

async function aboutPerson(caseId: string, personId: string, tools: typeof graphTools): Promise<GraphFact[]> {
  const profile = (await tools.getProfile({ personId }, caseId))[0] as
    | { person?: { fullName?: string | null }; assets?: { assetType?: string; label?: string | null }[] }
    | undefined;
  // Not a person of this case.
  if (!profile?.person) return [];
  const name = profile.person.fullName ?? 'An unidentified person';

  const owned = (profile.assets ?? [])
    .filter((asset) => asset.label)
    .map((asset) => ({ text: `${name} is recorded as holding the ${asset.assetType ?? 'item'} ${asset.label}.`, evidenceFileId: null }));
  const linked = (await tools.neighbors({ personId, depth: 1 }, caseId))
    .filter((row) => row.fullName && row.relType !== 'OWNS')
    .map((row) => ({
      text: `${name} ${words(row.relType)} ${String(row.fullName)}.`,
      evidenceFileId: row.sourceEvidenceId ? String(row.sourceEvidenceId) : null,
    }));
  return [...owned, ...linked];
}

async function between(caseId: string, a: string, b: string, tools: typeof graphTools): Promise<GraphFact[]> {
  const facts: GraphFact[] = [];
  const path = (await tools.pathBetween({ personAId: a, personBId: b }, caseId))[0] as
    | { names?: (string | null)[]; relTypes?: string[] }
    | undefined;
  if (path?.names?.length) {
    const chain = path.names.map((name, i) => (i === 0 ? '' : `, who ${words(path.relTypes?.[i - 1])} `) + (name ?? 'an unnamed record'));
    facts.push({ text: `Shortest chain of links on the chart: ${chain.join('')}.`, evidenceFileId: null });
  }
  const shared = await tools.commonContacts({ personAId: a, personBId: b }, caseId);
  if (shared.length > 0) {
    facts.push({ text: `Both are tied to: ${shared.map((row) => String(row.fullName)).join(', ')}.`, evidenceFileId: null });
  }
  return facts;
}

export async function collectGraphFacts(caseId: string, question: string, personIds: string[], tools = graphTools): Promise<GraphFact[]> {
  const people = (await dropDecoys('PERSON', [...new Set(personIds)], (id) => id)).slice(0, MAX_PEOPLE);

  if (people.length === 0) {
    if (!ABOUT_CENTRALITY.test(question)) return [];
    const top = (await tools.centralityTop({ limit: 5 }, caseId)) as { personId?: string; fullName?: string | null }[];
    const ranked = await dropDecoys('PERSON', top, (row) => row.personId);
    const names = ranked.map((row) => row.fullName).filter(Boolean);
    return names.length
      ? [{ text: `Most connected people on the case chart, in order: ${names.join(', ')}. Being well connected is not proof of a leading role.`, evidenceFileId: null }]
      : [];
  }

  const facts = people.length > 1 ? await between(caseId, people[0]!, people[1]!, tools) : [];
  for (const personId of people) facts.push(...(await aboutPerson(caseId, personId, tools)));
  return facts.slice(0, MAX_FACTS);
}
