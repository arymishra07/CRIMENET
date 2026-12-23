/** The time before upload as a report or an export states it: the same sentences the officers see, with protected names taken out. */
import type { TextMask } from '../../sensitive/protected-text.js';
import { timesOfFiles } from './times.service.js';

export interface ExportedTimes {
  /** Each says whose word it is: the file's, an officer's or this server's. */
  lines: string[];
  /** Empty: nothing is waiting for an explanation. */
  notExplained: string[];
  note: string;
}

const ORIGIN = { FILE: 'From the file', OFFICER: 'From an officer', SERVER: 'From this server' } as const;

export async function timesForExport(caseId: string, ids: string[], mask: TextMask): Promise<Map<string, ExportedTimes>> {
  const views = await timesOfFiles(caseId, ids);
  return new Map([...views].map(([id, { lines, mark, note }]) => [id, {
    lines: lines.map(({ origin, text }) => `${ORIGIN[origin]}: ${mask(text)}`), notExplained: mark.open.map(({ text }) => text), note,
  }]));
}
