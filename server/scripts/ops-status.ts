/**
 * Is every service well, and does work pile up? For the person who runs the server. Prints states and numbers only.
 *
 *   docker compose run --rm setup bun run ops:status        exit code 1 when a service does not answer
 */
import { OPTIONAL_PARTS, isStarted } from '../src/config/optional-parts.js';
import { env } from '../src/env.js';
import { readinessInput } from '../src/health/probes.js';
import { checkReadiness } from '../src/health/readiness.js';
import { workCounts } from '../src/ops/work-counts.js';

const input = readinessInput();
const { services } = await checkReadiness(input, () => {});
for (const [name, state] of Object.entries(services)) console.log(`${state === 'ok' ? 'ok     ' : 'NOT OK '} ${name}`);
for (const part of OPTIONAL_PARTS) if (!isStarted(env, part)) console.log(`NONE    ${part}: not started on this computer`);
if (!('virus_scanner' in services)) console.log('NONE    virus_scanner: CLAMAV_HOST is not set, so new files are not scanned');
const { sign_in: signIn, service_key: serviceKey } = input.secrets!;
if (signIn.state === 'ok') console.log(`ok      sign-in secret: ${signIn.age_days} days old`);
else if (signIn.state === 'change_due') console.log(`CHANGE  sign-in secret: ${signIn.age_days} days old. README-DEPLOY.md, "Changing the sign-in secret"`);
else console.log('CHECK   sign-in secret: its age is not known. The next change writes the day down');
if (serviceKey.change_open) console.log('CHECK   service key: a change is open, the services still accept the one before');
console.log();
if (services.postgres === 'ok') for (const { what, state, count } of await workCounts()) console.log(`${String(count).padStart(7)}  ${what} ${state}`);
else console.log('Work could not be counted: the database does not answer.');
process.exit(Object.values(services).includes('error') ? 1 : 0);
