/**
 * The alerts raised by tripwires, budgets, break-glass and the audit checks, and the officer's
 * answer to each. An open alert has consequences (it forces a second approver), so someone has to
 * be able to close one, and nobody may close their own.
 */
import prisma from '../lib/db.js';
import { audit } from '../audit/audit.service.js';
import { AppError } from '../types/app-error.js';

const LIMIT = 100;

/** The stored facts of an alert that are plain values: ids, counts and addresses. */
function facts(evidence: unknown): { name: string; value: string }[] {
  if (!evidence || typeof evidence !== 'object' || Array.isArray(evidence)) return [];
  return Object.entries(evidence)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .map(([name, value]) => ({ name, value: String(value) }));
}

export async function listSecurityAlerts(show: 'unresolved' | 'closed') {
  const rows = await prisma.securityAlert.findMany({
    where: { status: show === 'closed' ? 'CLOSED' : { in: ['OPEN', 'ACK'] } },
    orderBy: { createdAt: 'desc' },
    take: LIMIT,
    select: {
      id: true,
      kind: true,
      severity: true,
      status: true,
      createdAt: true,
      evidence: true,
      user: { select: { id: true, name: true, role: true } },
      ackBy: { select: { name: true } },
    },
  });
  return rows.map(({ evidence, ackBy, ...row }) => ({ ...row, handledBy: ackBy?.name ?? null, facts: facts(evidence) }));
}

export async function setAlertStatus(actorId: string, alertId: string, status: 'ACK' | 'CLOSED'): Promise<void> {
  const alert = await prisma.securityAlert.findUnique({
    where: { id: alertId },
    select: { userId: true, status: true },
  });
  if (!alert) throw AppError.notFound(404, 'That alert was not found.');
  if (alert.userId === actorId) throw AppError.forbidden(403, 'An alert about you has to be handled by somebody else.');
  if (alert.status === 'CLOSED' || alert.status === status) {
    throw AppError.conflict(409, `This alert is already ${alert.status === 'CLOSED' ? 'closed' : 'acknowledged'}.`);
  }

  // Recorded first: if it cannot be recorded, the alert stays as it was.
  await audit.record({
    action: 'WRITE',
    actorType: 'USER',
    outcome: 'SUCCESS',
    userId: actorId,
    resourceType: 'security_alert',
    resourceId: alertId,
    before: { status: alert.status },
    after: { status },
  });
  await prisma.securityAlert.update({ where: { id: alertId }, data: { status, ackById: actorId } });
}
