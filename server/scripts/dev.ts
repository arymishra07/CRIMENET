/**
 * CrimeNet Developer & Demo Utility CLI
 *
 * Provides a flagged interface to load synthetic datasets and manage local dev state.
 * Strictly forbidden in production environments.
 *
 * Usage:
 *   bun run scripts/dev.ts --seed
 *   bun run scripts/dev.ts --seed --reset
 */

import { spawn } from 'child_process';
import path from 'path';
import { readEnvVar } from '../src/config/raw-env.js';

// Production safety guard
if (
  readEnvVar('NODE_ENV') === 'production' ||
  readEnvVar('CRIMENET_ENV') === 'production'
) {
  console.error('❌ FATAL: dev utilities and synthetic seeding are disabled in production.');
  process.exit(1);
}

const args = process.argv.slice(2);

function printHelp() {
  console.log(`
CrimeNet Dev CLI
----------------
Usage:
  bun run scripts/dev.ts [command/options]

Options:
  --seed        Load synthetic demo dataset (invokes sandbox-demo.ts)
  --reset       Reset existing demo entities before seeding
  --help        Show this help message
`);
}

if (args.length === 0 || args.includes('--help')) {
  printHelp();
  process.exit(0);
}

if (args.includes('--seed') || args.includes('--load') || args.includes('--load-synthetic')) {
  const sandboxScript = path.join(__dirname, 'sandbox-demo.ts');
  const forwardedArgs = ['run', sandboxScript, '--seed'];
  if (args.includes('--reset')) {
    forwardedArgs.push('--reset');
  }

  const child = spawn('bun', forwardedArgs, { stdio: 'inherit' });
  child.on('exit', (code) => {
    process.exit(code ?? 0);
  });
} else {
  console.error(`Unknown options: ${args.join(' ')}`);
  printHelp();
  process.exit(1);
}
