/**
 * Which case the text in hand belongs to, so that an outgoing call knows how sensitive it is.
 *
 * The case is remembered for everything `work` starts. A call made outside of it is treated as the
 * most sensitive kind: forgetting to say whose data it is must stop the data, not let it out.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const current = new AsyncLocalStorage<string>();

export function withCaseData<T>(caseId: string, work: () => Promise<T>): Promise<T> {
  return current.run(caseId, work);
}

export async function caseDataClass(): Promise<string> {
  const caseId = current.getStore();
  if (!caseId) return 'RESTRICTED';
  const { default: prisma } = await import('../lib/db.js');
  const found = await prisma.case.findUnique({ where: { id: caseId }, select: { classification: true } });
  return found?.classification ?? 'RESTRICTED';
}
