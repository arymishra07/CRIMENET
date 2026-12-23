import { z } from 'zod';
import { normalisePhone } from '../importers/normalise-phone.js';
import type { RecordSource } from './cdr.schemas.js';

/** Numbers are stored as +91..., so a number typed with ten digits is rewritten the same way. */
const phone = z.string().trim().min(1).max(40).transform((typed) => normalisePhone(typed) ?? typed);

const filters = {
  number: phone.optional(),
  /** The other side of the call. Needs `number`. */
  other: phone.optional(),
  /** Of `number`: only the calls it made, or only those it got. */
  way: z.enum(['made', 'received']).optional(),
  kind: z.enum(['call', 'message', 'data']).optional(),
  from: z.coerce.date().optional(),
  /** The first moment that is no longer wanted. */
  to: z.coerce.date().optional(),
  /** The tower of the call. Needs `number`: who was at a tower is asked with a warrant. */
  cell: z.string().trim().min(1).max(60).optional(),
  circle: z.string().trim().min(1).max(60).optional(),
  /** 22:00 to 06:00 in India. */
  night: z.enum(['true', 'false']).transform((v) => v === 'true').optional(),
  sort: z.enum(['time', 'duration']).default('time'),
  order: z.enum(['asc', 'desc']).default('desc'),
};

export const CallFilterSchema = z.object(filters);
export type CallFilter = z.infer<typeof CallFilterSchema>;

export const CallListQuerySchema = z.object({
  ...filters,
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});
export type CallListQuery = z.infer<typeof CallListQuerySchema>;

export const DailyCallsRequestSchema = z.object({
  target: phone,
  range: z.object({ start: z.coerce.date().optional(), end: z.coerce.date().optional() }).optional(),
});

export interface CallListRow {
  id: string;
  at: Date;
  kind: 'call' | 'message' | 'data' | 'other';
  /** Null: the number belongs to a protected person and is not named. */
  caller: string | null;
  callee: string | null;
  seconds: number | null;
  /** Null as well when no number was asked for. */
  cellId: string | null;
  lac: string | null;
  imei: string | null;
  circle: string | null;
  source: RecordSource;
}

export interface CallList {
  rows: CallListRow[];
  total: number;
  page: number;
  pageSize: number;
}

export interface DayEnd {
  at: Date;
  /** Null: the number belongs to a protected person and is not named. */
  other: string | null;
  made: boolean;
  seconds: number | null;
  source: RecordSource;
}

export interface CallDay {
  /** 2012-07-10, a day in India */
  day: string;
  calls: number;
  first: DayEnd;
  last: DayEnd;
}

export interface CaseCell {
  cellId: string;
  lac: string | null;
  records: number;
  address: string | null;
  firstSeen: Date;
  lastSeen: Date;
}
