/**
 * Services that a small computer can leave out. Pure, safe to import anywhere.
 * What needs a service that is not started says so and does not fail; it never counts as "nothing found".
 */
import type { Env } from './env-schema.js';

export const OPTIONAL_PARTS = ['names', 'faces', 'recorder'] as const;
export type OptionalPart = (typeof OPTIONAL_PARTS)[number];

/** Without the setting every part counts as there: only the local Docker stack leaves any out. */
export function isStarted(env: Pick<Env, 'OPTIONAL_PARTS'>, part: OptionalPart): boolean {
  if (!env.OPTIONAL_PARTS) return true;
  const started = env.OPTIONAL_PARTS.split(',').map((word) => word.trim());
  return started.includes(part) || started.includes('*');
}

export const NOT_STARTED: Record<OptionalPart, string> = {
  names: 'Names, places and numbers were not looked for in the text: the names service is not started on this computer.',
  faces: 'Faces were not looked for: the face service is not started on this computer.',
  recorder: 'not recorded: the recorder is not started on this computer',
};
