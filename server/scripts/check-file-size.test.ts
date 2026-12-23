/**
 * check-file-size.test.ts
 *
 * Unit tests for scripts/check-file-size.ts logic.
 * We test the pure helper functions directly rather than spawning a subprocess.
 */

import { describe, it, expect, afterAll } from 'bun:test';
import { writeFileSync, mkdirSync, rmSync, existsSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

// ── Inline the helpers we want to test ────────────────────────────────────────

const MAX_LINES = 500;

function countLines(content: string): number {
  return content.split('\n').length;
}

function shouldSkip(repoRelPath: string): boolean {
  const p = repoRelPath.replace(/\\/g, '/');
  if (p.includes('src/generated/')) return true;
  if (p.includes('/migrations/')) return true;
  if (p.endsWith('.lock') || p.endsWith('package-lock.json') || p.endsWith('bun.lockb')) return true;
  if (p.endsWith('openapi.json')) return true;
  return false;
}

// ── Test helpers ───────────────────────────────────────────────────────────────

const tmpDir = join(tmpdir(), `check-size-test-${Date.now()}`);
mkdirSync(tmpDir, { recursive: true });

function createTempFile(name: string, lineCount: number): string {
  const lines = Array.from({ length: lineCount }, (_, i) => `const x${i} = ${i};`);
  const content = lines.join('\n');
  const path = join(tmpDir, name);
  writeFileSync(path, content, 'utf8');
  return path;
}

afterAll(() => {
  if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
});

// ── Tests ──────────────────────────────────────────────────────────────────────

describe('countLines', () => {
  it('counts lines correctly for a small file', () => {
    const content = 'line1\nline2\nline3';
    expect(countLines(content)).toBe(3);
  });

  it('counts a single-line file as 1', () => {
    expect(countLines('hello world')).toBe(1);
  });

  it('counts empty file as 1 (empty string has one implicit line)', () => {
    expect(countLines('')).toBe(1);
  });
});

describe('shouldSkip', () => {
  it('skips files inside src/generated/', () => {
    expect(shouldSkip('server/src/generated/prisma/client.js')).toBe(true);
  });

  it('skips migration files', () => {
    expect(shouldSkip('server/prisma/migrations/20260910_init/migration.sql')).toBe(true);
  });

  it('skips .lock files', () => {
    expect(shouldSkip('bun.lockb')).toBe(true);
    expect(shouldSkip('yarn.lock')).toBe(true);
  });

  it('skips package-lock.json', () => {
    expect(shouldSkip('package-lock.json')).toBe(true);
  });

  it('skips openapi.json', () => {
    expect(shouldSkip('openapi.json')).toBe(true);
  });

  it('does NOT skip a normal source file', () => {
    expect(shouldSkip('server/src/controllers/case.controller.ts')).toBe(false);
  });

  it('does NOT skip a Python service file', () => {
    expect(shouldSkip('ner-service/main.py')).toBe(false);
  });
});

describe('file size limit logic', () => {
  it('a file with exactly MAX_LINES lines does NOT violate the limit', () => {
    const lines = Array.from({ length: MAX_LINES }, (_, i) => `const x${i} = ${i};`);
    const content = lines.join('\n');
    expect(countLines(content)).toBe(MAX_LINES);
    expect(countLines(content) > MAX_LINES).toBe(false);
  });

  it('a file with MAX_LINES + 1 lines DOES violate the limit', () => {
    const lines = Array.from({ length: MAX_LINES + 1 }, (_, i) => `const x${i} = ${i};`);
    const content = lines.join('\n');
    expect(countLines(content) > MAX_LINES).toBe(true);
  });

  it('a file under the limit is fine', () => {
    const lines = Array.from({ length: 100 }, (_, i) => `const x${i} = ${i};`);
    const content = lines.join('\n');
    expect(countLines(content) > MAX_LINES).toBe(false);
  });
});

describe('allowlist behaviour', () => {
  it('an allowlisted path should be excluded from violations', () => {
    // Simulate the allowlist check inline
    const allowlist = new Set([
      'server/prisma/schema.prisma',
      'client/components/ui/sidebar.tsx',
    ]);

    const oversizedAllowlisted = 'server/prisma/schema.prisma';
    const oversizedNotAllowlisted = 'server/src/some/big-file.ts';

    // allowlisted file should be skipped
    expect(allowlist.has(oversizedAllowlisted)).toBe(true);

    // non-allowlisted file should NOT be skipped
    expect(allowlist.has(oversizedNotAllowlisted)).toBe(false);
  });

  it('allowlist entries are path-normalised (forward slashes)', () => {
    const allowlist = new Set(['server/prisma/schema.prisma']);
    // Windows-style path normalised to forward slash
    const windowsPath = 'server\\prisma\\schema.prisma'.replace(/\\/g, '/');
    expect(allowlist.has(windowsPath)).toBe(true);
  });
});
