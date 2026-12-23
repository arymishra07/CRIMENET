/**
 * Shape and scoping of the approvals lists (inbox | mine | audit) and own grants.
 */
import { describe, it, expect, vi, beforeEach } from 'bun:test';

vi.mock('../lib/db.js', () => ({
  default: {
    accessRequest: { findMany: vi.fn() },
    accessGrant: { findMany: vi.fn() },
  },
}));
vi.mock('./approver-policy.service.js', () => ({ resolveApprovers: vi.fn() }));

import prisma from '../lib/db.js';
import { resolveApprovers } from './approver-policy.service.js';
import { listAccessRequests, listOwnGrants } from './access-view.service.js';
import { accessRequestViewSchema, accessGrantViewSchema } from './access-view.schemas.js';

const findRequests = (prisma as any).accessRequest.findMany;
const findGrants = (prisma as any).accessGrant.findMany;
const resolve = resolveApprovers as any;

const AT = new Date('2026-01-02T03:04:05.000Z');

function row(id: string, requesterId = 'other') {
  return {
    id,
    requesterId,
    purposeCode: 'ACTIVE_INVESTIGATION',
    justification: 'Needed for the linked investigation.',
    urgency: 'URGENT',
    status: 'PENDING',
    requestedAt: AT,
    slaDueAt: AT,
    requester: { id: requesterId, name: 'Requester One', role: 'INSPECTOR', policeStation: { name: 'Station A' } },
    linkedCase: { id: 'c1', firNumber: '12', firYear: 2025, offenseType: 'Theft', classification: 'ROUTINE' },
    items: [
      {
        id: `${id}-i1`,
        evidenceFileId: 'f1',
        requestedLevel: 'DOWNLOAD',
        status: 'PENDING',
        decisionReason: null,
        decidedAt: null,
        decidedBy: null,
        evidenceFile: {
          originalFileName: 'clip.mp4',
          detectedMimeType: 'video/mp4',
          sizeBytes: 5_000_000_000n,
          case: { id: 'c2', firNumber: '99', firYear: 2024, classification: 'SENSITIVE' },
        },
      },
    ],
    approvalSteps: [{ id: 's1', decision: 'DENIED', at: AT, note: 'no', approver: { name: 'Approver Two' } }],
  };
}

const SUPERVISOR = { userId: 'me', role: 'SUPERVISOR' as const, stationId: 'stn1' };
const INSPECTOR = { userId: 'me', role: 'INSPECTOR' as const, stationId: 'stn1' };

beforeEach(() => {
  vi.clearAllMocks();
  findRequests.mockResolvedValue([]);
  findGrants.mockResolvedValue([]);
});

