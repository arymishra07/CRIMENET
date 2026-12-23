/**
 * What the records say about a change: which account, or that nothing is known. A record names an account, an address,
 * a time and a program. It never says which person sat there, and this file never claims it.
 */
import type { Gap } from './gaps.js';

export const ATTRIBUTIONS = ['ACCOUNT_RECORDED', 'SEVERAL_ACCOUNTS', 'SHARED_ACCOUNT', 'NOT_RECORDED', 'RECORDS_MISSING'] as const;
export type Attribution = (typeof ATTRIBUTIONS)[number];

/** PERSONAL: made for one person. SHARED: a service, the owner's key, or the only account there is. UNLISTED: not in the list of accounts. */
export type Holder = 'PERSONAL' | 'SHARED' | 'UNLISTED';

/** One recorded act that could have changed the thing in question. */
export interface Act {
  seq: string;
  /** When it ended, and when it can have begun. */
  at: Date;
  from: Date;
  account: string | null;
  holder: Holder;
  address: string | null;
  program: string | null;
  operation: string;
  /** False: it touched the table or the folder, and the record does not say which row or file. */
  exact: boolean;
  /** It is only told, and never the answer: what it changed was written down elsewhere, or cannot be known. */
  doubtful?: boolean;
}

export interface Question {
  /** From the last time it was known to be good, null when it never was checked, to the time it was found changed. */
  window: { from: Date | null; to: Date };
  /** What the store says about when the bytes were last written. */
  changedAt: Date | null;
  acts: Act[];
  gaps: Gap[];
}

export interface Answer {
  attribution: Attribution;
  /** The acts behind that answer. */
  named: Act[];
  /** Acts in the same time that do not fit the moment of the change. */
  others: Act[];
  /** Times without records inside the window. */
  gaps: Gap[];
  /** False: the store gives a time from before the last good check, so somebody set the clock of the file back. */
  changedAtFits: boolean | null;
}

/** The store writes its times in whole seconds, and two machines never have quite the same time. */
const SLACK_MS = 2000;

const covers = (from: Date | null, to: Date, moment: Date) =>
  (from === null || moment.getTime() >= from.getTime() - SLACK_MS) && moment.getTime() <= to.getTime() + SLACK_MS;

export function attribute({ window, changedAt, acts, gaps }: Question): Answer {
  const start = window.from?.getTime() ?? -Infinity;
  const inWindow = acts.filter((act) => act.at.getTime() >= start - SLACK_MS && act.from.getTime() <= window.to.getTime() + SLACK_MS);
  const missing = gaps.filter((gap) => gap.to.getTime() >= start && gap.from.getTime() <= window.to.getTime());
  // Read late is not lost: the records of that time are there.
  const lost = missing.filter((gap) => gap.how !== 'LATE');
  const changedAtFits = changedAt ? covers(window.from, window.to, changedAt) : null;

  let named: Act[];
  let nothing: Attribution;
  if (changedAt && changedAtFits) {
    named = inWindow.filter((act) => covers(act.from, act.at, changedAt));
    nothing = lost.some((gap) => covers(gap.from, gap.to, changedAt)) ? 'RECORDS_MISSING' : 'NOT_RECORDED';
  } else {
    named = inWindow.some((act) => act.exact) ? inWindow.filter((act) => act.exact) : inWindow.filter((act) => !act.doubtful);
    nothing = lost.length > 0 ? 'RECORDS_MISSING' : 'NOT_RECORDED';
  }
  const answer = { named, others: inWindow.filter((act) => !named.includes(act)), gaps: missing, changedAtFits };
  const accounts = new Set(named.map((act) => act.account).filter((account) => account !== null));
  if (accounts.size === 0) return { ...answer, attribution: nothing };
  if (accounts.size > 1) return { ...answer, attribution: 'SEVERAL_ACCOUNTS' };
  return { ...answer, attribution: named.some((act) => act.account !== null && act.holder === 'SHARED') ? 'SHARED_ACCOUNT' : 'ACCOUNT_RECORDED' };
}

/** Two changes in one incident, the bytes and the row about them. When one of them is not known, the whole is not known. */
export function bothAnswers(file: Answer, row: Answer): Answer {
  const joined = {
    named: [...file.named, ...row.named], others: [...file.others, ...row.others], gaps: [...file.gaps, ...row.gaps.filter((gap) => !file.gaps.includes(gap))], changedAtFits: file.changedAtFits,
  };
  const both = [file.attribution, row.attribution];
  const unknown = both.includes('RECORDS_MISSING') ? 'RECORDS_MISSING' : both.includes('NOT_RECORDED') ? 'NOT_RECORDED' : null;
  if (unknown) return { ...joined, attribution: unknown };
  const accounts = new Set(joined.named.map((act) => act.account).filter((account) => account !== null));
  return { ...joined, attribution: accounts.size > 1 ? 'SEVERAL_ACCOUNTS' : file.attribution };
}
