import type { CentralityResult } from '../graph/analytics/centrality.service.js';
import type { CommunityMember } from '../graph/analytics/community.service.js';
import type { LinkPrediction } from '../graph/analytics/link-prediction.service.js';
import type { FrequencyAnomaly, TransactionAnomaly } from '../graph/anomaly/anomaly-detection.service.js';

export interface Explained<T> {
  data: T;
  explanation: string;
  algorithm: string;
  score: number | null;
  /** The files whose records went into it. */
  sourceEvidenceIds: string[];
}

/**
 * Generates human-readable, numerically-grounded explanations for centrality results.
 */
export function explainCentrality(result: CentralityResult): Explained<CentralityResult> {
  let explanation = '';
  const scoreFmt = result.score.toFixed(3);

  switch (result.algorithm) {
    case 'pagerank':
      explanation = `PageRank score of ${scoreFmt} indicates high overall influence based on the number and quality of inbound links.`;
      break;
    case 'degree':
      // Degree in GDS often maps to total direct connections
      explanation = `Degree centrality of ${scoreFmt} signifies this node is directly connected to ${Math.round(result.score)} other entities.`;
      break;
    case 'betweenness':
      explanation = `Betweenness score of ${scoreFmt}. This node acts as a critical bridge connecting different clusters in the network.`;
      break;
    default:
      explanation = `Centrality score of ${scoreFmt} via ${result.algorithm}.`;
  }

  return { data: result, explanation, algorithm: result.algorithm, score: result.score, sourceEvidenceIds: result.sourceEvidenceIds };
}

/**
 * Generates human-readable explanations for community detection results.
 */
export function explainCommunity(result: CommunityMember, communitySize: number): Explained<CommunityMember> {
  return {
    data: result,
    explanation: `Assigned to Community #${result.communityId} via the Louvain algorithm. This community contains ${communitySize} strongly connected members.`,
    algorithm: 'louvain',
    score: result.modularity,
    sourceEvidenceIds: result.sourceEvidenceIds,
  };
}

/**
 * Generates human-readable explanations for link prediction results.
 */
export function explainLinkPrediction(result: LinkPrediction): Explained<LinkPrediction> {
  const cn = result.commonNeighbors;
  const jaccard = result.jaccardScore.toFixed(2);
  const aa = result.adamicAdarScore.toFixed(2);

  return {
    data: result,
    explanation: `Predicted link based on ${cn} shared connections. Jaccard similarity is ${jaccard}, and Adamic-Adar score is ${aa}, from the people they share. It is a reason to look, not a recorded link.`,
    algorithm: 'jaccard_adamic_adar',
    score: result.jaccardScore,
    sourceEvidenceIds: result.sourceEvidenceIds,
  };
}

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

function reasons(result: { zScore: number | null; isIqrOutlier: boolean; method: string }): string {
  const found: string[] = [];
  if (result.zScore !== null && result.method !== 'iqr') found.push(`its z-score is ${result.zScore.toFixed(2)}`);
  if (result.isIqrOutlier) found.push('it is outside 1.5 times the interquartile range');
  return found.join(' and ');
}

export function explainTransactionAnomaly(result: TransactionAnomaly): Explained<TransactionAnomaly> {
  const against =
    result.comparedWith === 'account' ? 'the earlier transfers on the same account' : 'the other transfers on this case';
  return {
    data: result,
    explanation: `Transfer of ${rupees.format(result.amount)} stands out against ${against}: ${reasons(result)}.`,
    algorithm: result.method,
    score: result.zScore,
    sourceEvidenceIds: result.sourceEvidenceIds,
  };
}

export function explainFrequencyAnomaly(result: FrequencyAnomaly): Explained<FrequencyAnomaly> {
  return {
    data: result,
    explanation: `${result.count} transfers on one account on ${result.day}. It had ${result.usualPerDay.toFixed(1)} a day in the ${result.daysCompared} days before: ${reasons(result)}.`,
    algorithm: result.method,
    score: result.zScore,
    sourceEvidenceIds: result.sourceEvidenceIds,
  };
}
