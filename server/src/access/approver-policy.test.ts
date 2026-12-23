/**
 * Who may decide a file, and how many people it takes.
 */
import { describe, it, expect, vi, beforeEach } from 'bun:test';

const env = { EXCLUDE_REQUESTER_CHAIN: true };
vi.mock('../env.js', () => ({ env }));
vi.mock('../lib/db.js', () => ({
  default: {
    accessRequest: { findUniqueOrThrow: vi.fn() },
    securityAlert: { findFirst: vi.fn() },
    caseAssignment: { findMany: vi.fn() },
    user: { findMany: vi.fn(), findUnique: vi.fn() },
  },
}));

import prisma from '../lib/db.js';
import { resolveApprovers } from './approver-policy.service.js';

const db = prisma as any;

/** stationId -> supervisor ids, caseId -> investigator ids */
let supervisors: Record<string, string[]>;
let investigators: Record<string, string[]>;

function request(files: Array<{ caseId: string; stationId: string; classification?: string; level?: string }>) {
  db.accessRequest.findUniqueOrThrow.mockResolvedValue({
    requester: { id: 'req', policeStationId: 'A' },
    linkedCase: { policeStationId: 'A' },
    items: files.map((f, i) => ({
      id: `item${i}`,
      requestedLevel: f.level ?? 'VIEW',
      evidenceFile: {
        caseId: f.caseId,
        case: { classification: f.classification ?? 'ROUTINE', policeStationId: f.stationId },
      },
    })),
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  env.EXCLUDE_REQUESTER_CHAIN = true;
  supervisors = { A: ['supA'], B: ['supB'] };
  investigators = {};
  db.securityAlert.findFirst.mockResolvedValue(null);
  db.user.findUnique.mockResolvedValue({ policeStationId: 'A' });
  db.user.findMany.mockImplementation(async ({ where }: any) =>
    (supervisors[where.policeStationId] ?? []).map((id) => ({ id })),
  );
  db.caseAssignment.findMany.mockImplementation(async ({ where }: any) =>
    (investigators[where.caseId] ?? []).map((userId) => ({ userId })),
  );
});

describe('resolveApprovers', () => {
  it('asks the investigators of the case that holds the file, never the requester', async () => {
    investigators = { owning: ['owner', 'req'], linked: ['friend'] };
    request([{ caseId: 'owning', stationId: 'A' }]);

    const rule = await resolveApprovers('r');
    expect(rule.approverIds).toEqual(['owner']);
    expect(rule.requireTwoApprovers).toBe(false);
  });

  it('asks the originating station supervisors across stations', async () => {
    investigators = { far: ['theirOwner'] };
    request([{ caseId: 'far', stationId: 'B' }]);

    expect((await resolveApprovers('r')).approverIds).toEqual(['supB']);
  });

  it('leaves out the requester\'s supervisors while someone else can decide', async () => {
    investigators = { owning: ['owner', 'supA'] };
    request([{ caseId: 'owning', stationId: 'A' }]);

    expect((await resolveApprovers('r')).approverIds).toEqual(['owner']);
  });

  it('lets the supervisor back in when nobody else could ever decide', async () => {
    investigators = { owning: ['req'] };
    request([{ caseId: 'owning', stationId: 'A' }]);

    expect((await resolveApprovers('r')).approverIds).toEqual(['supA']);
  });

  it('needs two people, one a supervisor, for a restricted file', async () => {
    investigators = { owning: ['owner'] };
    request([{ caseId: 'owning', stationId: 'A', classification: 'RESTRICTED' }]);

    const rule = await resolveApprovers('r');
    expect(rule.requireTwoApprovers).toBe(true);
    expect(rule.approverIds.sort()).toEqual(['owner', 'supA']);
  });

  it('judges each file by its own case', async () => {
    investigators = { mine: ['owner'] };
    request([
      { caseId: 'mine', stationId: 'A' },
      { caseId: 'far', stationId: 'B', classification: 'SENSITIVE', level: 'DOWNLOAD' },
    ]);

    const rule = await resolveApprovers('r');
    expect(rule.perItem!.item0).toEqual({ approverIds: ['owner'], requireTwoApprovers: false });
    expect(rule.perItem!.item1).toEqual({ approverIds: ['supB'], requireTwoApprovers: true });
  });

  it('asks for two people when the requester has an open security alert', async () => {
    investigators = { owning: ['owner'] };
    db.securityAlert.findFirst.mockResolvedValue({ id: 'alert' });
    request([{ caseId: 'owning', stationId: 'A' }]);

    expect((await resolveApprovers('r')).requireTwoApprovers).toBe(true);
  });
});
