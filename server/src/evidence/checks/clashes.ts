/**
 * The fixed table of clashes. Every check states what it answers to one of these questions. Two answers can only
 * contradict each other when the question and the thing it is about are the same: a signature that holds and a wrong
 * total answer different questions, and both can be true.
 */
import type { Rect } from '../../parsers/pdf/placed-text.js';
import type { FindingView } from '../../provenance/provenance.schemas.js';
import type { CheckPlace, ClashView, QUESTIONS } from './checks.schemas.js';
import { CLOCK_TOLERANCE } from '../times/time-gap.js';

export type Question = (typeof QUESTIONS)[number];
type Total = { amount: string; unit: string | null };

/** What can be answered to each question. */
interface Says {
  AS_SIGNED: 'UNCHANGED' | 'CHANGED';
  AS_RECEIVED: 'SAME' | 'OTHER';
  VALUE_AGREES: 'YES' | 'NO';
  TOTAL_OF_PAPER: Total;
  /** A value that a result uses, or one that text and picture do not both give. */
  PAGE_SAYS: { used: Rect | null } | { differs: Rect | null; oneOnly: boolean };
  /** The earliest moment the file can mean, and the moment an officer stated. */
  WHEN_MADE: { made: number } | { collected: number };
  /** A result names the file, or the file speaks for or against something in it. */
  MAY_BE_USED: 'NAMED' | 'SPEAKS' | 'LOCKED' | 'FIR';
  IS_FIR: 'YES' | 'NO';
}

export interface Side {
  /** Of this answer. The same two answers are one clash, whoever asks. */
  id: string;
  /** The file the answer is about. */
  file: string;
  check: string;
  text: string;
  read: string | null;
  place: CheckPlace;
  at: string | null;
  rule: { id: string; version: string } | null;
  /** Findings that take part. */
  results: string[];
  /** What the question is about, for the officer. */
  of?: string;
  /** An officer has explained it, in the record that this check keeps itself. */
  settled?: NonNullable<ClashView['answer']>;
}
export type Answer = { [Q in Question]: Side & { question: Q; about: string; says: Says[Q] } }[Question];

interface Row<S> { ask: string; why: string; contradict: (one: S, other: S) => boolean }

const overlap = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

export const CLASHES: { [Q in Question]: Row<Says[Q]> } = {
  // Two answers of the signature check: the signed bytes, and what was added after them.
  AS_SIGNED: {
    ask: 'Is this file as it was when it was signed?',
    why: 'A signature covers the bytes that were there when it was made. Something can be added behind them, and the signature still holds for its own part.',
    contradict: (one, other) => one === 'UNCHANGED' && other === 'CHANGED',
  },
  // The fingerprint recorded here, and the one the ledger holds.
  AS_RECEIVED: {
    ask: 'Is the stored file the one that was received?',
    why: 'The record of this server and the ledger are kept apart, so one of them can be changed without the other. The file alone cannot show which of the two is right.',
    contradict: (one, other) => one !== other,
  },
  // Two results of comparisons on the same value of the same file.
  VALUE_AGREES: {
    ask: 'Does this value agree with the other papers?',
    why: 'Each result compares this value with another paper, or with another reading of it. One of the papers can be wrong or altered, or a value can have been read wrongly.',
    contradict: (one, other) => one !== other,
  },
  // The search for copies, and the totals read from both files.
  TOTAL_OF_PAPER: {
    ask: 'What is the total of this paper?',
    why: 'The two files look like copies of one paper, so they should state one total. One of them can have been changed, a total can have been read wrongly, or they are two papers of one form.',
    contradict: (one, other) => one.amount !== other.amount || (one.unit !== null && other.unit !== null && one.unit !== other.unit),
  },
  // A result, and the comparison of the text in a PDF with the picture of its page.
  PAGE_SAYS: {
    ask: 'What does this page say?',
    why: 'The text inside the file and the picture of the page are read apart from each other. The text can have been changed without the picture, or the picture can have been read wrongly.',
    contradict: (one, other) => 'used' in one && 'differs' in other
      && (one.used && other.differs ? overlap(one.used, other.differs) : !other.oneOnly),
  },
  // A time inside the file, and what an officer stated.
  WHEN_MADE: {
    ask: 'Was this file already there, as it is, when it was collected?',
    why: 'Anybody can set the times inside a file, and a device can have a wrong clock. The stated time can be wrong too, or the file was saved again after it was collected.',
    contradict: (one, other) => 'made' in one && 'collected' in other && one.made > other.collected + CLOCK_TOLERANCE,
  },
  // A result, and what is now known of a file it names: the virus scan, or whether it is an FIR.
  MAY_BE_USED: {
    ask: 'May this result be used?',
    why: 'The result was made before this was known about the file.',
    contradict: (one, other) => (other === 'LOCKED' && (one === 'NAMED' || one === 'SPEAKS')) || (other === 'FIR' && one === 'SPEAKS'),
  },
  // What an officer said the file is, and the search for the printed form.
  IS_FIR: {
    ask: 'Is this file an FIR?',
    why: 'An FIR can be typed or written without the printed form, and a file can be put in the wrong place by mistake.',
    contradict: (one, other) => one !== other,
  },
};

const VERSIONS = ' The two results were made by two versions of the rule.';
export type Clash = Omit<ClashView, 'sides'> & { sides: [Side, Side]; files: string[] };

function clashOf(a: Answer, b: Answer): Clash | null {
  const row = CLASHES[a.question] as Row<unknown>;
  if (a.question !== b.question || a.about !== b.about || a.id === b.id) return null;
  if (!row.contradict(a.says, b.says) && !row.contradict(b.says, a.says)) return null;
  const twoVersions = a.rule && b.rule && a.rule.id === b.rule.id && a.rule.version !== b.rule.version;
  const settled = a.settled ?? b.settled ?? null;
  return {
    key: `${a.question}:${[a.id, b.id].sort().join(':')}`, kind: a.question, question: row.ask, of: a.of ?? b.of ?? null,
    sides: [a, b], files: [a.file, b.file], why: row.why + (twoVersions ? VERSIONS : ''),
    results: [...new Set([...a.results, ...b.results])], state: settled ? 'ANSWERED' : 'OPEN', answer: settled,
  };
}

/** Every pair of answers once. The order they come in changes nothing but which side stands first. */
export function clashesOf(answers: Answer[]): Clash[] {
  const found = new Map<string, Clash>();
  for (const [i, a] of answers.entries()) {
    for (const b of answers.slice(i + 1)) {
      const clash = clashOf(a, b);
      if (clash && !found.has(clash.key)) found.set(clash.key, clash);
    }
  }
  return [...found.values()].sort((a, b) => (a.key < b.key ? -1 : 1));
}

/** A clash is answered by the decision of an officer who had it in view. It is the record of that decision, nothing new. */
export function withDecisions(clashes: Clash[], findings: FindingView[]): Clash[] {
  return clashes.map((clash) => {
    for (const { id, reviews, decisionInForce } of findings) {
      const counts = clash.results.includes(id) && reviews.find(({ sequence }) => sequence === decisionInForce);
      if (counts && counts.decision === 'ACCEPTED' && counts.clashesSeen?.some(({ key }) => key === clash.key)) {
        return { ...clash, state: 'ANSWERED', answer: { by: counts.reviewer.name, at: counts.createdAt, reason: counts.reason } };
      }
    }
    return clash;
  });
}
