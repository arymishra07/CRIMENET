/**
 * All checks of each file beside each other, as the package carries them. Only the fixed sentences of the checks:
 * nothing that was read out of a file is repeated here. The same case, files and rules give the same text.
 */
import { basename } from 'node:path/posix';
import { checksOf } from '../evidence/checks/file-checks.service.js';
import type { CheckState } from '../evidence/checks/checks.schemas.js';
import type { Protection } from '../sensitive/protected-text.js';
import { cleaner } from './clean-text.js';
import { NOT_PACKAGED } from './export-findings.service.js';
import type { PlannedFile } from './package-plan.js';

interface Rule { id: string; version: string }
export interface PackagedFileChecks {
  file: string;
  sha256: string;
  headline: string;
  /** Checks that gave no result. */
  notRun: string[];
  clashes: Array<{
    question: string; state: 'OPEN' | 'ANSWERED'; why: string;
    sides: Array<{ check: string; text: string; file: string; page: number | null; at: string | null; rule: Rule | null }>;
    answer: { by: string; at: string; reason: string } | null;
  }>;
  checks: Array<{ name: string; state: CheckState; says: string; at: string | null; rule: Rule | null; findingId: string | null }>;
}
export interface PackagedChecks { about: string; files: PackagedFileChecks[] }

const ABOUT = 'Every check of a file with its own result. There is no score and no vote: a problem stays a problem, however many other checks found none. '
  + 'Where two checks contradict each other, both answers stand beside each other. A check that failed or did not finish says nothing about the file.';

export async function checksForExport(caseId: string, planned: PlannedFile[], protection: Protection): Promise<PackagedChecks> {
  const clean = cleaner(protection);
  const names = new Map(planned.map(({ file, path, name }) => [file.id, path ? basename(path) : name]));
  const files: PackagedFileChecks[] = [];
  for (const { file } of planned) {
    const { headline, clashes, checks } = await checksOf(caseId, file.id);
    files.push({
      file: names.get(file.id)!, sha256: file.sha256Hash, headline: headline.text, notRun: headline.notRun,
      clashes: clashes.map(({ question, state, why, sides, answer }) => ({
        question, state, why,
        // A clash can rest on a file that nobody asked for. It is said all the same, or one side alone would stand here.
        sides: sides.map(({ check, text, place, at, rule }) => ({ check, text, file: names.get(place.evidenceFileId) ?? NOT_PACKAGED, page: place.page, at, rule })),
        answer: answer && { ...answer, reason: clean(answer.reason) },
      })),
      checks: checks.map(({ name, state, says, at, rule, findingId }) => ({ name, state, says, at, rule, findingId })),
    });
  }
  return { about: ABOUT, files };
}
