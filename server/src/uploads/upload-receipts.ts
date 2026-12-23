/**
 * Receipts of an account that may only hand files in. A file the case had already gets a receipt like any other, and the
 * answer looks the same: whether it was there before is something about the case.
 */
import { runs } from '../auth/case-member.js';
import { hasPermission, type Role } from '../auth/policy/index.js';
import { SCAN_FIELDS, scanStateOf } from '../evidence/scan-state.js';
import type { Prisma } from '../generated/prisma/client.js';
import prisma from '../lib/db.js';
import type { UploadCase, UploadReceiptView } from './upload.schemas.js';

/** Said to who may only add a file, when more than the file comes with it. */
export const ONLY_THE_FILE = 'Your designation may hand in a file and say whether it is an FIR, and nothing else. An officer of the case records the rest.';

export const addsOnly = (role: Role) => !hasPermission(role, 'evidence', 'upload');
export const getsReceipts = (role: Role) => hasPermission(role, 'uploadReceipt', 'read');

const SHOWN = 200;
const NUMBER = { firNumber: true, firYear: true } as const;
const numberOf = ({ firNumber, firYear }: { firNumber: string; firYear: number }) => `${firNumber}/${firYear}`;

const RECEIPT = {
  select: {
    fileName: true, receivedAt: true, sizeBytes: true, sha256Hash: true,
    evidenceFile: { select: { ...SCAN_FIELDS, case: { select: NUMBER } } },
  },
} satisfies Prisma.UploadReceiptDefaultArgs;

const view = ({ evidenceFile, ...receipt }: Prisma.UploadReceiptGetPayload<typeof RECEIPT>): UploadReceiptView => ({
  fileName: receipt.fileName,
  caseNumber: numberOf(evidenceFile.case),
  receivedAt: receipt.receivedAt.toISOString(),
  sizeBytes: Number(receipt.sizeBytes),
  sha256: receipt.sha256Hash,
  scanState: scanStateOf(evidenceFile),
});

export async function receiptOf(id: string): Promise<UploadReceiptView> {
  return view(await prisma.uploadReceipt.findUniqueOrThrow({ where: { id }, ...RECEIPT }));
}

/** For a recording that was sent in parts: its sender is not waiting for an answer when the file becomes evidence. */
export async function receiptForSender(
  tx: Prisma.TransactionClient, sent: { caseId: string; startedById: string; fileName: string; sizeBytes: bigint }, evidenceFileId: string, sha256Hash: string,
): Promise<void> {
  const { role } = await tx.user.findUniqueOrThrow({ where: { id: sent.startedById }, select: { role: true } });
  if (!role || !getsReceipts(role)) return;
  await tx.uploadReceipt.create({
    data: { caseId: sent.caseId, evidenceFileId, uploadedById: sent.startedById, fileName: sent.fileName, sizeBytes: sent.sizeBytes, sha256Hash },
  });
}

/** The caller's own, the newest first. Kept in view also after the assignment ended. */
export async function ownReceipts(userId: string): Promise<UploadReceiptView[]> {
  return (await prisma.uploadReceipt.findMany({ where: { uploadedById: userId }, orderBy: { receivedAt: 'desc' }, take: SHOWN, ...RECEIPT })).map(view);
}

/** The numbers of the cases files can be handed in for. Nothing else about them. */
export async function casesToUploadTo(userId: string): Promise<UploadCase[]> {
  const cases = await prisma.case.findMany({
    where: { assignments: { some: { userId, role: { not: 'VIEWER' }, ...runs() } } },
    select: { id: true, ...NUMBER }, orderBy: [{ firYear: 'desc' }, { firNumber: 'desc' }],
  });
  return cases.map((one) => ({ id: one.id, caseNumber: numberOf(one) }));
}
