import type { Prisma } from '../generated/prisma/client.js';

/** Accounts that appear in a transaction of this case. */
export function transactsInCase(caseId: string): Prisma.BankAccountWhereInput {
  return {
    OR: [
      { transactionsSent: { some: { caseId } } },
      { transactionsReceived: { some: { caseId } } },
    ],
  };
}

/** Accounts an officer of this case may name: in its transactions, or owned by one of its people. */
export function linkedToCase(caseId: string): Prisma.BankAccountWhereInput {
  return {
    OR: [
      { transactionsSent: { some: { caseId } } },
      { transactionsReceived: { some: { caseId } } },
      { ownershipClaims: { some: { person: { caseLinks: { some: { caseId } } } } } },
    ],
  };
}
