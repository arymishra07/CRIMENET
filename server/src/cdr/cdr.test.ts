import { describe, it, expect, beforeEach, mock } from 'bun:test';
import { commonNumbers } from './common-numbers.service.js';
import { topContacts } from './top-contacts.service.js';
import { imeiImsiMap } from './imei-imsi.service.js';
import { towerDump } from './tower-dump.service.js';
import { locationTrail } from './location-trail.service.js';
import { burstDetection } from './burst-sql.service.js';

// We mock the cdrQuery function since it wraps prisma.$queryRawUnsafe
// This allows us to unit test the service logic without needing a full DB setup
// We mock it to just return our fixture data.
const mockCdrQuery = mock();

mock.module('./cdr.db.js', () => ({
  cdrQuery: mockCdrQuery,
  dateRangeClause: (column: string, start?: Date, end?: Date, idx: number = 1) => ({
    clause: start || end ? ' AND date_clause ' : '',
    args: [start, end].filter(Boolean),
    nextIdx: idx + (start ? 1 : 0) + (end ? 1 : 0),
  }),
}));

describe('CDR Analysis Services', () => {
  const caseId = 'case-123';

  beforeEach(() => {
    mockCdrQuery.mockReset();
  });

  it('commonNumbers should format response correctly', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        {
          number: '+919999999999',
          targetCount: 2,
          totalCalls: 5,
          firstContact: '2026-09-01T10:00:00Z',
          lastContact: '2026-09-02T10:00:00Z',
        },
      ],
      truncated: false,
    });

    const result = await commonNumbers(caseId, ['+918888888888', '+917777777777']);
    expect(result.rows).toHaveLength(1);
    expect(result.rows[0]?.number).toBe('+919999999999');
    expect(result.rows[0]?.targetCount).toBe(2);
  });

  it('topContacts should compute stats', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        {
          counterparty: '+919999999999',
          callCount: 10,
          totalDurationS: 500,
          nightCallRatio: 0.4,
          firstCall: '2026-09-01T10:00:00Z',
          lastCall: '2026-09-02T10:00:00Z',
        },
      ],
      truncated: false,
    });

    const result = await topContacts(caseId, '+918888888888');
    expect(result.rows[0]?.nightCallRatio).toBe(0.4);
    expect(result.rows[0]?.callCount).toBe(10);
  });

  it('imeiImsiMap should combine sim and handset swaps', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        { swapType: 'SIM_SWAP', imei: '1111', imsi: '2222', number: '123', firstSeen: '', lastSeen: '', overlapDays: 1 },
      ],
      truncated: false,
    });
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        { swapType: 'HANDSET_SWAP', imei: '3333', imsi: null, number: '123', firstSeen: '', lastSeen: '', overlapDays: 1 },
      ],
      truncated: false,
    });

    const result = await imeiImsiMap(caseId, '+918888888888');
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]?.swapType).toBe('SIM_SWAP');
    expect(result.rows[1]?.swapType).toBe('HANDSET_SWAP');
  });

  it('towerDump should include INFERENCE label', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        { number: '+91111', presenceCount: 5, firstSeen: '', lastSeen: '', towerIds: ['t1', 't2'] },
      ],
      truncated: false,
    });

    const result = await towerDump(caseId, ['t1', 't2'], { start: new Date(), end: new Date() });
    expect(result.rows[0]?.locationNote).toContain('INFERENCE');
  });

  it('locationTrail should assign DBSCAN clusters', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: [
        { cellId: 'c1', lac: 'l1', lat: 10.0, lng: 10.0, azimuth: 0, sector: 1, occurredAt: '2026-09-01T10:00:00Z' },
        { cellId: 'c2', lac: 'l1', lat: 10.0, lng: 10.0, azimuth: 0, sector: 2, occurredAt: '2026-09-01T10:05:00Z' },
        { cellId: 'c3', lac: 'l2', lat: 20.0, lng: 20.0, azimuth: 0, sector: 1, occurredAt: '2026-09-01T11:00:00Z' },
      ],
      truncated: false,
    });

    const result = await locationTrail(caseId, '+918888888888');
    expect(result.rows).toHaveLength(3);
    // First two should be clustered together because lat/lng is identical
    expect(result.rows[0]?.placeLabel).toBe(result.rows[1]?.placeLabel);
    expect(result.rows[2]?.placeLabel).not.toBe(result.rows[0]?.placeLabel);
    // Dwell times
    expect(result.rows[0]?.dwellMinutes).toBe(5); // 10:05 - 10:00
    expect(result.rows[1]?.dwellMinutes).toBe(55); // 11:00 - 10:05
  });

  it('burstDetection should return windows', async () => {
    mockCdrQuery.mockResolvedValueOnce({
      rows: Array.from({ length: 12 }, (_, i) => ({ ts: new Date(Date.UTC(2026, 8, 1, 10, i)) })),
      truncated: false,
    });

    const result = await burstDetection(caseId, '+918888888888');
    expect(result.rows).toEqual([
      { windowStart: '2026-09-01T10:00:00.000Z', windowEnd: '2026-09-01T10:11:00.000Z', callCount: 12 },
    ]);
  });
});
