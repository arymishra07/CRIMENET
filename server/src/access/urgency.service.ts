/**
 * X1 Urgency Service.
 *
 * Handles SLA timers and notifications for URGENT access requests.
 * - Notifies: case owner + supervisor + duty desk (in-app SSE stub, webhook)
 * - RESTRICTED notices go to supervisors and the station head ONLY
 * - Second notice if no response within SLA
 * - Break-glass path available for VIEW-only ≤ 4h when SLA expires
 */
import prisma from '../lib/db.js';
import { env } from '../env.js';
import { STATION_LEADS } from '../auth/policy/index.js';
import { logger } from '../utils/logger.js';

/** Notify approvers about an URGENT access request. */
export async function notifyUrgentRequest(requestId: string): Promise<void> {
  const request = await prisma.accessRequest.findUnique({
    where: { id: requestId },
    include: {
      items: {
        include: {
          evidenceFile: {
            select: {
              case: {
                select: {
                  classification: true,
                  policeStation: { select: { id: true, name: true } },
                },
              },
            },
          },
        },
      },
      requester: { select: { id: true, name: true, policeStationId: true } },
    },
  });

  if (!request) return;

  const isRestrictedCase = request.items.some(
    i => i.evidenceFile.case?.classification === 'RESTRICTED'
  );

  // Get approver IDs from policy engine
  const { resolveApprovers } = await import('./approver-policy.service.js');
  const { approverIds } = await resolveApprovers(requestId);

  // Filter to supervisors only for RESTRICTED
  let recipientIds = approverIds;
  if (isRestrictedCase) {
    const supervisors = await prisma.user.findMany({
      where: { id: { in: approverIds }, role: { in: STATION_LEADS } },
      select: { id: true },
    });
    recipientIds = supervisors.map(s => s.id);
  }

  // In production: push SSE events, send SMS/email via webhook
  // Here we log and record an OutboxEvent for the notification worker
  for (const recipientId of recipientIds) {
    try {
      await prisma.outboxEvent.create({
        data: {
          topic: 'access.urgent.notification',
          payload: {
            requestId,
            recipientId,
            requesterId: request.requester.id,
            requesterName: request.requester.name,
            urgency: request.urgency,
            slaDueAt: request.slaDueAt.toISOString(),
          },
        },
      });
    } catch (err) {
      logger.warn({ err, requestId, recipientId }, '[urgency] Failed to queue notification');
    }
  }
}

/**
 * Check SLA compliance for open URGENT requests and escalate if breached.
 * Called by an Inngest cron every minute.
 */
export async function checkSlaAndEscalate(): Promise<void> {
  const overdueRequests = await prisma.accessRequest.findMany({
    where: {
      urgency: 'URGENT',
      status: { in: ['PENDING', 'IN_REVIEW'] },
      slaDueAt: { lt: new Date() },
    },
    select: { id: true, requesterId: true, slaDueAt: true },
  });

  for (const req of overdueRequests) {
    // Check if second notice already sent
    const existingStep = await prisma.approvalStep.findFirst({
      where: { requestId: req.id, decision: 'INFO_REQUESTED' },
    });

    if (!existingStep) {
      // Send second notice
      await notifyUrgentRequest(req.id);
      logger.warn({ requestId: req.id }, '[urgency] SLA breached — second notice sent');
    } else {
      // Already had second notice — escalate to next supervisor
      logger.error({ requestId: req.id }, '[urgency] SLA doubly breached — escalating');
      await prisma.outboxEvent.create({
        data: {
          topic: 'access.sla.escalation',
          payload: { requestId: req.id, slaDueAt: req.slaDueAt.toISOString() },
        },
      });
    }
  }
}
