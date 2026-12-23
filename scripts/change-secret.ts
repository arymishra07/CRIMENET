/**
 * Changes a secret in a settings file. Shows what it would do; with --apply it asks and then does it.
 * No value is ever shown. The old file is kept beside it, readable for this account only.
 *
 *   bun scripts/change-secret.ts sign-in          [settings file] [--apply]
 *   bun scripts/change-secret.ts service add      [settings file] [--apply]
 *   bun scripts/change-secret.ts service remove   [settings file] [--apply]
 */
import { closeSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { CannotChange, planChange, type Change } from '../server/src/config/change-secret.ts';

const USAGE = `Use:
  bun scripts/change-secret.ts sign-in          [settings file] [--apply]
  bun scripts/change-secret.ts service add      [settings file] [--apply]
  bun scripts/change-secret.ts service remove   [settings file] [--apply]
Without a file: .env of this folder. Without --apply nothing is changed.`;

function stop(why: string): never {
  console.error(`${why}\nNothing was changed.`);
  process.exit(1);
}

function read(file: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch {
    return stop(`${file} cannot be read.`);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return stop(`${file} is not a text file.`);
  }
}

/** A copy that only this account can read. Made before the file is touched. */
function keepCopy(file: string, text: string): string {
  const copy = `${file}.before-${new Date().toISOString().replace(/[-:.Z]/g, '').replace('T', '-')}`;
  try {
    writeFileSync(copy, '', { mode: 0o600, flag: 'wx' });
  } catch {
    return stop('The copy of the old file could not be made.');
  }
  if (process.platform === 'win32') {
    // Asked of Windows itself: a job or a service may run without a user name in its environment.
    const account = Bun.spawnSync(['whoami']).stdout.toString().trim();
    const { exitCode } = Bun.spawnSync(['icacls', copy, '/inheritance:r', '/grant:r', `${account}:F`]);
    if (exitCode !== 0) {
      rmSync(copy);
      return stop('The copy of the old file could not be closed to other accounts.');
    }
  }
  writeFileSync(copy, text);
  return copy;
}

const apply = process.argv.includes('--apply');
const words = process.argv.slice(2).filter((word) => word !== '--apply');
const change = (words[0] === 'service' ? words.splice(0, 2).join(' ') : words.splice(0, 1).join('')) as Change;
if (!['sign-in', 'service add', 'service remove'].includes(change) || words.length > 1) {
  console.error(USAGE);
  process.exit(1);
}
const file = path.resolve(words[0] ?? path.join(import.meta.dir, '../.env'));
const before = read(file);
let plan: ReturnType<typeof planChange>;
try {
  plan = planChange(before, change);
} catch (error) {
  stop(error instanceof CannotChange ? error.message : 'The file could not be understood.');
}

console.log(`Settings file: ${file}\n\nWill be written:\n${plan.sets.map((what) => `  - ${what}`).join('\n')}\n\n${plan.says.join('\n')}\n`);
if (!apply) {
  console.log('Nothing was changed. To do it, run the same command with --apply.');
  process.exit(0);
}

let handle: number;
try {
  handle = openSync(file, 'r+');
} catch {
  stop(`${file} may not be written by this account.`);
}
closeSync(handle);
process.stdout.write('Type CHANGE to go on: ');
for await (const line of console) {
  if (line.trim() !== 'CHANGE') break;
  if (read(file) !== before) stop('\nThe file was changed by someone else in the meantime.');
  const copy = keepCopy(file, before);
  try {
    writeFileSync(file, plan.text);
  } catch {
    console.error(`\nThe file could not be written completely. The old one is in ${copy}: copy it back.`);
    process.exit(1);
  }
  console.log(`\nWritten. The old file is in ${copy}. It holds the old values: remove it once everything works.`);
  process.exit(0);
}
stop('');
