export type SourceType = 'CDR' | 'BANK' | 'CCTV' | 'SOCIAL' | 'HUMAN_INTEL';

export interface ReliabilityFactors {
  sourceType: SourceType;
  corroborationCount: number;
  historicalAccuracy: number; // 0 to 1
}

/**
 * Calculates a confidence score (0 to 1) for a graph edge based on the reliability of its source.
 */
export function calculateSourceReliability(factors: ReliabilityFactors): number {
  let baseScore = 0.5;

  switch (factors.sourceType) {
    case 'BANK':
      baseScore = 0.95; // highly reliable
      break;
    case 'CDR':
      baseScore = 0.9;
      break;
    case 'CCTV':
      baseScore = 0.7; // subject to vision model errors
      break;
    case 'SOCIAL':
      baseScore = 0.4;
      break;
    case 'HUMAN_INTEL':
      baseScore = 0.3;
      break;
  }

  // Corroboration scales the score up
  const corroborationBonus = Math.min(factors.corroborationCount * 0.1, 0.3);
  
  // Historical accuracy of the source provider
  const accuracyWeight = factors.historicalAccuracy * 0.2;

  const finalScore = Math.min(baseScore + corroborationBonus + accuracyWeight, 1.0);
  return finalScore;
}

export function explainReliabilityScore(score: number, factors: ReliabilityFactors): string {
  const isCorroborated = factors.corroborationCount > 0;
  
  if (score < 0.5) {
    return `Low confidence (${(score*100).toFixed(0)}%). Sourced from ${factors.sourceType} with ${factors.corroborationCount} corroborations. Proceed with caution.`;
  }
  
  if (isCorroborated) {
    return `High confidence (${(score*100).toFixed(0)}%). Sourced from ${factors.sourceType} and corroborated across ${factors.corroborationCount} other records.`;
  }
  
  return `Moderate confidence (${(score*100).toFixed(0)}%). Sourced from ${factors.sourceType} with no independent corroboration yet.`;
}
