/**
 * A refused permission leaves exactly one audit entry. Whoever writes its own marks the error;
 * every other refusal is written by the error handler. Kept free of imports so a service can
 * mark its errors without pulling in the audit writer.
 */
export interface DenialContext {
  resourceType?: string;
  resourceId?: string;
  caseId?: string;
  attempted?: string;
}

const recorded = new WeakSet<object>();
const contexts = new WeakMap<object, DenialContext>();

/** For a refusal whose own audit entry has been written. */
export function alreadyAudited<T extends object>(error: T): T {
  recorded.add(error);
  return error;
}

/** What was being asked for, for whoever writes the entry later. */
export function describeDenial(error: unknown, context: DenialContext): void {
  if (error instanceof Error) contexts.set(error, context);
}

export const isAudited = (error: unknown) => error instanceof Error && recorded.has(error);
export const denialContext = (error: unknown) => (error instanceof Error ? contexts.get(error) : undefined);
