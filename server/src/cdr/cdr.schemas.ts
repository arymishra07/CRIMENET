/**
 * CDR Zod schemas — request validation + exported TypeScript types.
 * These types are the authoritative shape for the OpenAPI pipeline (P23/P24).
 */
import { z } from 'zod';
import { normalisePhone } from '../importers/normalise-phone.js';

/** Numbers are stored as +91…, so a number typed with ten digits is rewritten the same way. */
const phoneTarget = z.string().min(1).transform((typed) => normalisePhone(typed) ?? typed);

// ── Shared ─────────────────────────────────────────────────────────────────

export const DateRangeSchema = z.object({
  start: z.coerce.date().optional(),
  end:   z.coerce.date().optional(),
}).refine(d => !d.start || !d.end || d.start <= d.end, {
  message: 'start must be ≤ end',
});
export type DateRange = z.infer<typeof DateRangeSchema>;

// ── Request schemas ─────────────────────────────────────────────────────────

export const CommonNumbersRequestSchema = z.object({
  targets:   z.array(phoneTarget).min(2).max(20),
  range:     DateRangeSchema.optional(),
});
export type CommonNumbersRequest = z.infer<typeof CommonNumbersRequestSchema>;

export const TopContactsRequestSchema = z.object({
  target: phoneTarget,
  range:  DateRangeSchema.optional(),
});
export type TopContactsRequest = z.infer<typeof TopContactsRequestSchema>;

export const FirstLastContactRequestSchema = z.object({
  target:       phoneTarget,
  counterparty: phoneTarget,
});
export type FirstLastContactRequest = z.infer<typeof FirstLastContactRequestSchema>;

export const ImeiImsiMapRequestSchema = z.object({
  target: phoneTarget,
});
export type ImeiImsiMapRequest = z.infer<typeof ImeiImsiMapRequestSchema>;

export const TowerDumpRequestSchema = z.object({
  towers: z.array(z.string().min(1)).min(1).max(10),
  window: z.object({
    start: z.coerce.date(),
    end:   z.coerce.date(),
  }).refine(w => w.start <= w.end, { message: 'start must be ≤ end' }),
});
export type TowerDumpRequest = z.infer<typeof TowerDumpRequestSchema>;

export const LocationTrailRequestSchema = z.object({
  target: phoneTarget,
  range:  DateRangeSchema.optional(),
});
export type LocationTrailRequest = z.infer<typeof LocationTrailRequestSchema>;

export const ConferenceCallsRequestSchema = z.object({
  /** Whose calls are looked at. Without it: every number of the case. */
  target:        phoneTarget.optional(),
  range:         DateRangeSchema.optional(),
  overlapSeconds: z.coerce.number().int().min(1).max(3600).default(60),
});
export type ConferenceCallsRequest = z.infer<typeof ConferenceCallsRequestSchema>;

export const FollowUpCallsRequestSchema = z.object({
  a:             phoneTarget,
  b:             phoneTarget,
  windowMinutes: z.coerce.number().int().min(1).max(1440).default(60),
});
export type FollowUpCallsRequest = z.infer<typeof FollowUpCallsRequestSchema>;

export const ActivityHeatmapRequestSchema = z.object({
  target: phoneTarget,
  range:  DateRangeSchema.optional(),
});
export type ActivityHeatmapRequest = z.infer<typeof ActivityHeatmapRequestSchema>;

export const BurstDetectionRequestSchema = z.object({
  target:        phoneTarget,
  windowMinutes: z.coerce.number().int().min(1).max(1440).default(60),
  threshold:     z.coerce.number().int().min(2).max(1000).default(10),
  range:         DateRangeSchema.optional(),
});
export type BurstDetectionRequest = z.infer<typeof BurstDetectionRequestSchema>;

export const RoamingPeriodsRequestSchema = z.object({
  target: phoneTarget,
  range:  DateRangeSchema.optional(),
});
export type RoamingPeriodsRequest = z.infer<typeof RoamingPeriodsRequestSchema>;

// ── Response types (exported for OpenAPI) ───────────────────────────────────

/** Where a line can be read again. `row` is null when the import did not write it down. */
export interface RecordSource {
  evidenceId: string | null;
  fileName:   string | null;
  row:        number | null;
}

export interface CaseNumberRow {
  number:    string;
  callCount: number;  // every record, messages included
  smsCount:  number;  // how many of them are messages
}

export interface CommonNumberRow {
  number:       string;
  targetCount:  number;   // how many of the supplied targets contacted this number
  totalCalls:   number;   // every record, messages included
  smsCount:     number;   // how many of them are messages
  firstContact: string;   // ISO 8601
  lastContact:  string;
}

export interface TopContactRow {
  counterparty:   string;
  callCount:      number; // every record, messages included
  smsCount:       number; // how many of them are messages
  callsMade:      number; // calls from the number to this one, without messages
  callsReceived:  number; // calls from this one to the number, without messages
  totalDurationS: number;
  nightCallRatio: number; // 0-1
  firstCall:      string;
  lastCall:       string;
}

export interface ImeiImsiRow {
  swapType:    'SIM_SWAP' | 'HANDSET_SWAP';
  imei:        string | null;
  imsi:        string | null;
  number:      string | null;
  firstSeen:   string;
  lastSeen:    string;
  overlapDays: number;
}

export interface TowerDumpRow {
  number:          string;
  presenceCount:   number;  // times seen at any of the requested towers
  towerIds:        string[]; // which towers
  firstSeen:       string;
  lastSeen:        string;
  locationNote:    string;  // always "COVERAGE AREA (INFERENCE) — not a point location"
}

export interface LocationTrailStep {
  cellId:        string | null;
  lac:           string | null;
  lat:           number | null;
  lng:           number | null;
  azimuth:       number | null;
  sector:        number | null;
  startTime:     string;
  dwellMinutes:  number; // minutes until the next record. It does not say that the phone stayed there.
  address:       string | null;
  source:        RecordSource;
  placeLabel:    string; // DBSCAN cluster label or "UNKNOWN"
  period:        'DAY' | 'NIGHT';
  locationNote:  string; // "COVERAGE AREA (INFERENCE)"
}

export interface ConferenceCallGroup {
  /** The number that made both calls. */
  actor:      string;
  anchorTime: string;
  /** Both calls, in the order they began. */
  calls:      Array<{ number: string; at: string; seconds: number | null; source: RecordSource }>;
  /** The second call began before the first had ended. Null: a length is not on record. */
  overlaps:   boolean | null;
  numbers:    string[];
  callCount:  number;
}

export interface FollowUpChain {
  a:         string;
  b:         string;
  c:         string;
  abCallAt:  string;
  bcCallAt:  string;
  gapMinutes: number;
  abSource:  RecordSource;
  bcSource:  RecordSource;
}

export interface ActivityHeatmapCell {
  hour:    number; // 0-23
  weekday: number; // 0=Sun … 6=Sat
  count:   number;
}

export interface BurstWindow {
  windowStart: string;
  windowEnd:   string;
  callCount:   number;
}

export interface RoamingPeriod {
  circle:    string;
  startTime: string;
  endTime:   string;
  callCount: number;
  smsCount:  number;
}
