import { z } from 'zod';
import type { RecordSource } from '../cdr/cdr.schemas.js';
import { TransactionMode } from '../generated/prisma/enums.js';
import { entityId } from '../validations/id.js';

const filters = {
  accountId: entityId.optional(),
  /** The account at the other end. Needs `accountId`. */
  otherId: entityId.optional(),
  /** Of `accountId`: only what went out, or only what came in. */
  way: z.enum(['in', 'out']).optional(),
  mode: z.enum(TransactionMode).optional(),
  from: z.coerce.date().optional(),
  /** The first moment that is no longer wanted. */
  to: z.coerce.date().optional(),
  min: z.coerce.number().min(0).optional(),
  max: z.coerce.number().min(0).optional(),
  /** Looked for in the other party, the narration and the reference. */
  text: z.string().trim().min(1).max(100).optional(),
  sort: z.enum(['time', 'amount']).default('time'),
  order: z.enum(['asc', 'desc']).default('desc'),
};

export const TransferFilterSchema = z.object(filters);
export type TransferFilter = z.infer<typeof TransferFilterSchema>;

export const TransferListQuerySchema = z.object({
  ...filters,
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type TransferListQuery = z.infer<typeof TransferListQuerySchema>;

/** `id` is null for an account that is not named. */
export interface TransferSide {
  id: string | null;
  label: string;
  bank: string | null;
}

export interface TransferRow {
  id: string;
  at: Date;
  /** False: the statement gives only the date, so nothing can be said about the hour. */
  hasTime: boolean;
  /** Null: the statement does not give the account at this end. */
  from: TransferSide | null;
  to: TransferSide | null;
  otherParty: string | null;
  amount: number;
  currency: string;
  mode: TransactionMode;
  narration: string | null;
  reference: string | null;
  source: RecordSource;
}

export interface TransferList {
  rows: TransferRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CaseAccount {
  id: string;
  label: string;
  bank: string | null;
  transfers: number;
  moneyIn: number;
  moneyOut: number;
  firstAt: Date;
  lastAt: Date;
  protected: boolean;
}
