/**
 * Keeps the stored map scores current: every six hours, because older cases count for less and
 * leave the window, and soon after a case is registered or moved. Map requests only read them.
 */
import { inngest } from './client.js';
import { indexMissingLocations } from '../geospatial/h3-indexing.service.js';
import { computeMapScores } from '../geospatial/zone-risk.service.js';
import { replaceZoneScores } from '../geospatial/zone-cache.repository.js';

export async function refreshZoneScores(): Promise<{ rows: number }> {
  const scores = await computeMapScores();
  await replaceZoneScores(scores);
  return { rows: scores.length };
}

export const zoneRiskRecompute = inngest.createFunction(
  {
    id: 'zone-risk-recompute',
    name: 'Zone Risk Recompute (scheduled)',
    retries: 2,
    triggers: [{ cron: '0 */6 * * *' }],
  },
  async ({ step }: { step: any }) => {
    const locationsIndexed = await step.run('index-missing-locations', () => indexMissingLocations());
    return { locationsIndexed, ...(await step.run('refresh-scores', refreshZoneScores)) };
  },
);

export const zoneRiskRefresh = inngest.createFunction(
  {
    id: 'zone-risk-refresh',
    name: 'Zone Risk Refresh (after a case changes)',
    retries: 2,
    // Many cases registered together are one refresh.
    debounce: { period: '10s', timeout: '2m' },
    triggers: [{ event: 'map.zones.refresh' }],
  },
  async ({ step }: { step: any }) => step.run('refresh-scores', refreshZoneScores),
);
