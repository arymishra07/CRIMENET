import { z } from 'zod';
import type { RecordSource } from '../cdr/cdr.schemas.js';
import { entityId } from '../validations/id.js';
import { env } from '../env.js';

export const TrailSearchRequestSchema = z.object({
  fromAccountId: entityId,
  maxDepth: z.number().int().min(1).max(8).default(4),
  minAmount: z.number().min(0).optional(),
});
export type TrailSearchRequest = z.infer<typeof TrailSearchRequestSchema>;

export const MuleScoreRequestSchema = z.object({
  accountId: entityId,
  config: z.object({
    thresholdPassThrough: z.number().min(0).max(1).default(env.MULE_THRESHOLD_PASS_THROUGH),
    thresholdRoundAmount: z.number().min(0).max(1).default(env.MULE_THRESHOLD_ROUND_AMOUNT),
    thresholdNightRatio: z.number().min(0).max(1).default(env.MULE_THRESHOLD_NIGHT_RATIO),
    thresholdStructuringPct: z.number().min(0).max(1).default(env.MULE_THRESHOLD_STRUCTURING_PCT),
    structuringLimit: z.number().default(env.MULE_STRUCTURING_LIMIT),
    declaredIncome: z.number().min(0).optional(),
  }).default({
    thresholdPassThrough: env.MULE_THRESHOLD_PASS_THROUGH,
    thresholdRoundAmount: env.MULE_THRESHOLD_ROUND_AMOUNT,
    thresholdNightRatio: env.MULE_THRESHOLD_NIGHT_RATIO,
    thresholdStructuringPct: env.MULE_THRESHOLD_STRUCTURING_PCT,
    structuringLimit: env.MULE_STRUCTURING_LIMIT,
  }),
});
export type MuleScoreRequest = z.infer<typeof MuleScoreRequestSchema>;

export const WatchListRequestSchema = z.object({
  accountIds: z.array(entityId).min(1),
});
export type WatchListRequest = z.infer<typeof WatchListRequestSchema>;

export interface TrailHop {
  depth: number;
  transactionId: string;
  fromAccountId: string;
  toAccountId: string;
  amount: number;
  occurredAt: Date;
  sourceEvidenceIds: string[];
  source: RecordSource;
  isPassThrough?: boolean;
}

export interface MoneyTrail {
  destinationAccountId: string;
  totalAmount: number;
  hops: TrailHop[];
}

export interface MoneyTrails {
  trails: MoneyTrail[];
  /** There are more ways than were looked at. */
  truncated: boolean;
  /** How many transfers one way was followed at most. */
  steps: number;
}

export interface MuleFiredRule {
  rule: string;
  value: number;
  threshold: number;
  weight: number;
}

export interface MuleScore {
  score: number; // 0-100
  riskBand: 'LOW' | 'MEDIUM' | 'HIGH';
  firedRules: MuleFiredRule[];
}

export interface AccountWatchExport {
  csv: string;
  letterTemplate: string;
}
