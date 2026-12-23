/**
 * Zone risk scoring service.
 *
 * Computes a severity-weighted, time-decayed risk score per H3 cell.
 *
 * Algorithm
 * ---------
 * 1. Group all Cases with lat/lng into H3 cells (optionally filtering by
 *    offenseType and/or a time window in days).
 * 2. Each case contributes:
 *      contribution = severityWeight(offenseType) × timeDecayFactor(ageInDays)
 * 3. Raw scores are normalised globally to [0, 1].
 * 4. Banded:
 *      GREEN  < 0.33
 *      AMBER  0.33 – 0.66
 *      RED    > 0.66
 *
 * Severity weights are intentionally simple until the specwriter adds an
 * explicit OffenseCategory enum — they fall back to 1.0 for unknown types.
 */
import type { RiskBand } from '../generated/prisma/client.js';
import { latLngToH3, DEFAULT_H3_RESOLUTION } from './h3-indexing.service.js';
import prisma from '../lib/db.js';
import { decoyIds, notDecoy } from '../dlp/tripwire-scope.js';

// ── Configuration ────────────────────────────────────────────────────────────

/** Half-life in days — older incidents contribute exponentially less. */
const HALF_LIFE_DAYS = 90;

/** Per-type severity weights. Extend as OffenseCategory gets codified. */
const SEVERITY_WEIGHTS: Record<string, number> = {
  MURDER: 5.0,
  RAPE: 5.0,
  KIDNAPPING: 4.0,
  ROBBERY: 3.5,
  ASSAULT: 3.0,
  THEFT: 2.0,
  FRAUD: 1.5,
  DEFAULT: 1.0,
};

/**
 * The weighted score at which a cell counts as full red: about five fresh thefts. A fixed
 * mark, so that one theft in a quiet area is not the darkest colour on the map.
 */
const FULL_SCORE = 10;

// ── Helpers ──────────────────────────────────────────────────────────────────

/** The offence type is typed by hand, so "Armed robbery" has to count as a robbery. */
export function severityOf(offenseType: string): number {
  const words = offenseType.toUpperCase().split(/[^A-Z]+/);
  const weights = words.map((word) => SEVERITY_WEIGHTS[word]).filter((w): w is number => w !== undefined);
  return weights.length > 0 ? Math.max(...weights) : SEVERITY_WEIGHTS['DEFAULT']!;
}

function timeDecay(ageInDays: number): number {
  // Exponential decay: score halves every HALF_LIFE_DAYS
  return Math.pow(0.5, ageInDays / HALF_LIFE_DAYS);
}

export function toRisk(rawScore: number): { riskScore: number; band: RiskBand } {
  // Four places, so a raw 3.3 is 0.33 and not 0.32999..., which would fall in the band below.
  const riskScore = Math.round(Math.min(rawScore / FULL_SCORE, 1) * 10_000) / 10_000;
  const band: RiskBand = riskScore > 0.66 ? 'RED' : riskScore >= 0.33 ? 'AMBER' : 'GREEN';
  return { riskScore, band };
}

// ── Public API ───────────────────────────────────────────────────────────────

/** How far back the map looks unless it is asked for another period. */
export const MAP_WINDOW_DAYS = 30;

export interface ZoneRiskScore {
  h3Index: string;
  offenseType: string | null;
  /** Null when the cell counts the cases of every station. */
  policeStationId: string | null;
  rawScore: number;
  riskScore: number;   // normalized 0–1
  band: RiskBand;
}

interface LocatedCase {
  latitude: number | null;
  longitude: number | null;
  offenseType: string;
  occurredAt: Date;
  policeStationId: string;
}

async function locatedCases(where: Record<string, unknown>, windowDays: number | undefined, now: Date): Promise<LocatedCase[]> {
  const since = windowDays ? { occurredAt: { gte: new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000) } } : {};
  return prisma.case.findMany({
    where: {
      latitude: { not: null },
      longitude: { not: null },
      ...notDecoy(await decoyIds('CASE')),
      ...since,
      ...where,
    } as any,
    select: { latitude: true, longitude: true, offenseType: true, occurredAt: true, policeStationId: true },
  });
}

/** One row for each cell and offence type, and one for the cell as a whole. */
function scoreCells(cases: LocatedCase[], policeStationId: string | null, now: Date): ZoneRiskScore[] {
  const cells = new Map<string, Map<string | null, number>>();
  for (const c of cases) {
    if (c.latitude == null || c.longitude == null) continue;
    const h3 = latLngToH3(c.latitude, c.longitude, DEFAULT_H3_RESOLUTION);
    const ageInDays = (now.getTime() - c.occurredAt.getTime()) / (1000 * 60 * 60 * 24);
    const contribution = severityOf(c.offenseType) * timeDecay(ageInDays);
    const types = cells.get(h3) ?? new Map<string | null, number>();
    cells.set(h3, types);
    for (const type of [c.offenseType, null]) types.set(type, (types.get(type) ?? 0) + contribution);
  }
  return [...cells].flatMap(([h3Index, types]) =>
    [...types].map(([offenseType, rawScore]) => ({ h3Index, offenseType, policeStationId, rawScore, ...toRisk(rawScore) })),
  );
}

/**
 * Scores worked out now, for one station, offence type or period.
 *
 * @param jurisdictionId     - If provided, only cases in this police station are scored.
 * @param offenseTypeFilter  - If provided, only this offense type is scored.
 * @param windowDays         - Only cases within the past N days are considered.
 */
export async function computeZoneRiskScores(
  jurisdictionId?: string,
  offenseTypeFilter?: string,
  windowDays?: number,
): Promise<ZoneRiskScore[]> {
  const now = new Date();
  const cases = await locatedCases(
    { ...(jurisdictionId ? { policeStationId: jurisdictionId } : {}), ...(offenseTypeFilter ? { offenseType: offenseTypeFilter } : {}) },
    windowDays,
    now,
  );
  return scoreCells(cases, jurisdictionId ?? null, now);
}

/** Everything the map can ask of the stored scores: all stations together, and each on its own. */
export async function computeMapScores(): Promise<ZoneRiskScore[]> {
  const now = new Date();
  const cases = await locatedCases({}, MAP_WINDOW_DAYS, now);
  const byStation = new Map<string, LocatedCase[]>();
  for (const c of cases) byStation.set(c.policeStationId, [...(byStation.get(c.policeStationId) ?? []), c]);
  return [
    ...scoreCells(cases, null, now),
    ...[...byStation].flatMap(([stationId, own]) => scoreCells(own, stationId, now)),
  ];
}
