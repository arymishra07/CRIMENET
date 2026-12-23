/** The stored zone scores the map reads. They are worked out by the job in `inngest/zone-risk-recompute.ts`. */
import prisma from '../lib/db.js';
import type { ZoneRiskScore } from './zone-risk.service.js';

const EVERY = 'ALL';
/** Keeps one statement well inside Postgres's limit on bound values. */
const ROWS_PER_INSERT = 2000;

/** Makes the stored scores exactly these. Readers see the old set or the new one, never a mixture. */
export async function replaceZoneScores(scores: ZoneRiskScore[]): Promise<void> {
  const computedAt = new Date();
  const rows = scores.map(({ h3Index, offenseType, policeStationId, riskScore, band }) => ({
    h3Index,
    offenseType,
    offenseKey: offenseType ?? EVERY,
    stationKey: policeStationId ?? EVERY,
    riskScore,
    band,
    computedAt,
  }));
  const batches = Array.from({ length: Math.ceil(rows.length / ROWS_PER_INSERT) }, (_, i) =>
    rows.slice(i * ROWS_PER_INSERT, (i + 1) * ROWS_PER_INSERT),
  );
  await prisma.$transaction([
    prisma.crimeZoneScore.deleteMany({}),
    ...batches.map((data) => prisma.crimeZoneScore.createMany({ data })),
  ]);
}

/** Without an offence type or a station, the scores that count all of them. */
export async function getZoneScores(opts: { offenseType?: string; band?: 'GREEN' | 'AMBER' | 'RED'; policeStationId?: string }) {
  return prisma.crimeZoneScore.findMany({
    where: {
      offenseType: opts.offenseType ?? null,
      stationKey: opts.policeStationId ?? EVERY,
      ...(opts.band ? { band: opts.band } : {}),
    },
    orderBy: { riskScore: 'desc' },
    take: 5000,
    select: { h3Index: true, offenseType: true, riskScore: true, band: true, computedAt: true },
  });
}
