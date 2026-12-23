// What an import writes into: the file's type and, for a statement, the holder's account.
import prisma from '../lib/db.js';
import { linkedToCase } from '../money/case-accounts.js';
import { AppError } from '../types/app-error.js';
import type { EvidenceSourceType } from '../generated/prisma/enums.js';

export type ImportableType = 'CDR' | 'BANK_STATEMENT';

export interface HolderAccountInput {
  accountNumber: string;
  ifsc: string;
  bankName: string;
  holderName?: string;
}

/** The type to import as. A type already stored is never overwritten. */
export function importType(
  stored: EvidenceSourceType | null,
  declared: ImportableType | undefined,
): ImportableType {
  if (stored && declared && stored !== declared) {
    throw AppError.conflict(409, `This file is classified as ${stored}, not ${declared}.`);
  }
  const type = stored ?? declared;
  if (type !== 'CDR' && type !== 'BANK_STATEMENT') {
    throw AppError.badRequest(400, 'File must be classified as CDR or BANK_STATEMENT before import');
  }
  return type;
}

export async function checkHolder(
  caseId: string,
  accountId: string | undefined,
  details: HolderAccountInput | undefined,
): Promise<void> {
  if (Boolean(accountId) === Boolean(details)) {
    throw AppError.badRequest(400, 'Give either holderAccountId or holderAccount for a bank statement');
  }
  if (!accountId) return;
  const account = await prisma.bankAccount.findFirst({
    where: { id: accountId, ...linkedToCase(caseId) },
    select: { id: true },
  });
  if (!account) throw AppError.notFound(404, 'Account not found in this case');
}

/** An existing account keeps its recorded details. */
export async function findOrCreateHolder(details: HolderAccountInput): Promise<string> {
  const { accountNumber, ifsc, bankName, holderName } = details;
  const account = await prisma.bankAccount.upsert({
    where: { accountNumber_ifsc: { accountNumber, ifsc } },
    create: { accountNumber, ifsc, bankName, holderName },
    update: {},
    select: { id: true },
  });
  return account.id;
}
