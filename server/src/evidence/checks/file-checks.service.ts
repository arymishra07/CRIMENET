/**
 * All checks of one file beside each other, from what is stored. It starts no check, calls no model and gives no score:
 * every check keeps its own result, and where two of them contradict each other that is said and left to an officer.
 */
import prisma from '../../lib/db.js';
import { findingsOnFiles } from '../../provenance/provenance-view.service.js';
import type { FindingView } from '../../provenance/provenance.schemas.js';
import { maskForCase } from '../../sensitive/protected-text.js';
import { AppError } from '../../types/app-error.js';
import { CHECKED_FILE, isLocked, type CheckedFile, type Entry, type OnFile } from './check-reader.js';
import { CHECKS } from './check-table.js';
import type { CheckPlace, ClashView, FileChecks } from './checks.schemas.js';
import { clashesOf, withDecisions, type Clash } from './clashes.js';
import { headlineOf } from './headline.js';
import { answersOfResults } from './results.js';

const NOTE = 'Each check answers one question of its own. A signature that holds and a total that is wrong can both be true: only answers to the same question can contradict each other.';

/** The files that a result of these rests on as well, and the possible copies of all of them. */
async function filesBeside(caseId: string, fileId: string): Promise<{ inResults: string[]; copies: string[] }> {
  const inputs = await prisma.checkRunInput.findMany({
    where: { caseId, run: { status: 'COMPLETED', findings: { some: {} }, inputs: { some: { evidenceVersionId: fileId } } } }, distinct: ['evidenceVersionId'], select: { evidenceVersionId: true },
  });
  const inResults = [...new Set([fileId, ...inputs.map(({ evidenceVersionId }) => evidenceVersionId)])];
  const links = await prisma.sourceRelationship.findMany({
    where: { caseId, kind: 'DUPLICATE_OF', OR: [{ fromVersionId: { in: inResults } }, { toVersionId: { in: inResults } }] }, select: { fromVersionId: true, toVersionId: true },
  });
  return { inResults, copies: links.flatMap(({ fromVersionId, toVersionId }) => [fromVersionId, toVersionId]) };
}

interface Known { files: Map<string, CheckedFile>; checks: Entry[]; clashes: Clash[] }

/** A result as it will count once it is accepted, whatever was decided on it before. */
const asAccepted = (finding: FindingView): FindingView =>
  ({ ...finding, decisionInForce: null, correctionState: finding.correctionState === 'WAITING' ? 'COUNTS' : finding.correctionState });

/** Null: the case has no such file. Nothing is masked yet. */
async function knownOf(caseId: string, fileId: string, accepting?: string): Promise<Known | null> {
  const own = await prisma.evidenceFile.findFirst({ where: { id: fileId, caseId }, select: { id: true } });
  if (!own) return null;
  const { inResults, copies } = await filesBeside(caseId, fileId);
  const all = [...new Set([...inResults, ...copies])];
  const [rows, { findings, failedChecks }] = await Promise.all([
    prisma.evidenceFile.findMany({ where: { caseId, id: { in: all } }, select: CHECKED_FILE }),
    findingsOnFiles(caseId, all),
  ]);
  const results: OnFile = { failedChecks, findings: findings.map((one) => (one.id === accepting ? asAccepted(one) : one)) };
  const files = new Map(rows.map((row) => [row.id, row]));
  const checks: Entry[] = [];
  const answers = answersOfResults(results.findings);
  for (const id of inResults) {
    const readers = id === fileId ? CHECKS : CHECKS.filter(({ forOthers }) => forOthers);
    // One after another in the order of the table, so that the list always reads the same.
    for (const said of await Promise.all(readers.map(({ read }) => read(files.get(id)!, results)))) {
      if (id === fileId) checks.push(...said.checks);
      answers.push(...(said.answers ?? []));
    }
  }
  return { files, checks, clashes: withDecisions(clashesOf(answers), findings).filter((clash) => clash.files.includes(fileId) || concerns(clash, checks)) };
}
const concerns = ({ results }: Clash, checks: Entry[]) => checks.some(({ findingId }) => findingId !== null && results.includes(findingId));

/** `accepting`: the result an officer is about to accept, so that the clashes it would take part in are among the answers. */
export async function checksOf(caseId: string, fileId: string, accepting?: string): Promise<FileChecks> {
  const known = await knownOf(caseId, fileId, accepting);
  if (!known) throw AppError.notFound(404, 'This file is not part of the case.');
  const { files, checks, clashes } = known;
  // What was read out of a file that is locked now stays out of every sentence.
  const isOpen = (id: string) => { const file = files.get(id); return file !== undefined && !isLocked(file); };
  const placed = <P extends CheckPlace>(place: P) => ({ ...place, fileName: files.get(place.evidenceFileId)?.originalFileName ?? null });
  const views = clashes.map(({ files: about, sides, ...clash }): ClashView => ({
    ...clash, of: about.every(isOpen) ? clash.of : null,
    sides: sides.map(({ check, text, read, place, at, rule }) => ({ check, text, read: isOpen(place.evidenceFileId) ? read : null, place: placed(place), at, rule })),
  })).sort((a, b) => Number(a.state === 'ANSWERED') - Number(b.state === 'ANSWERED'));
  return maskForCase(caseId, {
    headline: headlineOf({ checks, locked: isLocked(files.get(fileId)!), clashes: views.filter(({ state }) => state === 'OPEN').map(({ question }) => question) }),
    clashes: views,
    checks: checks.map((check) => ({ ...check, of: isOpen(fileId) ? check.of : null, place: placed(check.place) })),
    note: NOTE,
  });
}

/** The clashes a result takes part in once it is accepted. An officer who accepts it has to have them in view. */
export async function clashesOfFinding(caseId: string, findingId: string): Promise<Array<Pick<Clash, 'key' | 'question'>>> {
  // Any of its files will do: the others are beside it.
  const input = await prisma.checkRunInput.findFirst({ where: { caseId, run: { findings: { some: { id: findingId } } } }, orderBy: { evidenceVersionId: 'asc' }, select: { evidenceVersionId: true } });
  const known = input && await knownOf(caseId, input.evidenceVersionId, findingId);
  return (known?.clashes ?? []).filter(({ results }) => results.includes(findingId)).map(({ key, question }) => ({ key, question }));
}
