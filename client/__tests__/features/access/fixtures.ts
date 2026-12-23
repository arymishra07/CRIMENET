import type { AccessFile, AccessGrant, AccessRequest, EmergencyRecord } from '@/features/access/types';

const inMinutes = (minutes: number) => new Date(Date.now() + minutes * 60_000).toISOString();

const file = (id: string, over: Partial<AccessFile> = {}): AccessFile => ({
  id,
  evidenceFileId: `file-${id}`,
  originalFileName: `${id}.mp4`,
  mimeType: 'video/mp4',
  sizeBytes: 2_500_000,
  classification: 'SENSITIVE',
  originatingCase: { id: 'case-origin', firNumber: '700', firYear: 2024 },
  requestedLevel: 'DOWNLOAD',
  status: 'PENDING',
  decisionReason: null,
  decidedAt: null,
  decidedByName: null,
  requiresTwoApprovers: false,
  approvedBy: [],
  needsAnotherApprover: false,
  canDecide: true,
  ...over,
});

export const requests: AccessRequest[] = [
  {
    id: 'req-1',
    purposeCode: 'ACTIVE_INVESTIGATION',
    justification: 'Suspect movement must be matched against stairwell footage.',
    urgency: 'URGENT',
    status: 'IN_REVIEW',
    requestedAt: inMinutes(-5),
    slaDueAt: inMinutes(5),
    requiresTwoApprovers: true,
    requester: { id: 'u1', name: 'Insp. Vikram Sharma', role: 'INSPECTOR', stationName: 'Indiranagar' },
    linkedCase: { id: 'case-1', firNumber: '912', firYear: 2024, offenseType: 'Armed robbery', classification: 'SENSITIVE' },
    items: [
      file('item-1'),
      file('item-2', { requiresTwoApprovers: true, approvedBy: ['R. Iyer'], canDecide: false }),
    ],
    decisions: [],
  },
];

export const grant: AccessGrant = {
  id: 'grant-1',
  level: 'VIEW',
  expiresAt: inMinutes(30),
  maxViews: 100,
  viewCount: 4,
  maxDownloads: 5,
  downloadCount: 0,
  watermarkProfile: null,
  holder: { id: 'u3', name: 'P. K. Menon', stationName: 'Koramangala' },
  evidenceFileId: 'file-g',
  fileName: 'stairwell.mp4',
  originatingCase: { id: 'case-3', firNumber: '333', firYear: 2024 },
};

export const emergency: EmergencyRecord = {
  id: 'bg-1',
  reason: 'Abduction in progress, location history needed immediately.',
  createdAt: inMinutes(-60),
  expiresAt: inMinutes(180),
  reviewedAt: null,
  reviewVerdict: null,
  overdue: false,
  officer: { name: 'Arjun Rao', stationName: 'Whitefield' },
  case: { firNumber: '901', firYear: 2024, classification: 'RESTRICTED' },
};
