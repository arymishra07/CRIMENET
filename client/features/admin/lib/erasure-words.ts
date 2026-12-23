import type { ErasurePlace, ErasureRequest } from '../api/erasure';

export const STATE: Record<ErasureRequest['state'], string> = {
  PENDING: 'Waiting for two approvals',
  APPROVED_PARTIAL: 'Waiting for the second approval',
  APPROVED_FULL: 'Approved, nothing counted yet',
  ON_HOLD: 'Stopped by a legal hold',
  INVENTORIED: 'Counted, ready to rehearse',
  REHEARSING: 'Rehearsal running',
  WAITING: 'Rehearsal broke off',
  RECONCILED: 'Rehearsed, checks by hand are left',
  REHEARSED: 'Rehearsal finished',
  REJECTED: 'Refused',
  WITHDRAWN: 'Withdrawn',
  COMPLETED: 'Marked as completed by an earlier version',
  FAILED: 'Failed in an earlier version',
};

type Progress = NonNullable<ErasurePlace['progress']>;
const PROGRESS: Record<Progress['state'], string> = {
  PLANNED: 'Not reached yet',
  CALLING: 'Asked, no answer written down',
  VERIFIED: 'Simulated, second reading agrees',
  NOT_VERIFIED: 'Not verified',
  FAILED: 'Failed',
  STAYS: 'Stays',
  BY_HAND: 'To be checked by hand',
  CHECKED_BY_HAND: 'Checked by hand',
};
const PROBLEM: Record<string, string> = {
  NO_ANSWER: 'the simulated store did not answer',
  STILL_THERE: 'the second reading still found something',
  NO_SECOND_READING: 'a second reading was not possible',
};

export function progressWords(progress: ErasurePlace['progress']): string {
  if (!progress) return 'Not rehearsed';
  const { state, problem, attempts } = progress;
  return `${PROGRESS[state]}${problem ? `: ${PROBLEM[problem] ?? 'unknown reason'}` : ''}${attempts > 1 ? ` (attempt ${attempts})` : ''}`;
}

export const STORES = [
  { id: 'DATABASE', label: 'Database' },
  { id: 'FILES', label: 'File store' },
  { id: 'GRAPH', label: 'Graph' },
  { id: 'VECTORS', label: 'Search vectors outside' },
] as const;

/** Nothing there, and nothing a person would have to look at. */
export const isEmpty = ({ goes, shared, stays, plan }: ErasurePlace) => goes === 0 && shared === 0 && stays === 0 && plan !== 'BY_HAND';
