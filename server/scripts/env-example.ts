/** Writes the repository's `.env.example` from the settings schema and its documentation. */
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildEnvExample } from '../src/config/env-example.js';

const target = path.join(import.meta.dir, '..', '..', '.env.example');
writeFileSync(target, buildEnvExample());
console.log(`Wrote ${target}`);
