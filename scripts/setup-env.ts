/**
 * Creates or completes the root `.env`: generates every local secret that is still empty and
 * never overwrites a value. Usage: bun scripts/setup-env.ts [path-to-env] [--own-accounts]
 * --own-accounts also makes a separate account for each service, see docs/direct-access.md.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ENV_DOCS, INFRA_DOCS } from '../server/src/config/env-docs.ts';
import { fillEnv } from '../server/src/config/env-file.ts';
import { OWN_ACCOUNT_KEYS } from '../server/src/config/own-accounts.ts';

const root = path.join(import.meta.dir, '..');
const given = process.argv.slice(2);
const target = path.resolve(given.find((word) => !word.startsWith('--')) ?? path.join(root, '.env'));
const generated = Object.entries({ ...ENV_DOCS, ...INFRA_DOCS })
  .filter(([, doc]) => doc.group === 'generated')
  .map(([key]) => key)
  .concat(given.includes('--own-accounts') ? OWN_ACCOUNT_KEYS : []);

const { text, filled } = fillEnv(
  readFileSync(path.join(root, '.env.example'), 'utf8'),
  existsSync(target) ? readFileSync(target, 'utf8') : undefined,
  generated,
);
writeFileSync(target, text, { mode: 0o600 });
console.log(filled.length ? `Generated: ${filled.join(', ')}` : 'Nothing to generate; every secret is already set.');
console.log(`Settings file: ${target}`);
