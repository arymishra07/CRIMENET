/** How much work is waiting or stuck, counted in the database. Only numbers and fixed words, nothing of a case. */
import prisma from '../lib/db.js';

export interface WorkCount { what: string; state: string; count: number }

const wordOr = (word: string | null, other: string) => word ?? other;

export async function workCounts(): Promise<WorkCount[]> {
  const [jobs, oldest, reading, scans, ledger, alerts] = await Promise.all([
    prisma.outboxEvent.groupBy({ by: ['status'], where: { status: { not: 'SENT' } }, _count: true }),
    prisma.outboxEvent.aggregate({ where: { status: 'PENDING' }, _min: { availableAt: true } }),
    prisma.evidenceFile.groupBy({ by: ['processingStatus'], _count: true }),
    prisma.evidenceFile.groupBy({ by: ['scanStatus'], _count: true }),
    prisma.evidenceFile.groupBy({ by: ['ledgerState'], _count: true }),
    prisma.securityAlert.groupBy({ by: ['severity'], where: { status: 'OPEN' }, _count: true }),
  ]);
  const due = oldest._min.availableAt;
  return [
    ...jobs.map(({ status, _count }) => ({ what: 'job_not_sent', state: status, count: _count })),
    { what: 'job_overdue_seconds', state: 'PENDING', count: due ? Math.max(0, Math.round((Date.now() - due.getTime()) / 1000)) : 0 },
    ...reading.map(({ processingStatus, _count }) => ({ what: 'file_reading', state: processingStatus, count: _count })),
    ...scans.map(({ scanStatus, _count }) => ({ what: 'file_scan', state: wordOr(scanStatus, 'PENDING_SCAN'), count: _count })),
    ...ledger.map(({ ledgerState, _count }) => ({ what: 'file_ledger', state: wordOr(ledgerState, 'not_recorded'), count: _count })),
    ...alerts.map(({ severity, _count }) => ({ what: 'alert_open', state: severity, count: _count })),
  ];
}
