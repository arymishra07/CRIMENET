/**
 * check-file-size.ts
 *
 * Walks every tracked source file (via git ls-files) and exits with code 1
 * if any .ts / .tsx / .py / .prisma file exceeds MAX_LINES lines.
 *
 * Exceptions are listed in size-allowlist.json next to this script.
 * Skips generated folders (src/generated), migrations, lockfiles, openapi.json.
 *
 * Usage: bun run check:size   (from the server/ directory)
 */

import { spawnSync } from 'child_process';
import { readFileSync, existsSync } from 'fs';
import { join, resolve } from 'path';

const MAX_LINES = 500;

const ALLOWLIST_PATH = resolve(import.meta.dir, 'size-allowlist.json');

interface AllowlistEntry {
  path: string;
  reason: string;
  'expires-at-prompt': string;
}

function loadAllowlist(): Set<string> {
  if (!existsSync(ALLOWLIST_PATH)) return new Set();
  const entries: AllowlistEntry[] = JSON.parse(readFileSync(ALLOWLIST_PATH, 'utf8'));
  // Normalise to forward-slash paths for comparison
  return new Set(entries.map(e => e.path.replace(/\\/g, '/')));
}

function countLines(absPath: string): number {
  const content = readFileSync(absPath, 'utf8');
  return content.split('\n').length;
}

function shouldSkip(repoRelPath: string): boolean {
  const p = repoRelPath.replace(/\\/g, '/');
  // Skip generated Prisma client output
  if (p.includes('src/generated/')) return true;
  // Skip migration SQL files
  if (p.includes('/migrations/')) return true;
  // Skip lockfiles
  if (p.endsWith('.lock') || p.endsWith('package-lock.json') || p.endsWith('bun.lockb')) return true;
  // Skip openapi spec
  if (p.endsWith('openapi.json')) return true;
  return false;
}

function main() {
  // Run git ls-files from the repo root (two levels up from server/scripts)
  const repoRoot = resolve(import.meta.dir, '..', '..');
  const result = spawnSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' });
  if (result.status !== 0) {
    console.error('check-file-size: git ls-files failed:', result.stderr);
    process.exit(1);
  }

  const allowlist = loadAllowlist();
  const targetExtensions = new Set(['.ts', '.tsx', '.py', '.prisma']);
  const violations: { file: string; lines: number }[] = [];

  const files = result.stdout.trim().split('\n').filter(Boolean);

  for (const repoRelPath of files) {
    const normalised = repoRelPath.replace(/\\/g, '/');

    // Only check target extensions
    const ext = normalised.slice(normalised.lastIndexOf('.'));
    if (!targetExtensions.has(ext)) continue;

    // Skip generated / migrations / lockfiles
    if (shouldSkip(normalised)) continue;

    // Check allowlist (paths are repo-root-relative, same as git ls-files output)
    if (allowlist.has(normalised)) continue;

    const absPath = join(repoRoot, repoRelPath);
    const lines = countLines(absPath);

    if (lines > MAX_LINES) {
      violations.push({ file: normalised, lines });
    }
  }

  if (violations.length === 0) {
    console.log('check:size — all files OK (limit: ' + MAX_LINES + ' lines)');
    process.exit(0);
  }

  console.error('\ncheck:size — ' + violations.length + ' file(s) exceed ' + MAX_LINES + ' lines:\n');
  for (const v of violations) {
    console.error('  ' + v.lines + ' lines  ' + v.file);
  }
  console.error('\nAdd an entry to server/scripts/size-allowlist.json with a reason and expiry, or split the file.\n');
  process.exit(1);
}

main();
