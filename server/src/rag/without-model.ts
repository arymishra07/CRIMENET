/**
 * The assistant where no model may be asked, or where it does not reply. It shows what the files of the case say, word
 * for word and with their place, or what the case record says. It writes no conclusion, and says why there is none.
 */
import { dropDecoys } from '../dlp/tripwire-scope.js';
import { kindOf, KIND_FIELDS } from '../evidence/what-file-is.js';
import prisma from '../lib/db.js';
import type { NoModel } from '../lib/llm-harness.js';
import { hasTimeOfDay } from '../utils/ist.js';
import { endWithFirNote, markFirFacts } from './fir-passages.js';
import { collectGraphFacts } from './graph-facts.js';
import { describeSources } from './sources.js';
import type { RagGraphState } from './state.js';
import { endWithUnreadNote } from './unread-note.js';
import { findByWords, searchWords } from './word-search.js';

const MOST_PASSAGES = 6;
const MOST_PEOPLE = 10;
const EXCERPT = 320;
const ACCOUNT = 900;

const WHY: Record<NoModel, string> = {
  NOT_SET_UP: 'No AI model is connected to this site, so this is not a written answer.',
  STAYS_INSIDE: 'The text of this case may not leave the network, so no AI model was asked and this is not a written answer.',
  NO_REPLY: 'The AI model did not reply, so this is not a written answer.',
  FILES_FIRST: 'This is what the case itself says. It is not a written answer: the AI model is asked only when the files hold nothing.',
};

/** On one line, and without anything that would look like a source of this answer. */
const plain = (text: string) => text.replace(/\[(\s*[CG]\d+(?:\s*,\s*[CG]\d+)*\s*)\]/g, '($1)').replace(/\s+/g, ' ').trim();

/** The part around the first word that was looked for, cut between words. */
function excerpt(text: string, words: string[]): string {
  const line = plain(text);
  if (line.length <= EXCERPT) return line;
  const places = words.map((word) => line.toLowerCase().indexOf(word)).filter((place) => place >= 0);
  const from = Math.min(Math.max(0, Math.min(...places, line.length) - 80), line.length - EXCERPT);
  const start = from === 0 ? 0 : line.indexOf(' ', from) + 1;
  const end = start + EXCERPT >= line.length ? line.length : line.lastIndexOf(' ', start + EXCERPT);
  return `${start > 0 ? '... ' : ''}${line.slice(start, end > start ? end : start + EXCERPT)}${end < line.length ? ' ...' : ''}`;
}

const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' });
const dayAndTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const when = (instant: Date) => (hasTimeOfDay(instant) ? dayAndTime : day).format(instant);

async function caseRecord(caseId: string): Promise<string> {
  const [found, files] = await Promise.all([
    prisma.case.findUniqueOrThrow({
      where: { id: caseId },
      select: {
        firNumber: true, firYear: true, offenseType: true, status: true, narrative: true, occurredAt: true, registeredAt: true,
        policeStation: { select: { name: true } },
        offenceSections: { select: { offenceSection: { select: { code: true, title: true } } } },
        personLinks: { select: { role: true, person: { select: { id: true, fullName: true, aliases: true } } }, orderBy: { addedAt: 'asc' } },
      },
    }),
    prisma.evidenceFile.findMany({ where: { caseId, isTripwire: false }, select: { id: true, ...KIND_FIELDS } }),
  ]);

  const people = new Map<string, { name: string; roles: string[] }>();
  for (const { role, person } of await dropDecoys('PERSON', found.personLinks, ({ person: { id } }) => id)) {
    const known = people.get(person.id) ?? { name: person.fullName ?? person.aliases[0] ?? 'Name not known', roles: [] };
    people.set(person.id, { ...known, roles: [...known.roles, role.toLowerCase().replaceAll('_', ' ')] });
  }
  const named = [...people.values()].slice(0, MOST_PEOPLE).map(({ name, roles }) => `${name} (${roles.join(', ')})`);
  const more = people.size > named.length ? ` and ${people.size - named.length} more` : '';
  const firs = files.filter((file) => kindOf(file) !== 'EVIDENCE').length;
  const sections = found.offenceSections.map(({ offenceSection: { code, title } }) => `${code} ${title}`);
  const account = plain(found.narrative);

  return [
    `FIR ${found.firNumber}/${found.firYear}, ${found.policeStation.name}`,
    `Offence: ${sections.join('; ') || found.offenseType}`,
    `Happened: ${when(found.occurredAt)}. Registered: ${when(found.registeredAt)} (IST)`,
    `Status: ${found.status.toLowerCase().replaceAll('_', ' ')}`,
    `People on record: ${named.length ? `${named.join('; ')}${more}` : 'none yet'}`,
    `Files: ${files.length === 0 ? 'none yet' : `${files.length} ${files.length === 1 ? 'file' : 'files'}: ${firs} FIR, ${files.length - firs} other`}`,
    ...(account ? [`Account on the case record: ${account.length > ACCOUNT ? `${account.slice(0, account.lastIndexOf(' ', ACCOUNT))} ...` : account}`] : []),
  ].join('\n');
}

/** A question about the whole case is answered by its record; any other needs a passage. */
export async function filesHoldAnswer(caseId: string, question: string): Promise<boolean> {
  const words = searchWords(question);
  return words.length === 0 || (await findByWords(caseId, words, 1)).length > 0;
}

export async function answerFromFiles(state: RagGraphState): Promise<Partial<RagGraphState>> {
  const { caseId, question } = state;
  const words = searchWords(question);
  const people = (state.extractedEntities ?? []).flatMap(({ personId }) => (typeof personId === 'string' ? [personId] : []));
  const [passages, facts] = await Promise.all([
    findByWords(caseId, words, MOST_PASSAGES),
    collectGraphFacts(caseId, question, people).then((all) => markFirFacts(caseId, all)),
  ]);

  const graph = { facts: facts.map(({ text }) => text), files: facts.map(({ evidenceFileId }) => evidenceFileId) };
  const citations = Object.fromEntries([
    ...passages.map(({ chunkId }, i) => [`C${i + 1}`, chunkId]),
    ...facts.map((_, i) => [`G${i + 1}`, `graph:${i + 1}`]),
  ]) as Record<string, string>;
  const sources = await describeSources(caseId, citations, graph);

  const quoted = sources.filter(({ label }) => label.startsWith('C')).map(({ label, fileName, page, fir, text }) => {
    const place = [fileName ?? 'Case record', ...(page === null ? [] : [`page ${page}`]), ...(fir ? [fir] : [])].join(', ');
    return `[${label}] ${place}: "${excerpt(text, words)}"`;
  });
  const linked = graph.facts.map((text, i) => `[G${i + 1}] ${plain(text)}`);

  const parts = [WHY[state.withoutModel ?? 'NOT_SET_UP']];
  if (quoted.length) parts.push('These passages of the case files hold words of your question:', ...quoted);
  if (linked.length) parts.push('The link chart holds:', linked.join('\n'));
  if (!quoted.length && !linked.length) {
    parts.push(words.length ? 'No file of this case holds the words of your question. The case record says:' : 'The case record says:', await caseRecord(caseId));
  }

  const answer = await endWithUnreadNote(caseId, endWithFirNote(parts.join('\n\n'), sources));
  return { results: [{ answer, citations }], graphFacts: graph.facts, graphFiles: graph.files };
}
