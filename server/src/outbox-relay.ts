import prisma from './lib/db.js';
import { inngest } from './inngest/client.js';
import { logger } from './utils/logger.js';

export function startOutboxRelay() {
  setInterval(async () => {
    try {
      // Find up to 50 pending events
      const events = await prisma.outboxEvent.findMany({
        where: {
          status: 'PENDING',
          availableAt: { lte: new Date() }
        },
        take: 50,
        orderBy: { availableAt: 'asc' }
      });

      if (events.length === 0) return;

      for (const event of events) {
        try {
          await inngest.send({
            name: event.topic,
            data: event.payload as any,
          });

          await prisma.outboxEvent.update({
            where: { id: event.id },
            data: { status: 'SENT', sentAt: new Date() }
          });
        } catch (error) {
          logger.error({ error, eventId: event.id }, 'Outbox emit failed');
          const nextAttempt = new Date();
          nextAttempt.setSeconds(nextAttempt.getSeconds() + 10 * Math.pow(2, event.attempts)); // Exponential backoff

          await prisma.outboxEvent.update({
            where: { id: event.id },
            data: { 
              attempts: { increment: 1 },
              status: event.attempts >= 5 ? 'FAILED' : 'PENDING',
              availableAt: nextAttempt
            }
          });
        }
      }
    } catch (error) {
      logger.error({ error }, 'Outbox relay query failed');
    }
  }, 2000);
}
