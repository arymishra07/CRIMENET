import prisma from '../lib/db.js';

export async function getCaseById(id: string) {
  return prisma.case.findUnique({
    where:  { id },
    select: { id: true, policeStationId: true },
  });
}
