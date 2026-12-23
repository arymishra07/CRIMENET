/** Tests the third-party settings in the environment. Exits 1 if a filled-in one does not work. */
import { env } from '../src/env.js';
import { checkKeys } from '../src/config/check-keys.js';

const results = await checkKeys(env);
const width = Math.max(...results.map((r) => r.name.length));
for (const r of results) console.log(`${r.name.padEnd(width)}  ${r.status.padEnd(10)}  ${r.detail}`);
process.exit(results.some((r) => r.status === 'failed') ? 1 : 0);
