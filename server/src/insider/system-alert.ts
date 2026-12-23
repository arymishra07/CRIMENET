/**
 * An alert the system raises about itself. It names no user, and one that is still open
 * for the same thing is not raised again.
 */
import prisma from '../lib/db.js';

export async function raiseSystemAlert(
  kind: string,
  severity: 'HIGH' | 'CRITICAL',
  subject: string,
  facts: Record<string, string | number | null>,
): Promise<void> {
  const open = await prisma.securityAlert.findFirst({
    where: { kind, status: { not: 'CLOSED' }, evidence: { path: ['subject'], equals: subject } },
    select: { id: true },
  });
  if (open) return;
  await prisma.securityAlert.create({ data: { kind, severity, evidence: { subject, ...facts } } });
}