describe('listAccessRequests shape', () => {
  it('returns only column-backed fields and is JSON safe', async () => {
    findRequests.mockResolvedValue([row('r1')]);
    resolve.mockResolvedValue({ approverIds: ['me'], requireTwoApprovers: true, reason: 'x' });

    const [view] = await listAccessRequests('inbox', SUPERVISOR);
    const json = JSON.parse(JSON.stringify(view));

    expect(json).toEqual({
      id: 'r1',
      purposeCode: 'ACTIVE_INVESTIGATION',
      justification: 'Needed for the linked investigation.',
      urgency: 'URGENT',
      status: 'PENDING',
      requestedAt: AT.toISOString(),
      slaDueAt: AT.toISOString(),
      requiresTwoApprovers: true,
      requester: { id: 'other', name: 'Requester One', role: 'INSPECTOR', stationName: 'Station A' },
      linkedCase: { id: 'c1', firNumber: '12', firYear: 2025, offenseType: 'Theft', classification: 'ROUTINE' },
      items: [
        {
          id: 'r1-i1',
          evidenceFileId: 'f1',
          originalFileName: 'clip.mp4',
          mimeType: 'video/mp4',
          sizeBytes: 5_000_000_000,
          classification: 'SENSITIVE',
          originatingCase: { id: 'c2', firNumber: '99', firYear: 2024 },
          requestedLevel: 'DOWNLOAD',
          status: 'PENDING',
          decisionReason: null,
          decidedAt: null,
          decidedByName: null,
          requiresTwoApprovers: true,
          approvedBy: [],
          needsAnotherApprover: true,
          canDecide: true,
        },
      ],
      decisions: [{ id: 's1', approverName: 'Approver Two', decision: 'DENIED', decidedAt: AT.toISOString(), note: 'no' }],
    });
    expect(() => accessRequestViewSchema.strict().parse(json)).not.toThrow();
  });

  it('hides file metadata from the requester until the item is approved', async () => {
    const pending = row('r1', 'me');
    const approved = row('r2', 'me');
    approved.items[0]!.status = 'APPROVED';
    findRequests.mockResolvedValue([pending, approved]);

    const [a, b] = await listAccessRequests('mine', INSPECTOR);

    expect(findRequests.mock.calls[0][0].where).toEqual({ requesterId: 'me' });
    expect(a!.items[0]).toMatchObject({ mimeType: null, sizeBytes: null, classification: null, originatingCase: null });
    expect(b!.items[0]).toMatchObject({ mimeType: 'video/mp4', sizeBytes: 5_000_000_000 });
    expect(a!.requiresTwoApprovers).toBeNull();
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('inbox scoping', () => {
  it('lists only requests the policy lets the caller decide', async () => {
    findRequests.mockResolvedValue([row('allowed'), row('not-allowed')]);
    resolve.mockImplementation(async (id: string) => ({
      approverIds: id === 'allowed' ? ['me'] : ['someone-else'],
      requireTwoApprovers: false,
      reason: 'x',
    }));

    const views = await listAccessRequests('inbox', SUPERVISOR);
    expect(views.map((v) => v.id)).toEqual(['allowed']);
  });

  it('never lists the caller\'s own request, even if the policy named them', async () => {
    findRequests.mockResolvedValue([row('own', 'me')]);
    resolve.mockResolvedValue({ approverIds: ['me'], requireTwoApprovers: false, reason: 'x' });

    expect(await listAccessRequests('inbox', SUPERVISOR)).toEqual([]);
    expect(findRequests.mock.calls[0][0].where.requesterId).toEqual({ not: 'me' });
  });

  it('queries open requests only, never the whole table', async () => {
    await listAccessRequests('inbox', INSPECTOR);
    const { where } = findRequests.mock.calls[0][0];

    expect(where.status).toEqual({ in: ['PENDING', 'IN_REVIEW'] });
    // An inspector can only be an approver through a case assignment.
    expect(where.OR).toHaveLength(1);
    expect(where.OR[0].items.some.evidenceFile.case.assignments.some.userId).toBe('me');
  });

  it('adds the originating-station scope for a supervisor', async () => {
    await listAccessRequests('inbox', SUPERVISOR);
    const { where } = findRequests.mock.calls[0][0];

    expect(where.OR).toHaveLength(2);
    expect(where.OR[1]).toEqual({ items: { some: { evidenceFile: { case: { policeStationId: 'stn1' } } } } });
  });

  it('refuses the audit box to an inspector', async () => {
    await expect(listAccessRequests('audit', INSPECTOR)).rejects.toMatchObject({ statusCode: 403 });
    expect(findRequests).not.toHaveBeenCalled();
  });

  it('holds a supervisor to requests that touch their own station', async () => {
    await listAccessRequests('audit', SUPERVISOR);
    expect(findRequests.mock.calls[0][0].where).toEqual({
      OR: [
        { requester: { policeStationId: 'stn1' } },
        { linkedCase: { policeStationId: 'stn1' } },
        { items: { some: { evidenceFile: { case: { policeStationId: 'stn1' } } } } },
      ],
    });
    await listAccessRequests('audit', { userId: 'me', role: 'SUPERVISOR', stationId: null });
    expect(JSON.stringify(findRequests.mock.calls[1][0].where)).not.toContain('null');
  });

  it('names a file in the audit box only to the supervisor of its station', async () => {
    const request = row('r1') as any;
    request.items[0].evidenceFile.case.policeStationId = 'stn1';
    findRequests.mockResolvedValue([request]);
    const name = async (caller: Parameters<typeof listAccessRequests>[1]) =>
      (await listAccessRequests('audit', caller))[0]!.items[0]!.originalFileName;
    expect(await name(SUPERVISOR)).toBe('clip.mp4');
    expect(await name({ ...SUPERVISOR, stationId: 'stn2' })).not.toBe('clip.mp4');
    expect(await name({ userId: 'me', role: 'AUDIT_LOGGER' })).not.toBe('clip.mp4');
    request.items[0].evidenceFile.case.classification = 'RESTRICTED';
    expect(await name(SUPERVISOR)).not.toBe('clip.mp4');
  });
});

describe('listOwnGrants', () => {
  it('returns the caller\'s active grants in the screen shape', async () => {
    findGrants.mockResolvedValue([
      {
        id: 'g1',
        level: 'VIEW',
        expiresAt: AT,
        maxViews: 100,
        viewCount: 3,
        maxDownloads: 5,
        downloadCount: 0,
        watermarkProfile: null,
        evidenceFileId: 'f1',
        user: { id: 'me', name: 'Holder', policeStation: null },
        evidenceFile: { originalFileName: 'clip.mp4', case: { id: 'c2', firNumber: '99', firYear: 2024 } },
        case: null,
      },
    ]);

    const [grant] = await listOwnGrants('me');
    const json = JSON.parse(JSON.stringify(grant));

    expect(findGrants.mock.calls[0][0].where).toMatchObject({ userId: 'me', revokedAt: null });
    expect(json).toEqual({
      id: 'g1',
      level: 'VIEW',
      expiresAt: AT.toISOString(),
      maxViews: 100,
      viewCount: 3,
      maxDownloads: 5,
      downloadCount: 0,
      watermarkProfile: null,
      holder: { id: 'me', name: 'Holder', stationName: null },
      evidenceFileId: 'f1',
      fileName: 'clip.mp4',
      originatingCase: { id: 'c2', firNumber: '99', firYear: 2024 },
    });
    expect(() => accessGrantViewSchema.strict().parse(json)).not.toThrow();
  });
});
