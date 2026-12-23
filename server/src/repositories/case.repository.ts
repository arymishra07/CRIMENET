import prisma from '../lib/db.js';
import { BaseRepository } from './base.repository.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { Case } from '../validations/case.validation.js';

class CaseRepository extends BaseRepository<
  Case,
  Prisma.CaseCreateInput | Prisma.CaseUncheckedCreateInput,
  Prisma.CaseUpdateInput | Prisma.CaseUncheckedUpdateInput,
  Prisma.CaseWhereInput,
  Prisma.CaseSelect
> {
  constructor() {
    super(prisma.case);
  }
}

// Export a singleton instance per PATTERNS.md 'named export async function' or 
// singleton pattern for repositories.
export const caseRepository = new CaseRepository();
