/**
 * Shared confidence-tier vocabulary for all identity-resolution pipelines in CrimeNet.
 *
 * Two independent resolution flows exist — text-based (fuzzy/phonetic name matching on the
 * Person table) and face-based (Pinecone cosine-similarity on FaceEmbedding vectors).  They
 * share the same three-tier mental model (HIGH / MEDIUM / LOW) but intentionally keep separate
 * numeric thresholds because the underlying score distributions are fundamentally different:
 *
 *   • Text (fuzzy) scores are Levenshtein-derived ratios in [0, 1] where 1 = identical string.
 *     Even a 0.80 fuzzy score is a strong signal — names rarely differ by more than a few
 *     characters in the same language variant.
 *
 *   • Face (embedding) scores are cosine similarities in [-1, 1], typically restricted to
 *     [0.5, 1.0] after Pinecone ANN filtering.  Distributions are wider and noisier because
 *     lighting, angle, and image quality all degrade the score continuously.  A 0.85 face score
 *     is roughly equivalent in confidence to a 0.90 text score, but trying to unify them into
 *     one number would be misleading.
 *
 * IMPORTANT — HIGH confidence does NOT mean "auto-merge."  Per the identity-resolution model
 * documented in docs/identity-resolution-model.md (adapted from the SIH research notes on
 * entity resolution), EVERY candidate — regardless of confidence tier — requires an
 * investigator's explicit confirm/reject action before it becomes an authoritative identity
 * link.  The tier exists purely for UI prioritization (show HIGH candidates at the top, surface
 * LOW candidates only on explicit request, etc.).
 */

/**
 * Sent with every score read from a file or worked out for a match (0.8 a form field, 0.5 running
 * text, 0.4 social media, and the match weights). None of them has been measured.
 */
export const SCORE_BASIS = 'RULE_OF_THUMB';

export type ConfidenceTier = 'HIGH' | 'MEDIUM' | 'LOW';

export interface ConfidenceThresholds {
  /** Scores >= this are HIGH confidence.  Still requires investigator review in this system —
   *  see docs/identity-resolution-model.md — this tier exists for UI prioritization, not
   *  auto-merge. */
  high: number;
  /** Scores >= this (and < high) are MEDIUM confidence — worth surfacing as a candidate.
   *  Scores below this are LOW confidence and should not be surfaced as a candidate at all. */
  medium: number;
}

/**
 * Maps a raw similarity score onto the three-tier vocabulary using the provided thresholds.
 *
 * @param score    Raw score from the matcher (fuzzy ratio or cosine similarity).
 * @param thresholds  Tier boundaries appropriate for the scoring distribution.
 * @returns The tier this score falls into.
 */
export function classifyConfidence(
  score: number,
  thresholds: ConfidenceThresholds,
): ConfidenceTier {
  if (score >= thresholds.high) return 'HIGH';
  if (score >= thresholds.medium) return 'MEDIUM';
  return 'LOW';
}
