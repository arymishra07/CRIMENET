/** Entries of the audit log as they are shown: a question somebody asked, or a reason, can name a protected person. The stored entry, which the chain of fingerprints covers, is not touched. */
import type { AuditLog } from '../generated/prisma/client.js';
import { casesWithProtected } from '../people/people.access.js';
import { maskDeep, protectedTextMask } from '../sensitive/protected-text.js';

type Texts = Pick<AuditLog, 'caseId' | 'metadata' | 'before' | 'after' | 'purpose'>;

export async function withoutNames<T extends Texts>(entries: T[]): Promise<T[]> {
  const cases = await casesWithProtected([...new Set(entries.flatMap((entry) => (entry.caseId ? [entry.caseId] : [])))]);
  const masks = new Map(await Promise.all([...cases].map(async (caseId) => [caseId, await protectedTextMask(caseId)] as const)));
  return entries.map((entry) => {
    const mask = entry.caseId ? masks.get(entry.caseId) : undefined;
    if (!mask) return entry;
    const { metadata, before, after, purpose } = entry;
    return { ...entry, ...maskDeep({ metadata, before, after, purpose }, mask) };
  });
}
