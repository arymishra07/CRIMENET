import { z } from 'zod';
import { envSchema } from './env-schema.js';
import { ENV_DOCS, INFRA_DOCS } from './env-docs.js';
import { renderEnvExample } from './env-file.js';

/** The schema's own defaults, as they would be written in an `.env` file. */
function schemaDefaults(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, field] of Object.entries(envSchema.shape)) {
    const parsed = (field as z.ZodType).safeParse(undefined);
    if (parsed.success && parsed.data !== undefined) out[key] = String(parsed.data);
  }
  return out;
}

export function buildEnvExample(): string {
  return renderEnvExample({ ...ENV_DOCS, ...INFRA_DOCS }, schemaDefaults());
}
