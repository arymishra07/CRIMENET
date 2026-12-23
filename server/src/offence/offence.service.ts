import prisma from '../lib/db.js';
import type { SearchOffenceQuery } from './offence.schemas.js';

export async function searchOffences(opts: SearchOffenceQuery) {
  const where: any = {};
  
  if (opts.query) {
    where.OR = [
      { code: { contains: opts.query, mode: 'insensitive' } },
      { title: { contains: opts.query, mode: 'insensitive' } },
      { ipcEquivalent: { contains: opts.query, mode: 'insensitive' } },
    ];
  }
  
  if (opts.act) {
    where.act = opts.act;
  }
  
  if (opts.category) {
    where.category = { contains: opts.category, mode: 'insensitive' };
  }

  return await prisma.offenceSection.findMany({
    where,
    orderBy: { severityWeight: 'desc' },
    take: 50,
  });
}
