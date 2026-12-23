/** The phones, accounts and vehicles that this case's own records mention, or its files list under a person. */
import prisma from '../lib/db.js';

export interface CaseAsset {
  id: string;
  type: 'Phone' | 'BankAccount' | 'Vehicle';
  label: string;
}

export const plain = (value: string) => value.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();

export async function caseAssets(caseId: string): Promise<CaseAsset[]> {
  const listedUnderSomeone = { ownershipClaims: { some: { sourceEvidence: { caseId } } } };
  const [phones, accounts, read, listed] = await Promise.all([
    prisma.phone.findMany({
      where: { OR: [{ callsAsCaller: { some: { caseId } } }, { callsAsCallee: { some: { caseId } } }, listedUnderSomeone] },
      select: { id: true, number: true },
    }),
    prisma.bankAccount.findMany({
      where: { OR: [{ transactionsSent: { some: { caseId } } }, { transactionsReceived: { some: { caseId } } }, listedUnderSomeone] },
      select: { id: true, accountNumber: true },
    }),
    prisma.extractedEntity.findMany({
      where: { label: 'vehicle', evidenceFile: { caseId } },
      select: { text: true, normalized: true },
    }),
    prisma.vehicle.findMany({ where: listedUnderSomeone, select: { id: true, plateNumber: true } }),
  ]);

  // A vehicle is on the case when one of its files carries the plate.
  const plates = new Set(read.flatMap((entity) => [entity.text, entity.normalized ?? '']).map(plain).filter(Boolean));
  const named = plates.size
    ? (await prisma.vehicle.findMany({ select: { id: true, plateNumber: true } })).filter((v) => plates.has(plain(v.plateNumber)))
    : [];
  const vehicles = [...new Map([...named, ...listed].map((v) => [v.id, v])).values()];

  return [
    ...phones.map((p) => ({ id: p.id, type: 'Phone' as const, label: p.number })),
    ...accounts.map((a) => ({ id: a.id, type: 'BankAccount' as const, label: a.accountNumber })),
    ...vehicles.map((v) => ({ id: v.id, type: 'Vehicle' as const, label: v.plateNumber })),
  ];
}
