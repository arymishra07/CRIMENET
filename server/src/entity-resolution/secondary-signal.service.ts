/**
 * How likely two records are one person, from their names and from whatever else they share.
 *
 * The number only orders the matches an officer is shown. Nothing is merged on the strength of it.
 * The weights are judgement calls: they have not been measured against decided matches.
 */
import type { ResolutionMatchMethod, ResolutionTier } from '../generated/prisma/enums.js';
import { getFuzzyScore } from './fuzzy-match.service.js';
import { getIndianNameVariantScore } from './name-variant-match.service.js';
import { classifyConfidence } from './resolution-confidence.js';

export const TEXT_MATCH_THRESHOLDS = { high: 0.9, medium: 0.8 };
export const PHONETIC_SENTINEL_SCORE = 0.75;

/** "Ravi" and "Ravi Kumar": far too weak alone, so it counts only beside a shared number or face. */
const PART_OF_NAME_SCORE = 0.6;
/** Many people share a name, so the same name with nothing else in common stops short of HIGH. */
const SAME_NAME_SCORE = 0.85;

const BONUS = { phone: 0.15, account: 0.15, vehicle: 0.15, face: 0.15, dateOfBirth: 0.1, sharedCase: 0.1, nearby: 0.04 };
const MAX_BONUS = 0.3;
const DIFFERENT_BIRTH_DATE = 0.15;

export interface NameKeys {
  name: string;
  phoneticLat: string | null;
  phoneticIndic: string | null;
}

export interface Signals {
  sharedPhones: number;
  sharedAccounts: number;
  sharedVehicles: number;
  /** Null when either record has no date of birth. */
  sameDateOfBirth: boolean | null;
  caseOverlap: boolean;
  /** Their cases belong to one station, or happened close together. */
  nearby: boolean;
  /** Null when the faces were not compared, or do not resemble each other. */
  faceSimilarity: number | null;
}

/** Kept with the match. It counts what is shared and never quotes a number, plate or name. */
export type MatchExplanation = Signals & { fuzzyScore: number; finalScore: number };

export interface ScoredMatch {
  score: number;
  tier: ResolutionTier;
  method: ResolutionMatchMethod;
  explanation: MatchExplanation;
}

const words = (name: string) => name.toLowerCase().split(/[\s.]+/).filter(Boolean);

function partOf(a: string, b: string): boolean {
  const [short, long] = [words(a), words(b)].sort((x, y) => x.length - y.length) as [string[], string[]];
  return short.some((word) => word.length > 2) && short.every((word) => long.includes(word));
}

function nameScore(a: NameKeys, b: NameKeys, spelling: number): { base: number; method: 'FUZZY' | 'PHONETIC'; weak: boolean } | null {
  const { medium } = TEXT_MATCH_THRESHOLDS;
  if (spelling >= medium) {
    const base = medium + ((spelling - medium) / (1 - medium)) * (SAME_NAME_SCORE - medium);
    return { base, method: 'FUZZY', weak: false };
  }
  const soundsAlike =
    (!!a.phoneticLat && a.phoneticLat === b.phoneticLat) || (!!a.phoneticIndic && a.phoneticIndic === b.phoneticIndic);
  if (soundsAlike) return { base: PHONETIC_SENTINEL_SCORE, method: 'PHONETIC', weak: false };
  return partOf(a.name, b.name) ? { base: PART_OF_NAME_SCORE, method: 'FUZZY', weak: true } : null;
}

/** Null when the two should not be offered to an officer as the same person. */
export function scoreMatch(a: NameKeys, b: NameKeys, signals: Signals): ScoredMatch | null {
  const fuzzyScore = Math.max(getFuzzyScore(a.name, b.name), getIndianNameVariantScore(a.name, b.name));
  const named = nameScore(a, b, fuzzyScore);
  if (!named) return null;

  const identifying =
    (signals.sharedPhones > 0 ? BONUS.phone : 0) +
    (signals.sharedAccounts > 0 ? BONUS.account : 0) +
    (signals.sharedVehicles > 0 ? BONUS.vehicle : 0) +
    (signals.faceSimilarity !== null ? BONUS.face : 0);
  if (named.weak && identifying === 0) return null;

  const bonus = Math.min(
    identifying +
      (signals.sameDateOfBirth ? BONUS.dateOfBirth : 0) +
      (signals.caseOverlap ? BONUS.sharedCase : 0) +
      (signals.nearby ? BONUS.nearby : 0),
    MAX_BONUS,
  );
  const against = signals.sameDateOfBirth === false ? DIFFERENT_BIRTH_DATE : 0;
  // Rounded, so that 0.6 + 0.15 is 0.75 and the limits below mean what they say.
  const score = Math.round(Math.min(named.base + bonus - against, 1) * 10_000) / 10_000;
  if (score < PHONETIC_SENTINEL_SCORE) return null;

  return {
    score,
    tier: classifyConfidence(score, TEXT_MATCH_THRESHOLDS),
    method: bonus > 0 ? 'SECONDARY_SIGNAL' : named.method,
    explanation: { ...signals, fuzzyScore, finalScore: score },
  };
}
