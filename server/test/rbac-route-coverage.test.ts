import { describe, it, expect } from 'bun:test';
import fs from 'fs';
import path from 'path';
import { hasPermission, Role } from '../src/auth/policy/index.js';
import type { Resource, Action } from '../src/auth/policy/types.js';

// Every `requirePermission(resource, action)` used anywhere in server/src must be granted to at
// least one role; otherwise the route answers 403 to everybody (baseline defect: 25 such routes).

const SRC = path.join(import.meta.dir, '..', 'src');
const DEFINITION = path.join(SRC, 'auth', 'rbac.middleware.ts');

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'generated') continue;
      out.push(...listTsFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')) {
      out.push(full);
    }
  }
  return out;
}

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

interface Use { file: string; resource: string; action: string }

function collectUses(): { uses: Use[]; nonLiteral: string[] } {
  const uses: Use[] = [];
  const nonLiteral: string[] = [];
  for (const file of listTsFiles(SRC)) {
    if (file === DEFINITION) continue;
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    const rel = path.relative(SRC, file);
    const any = /requirePermission\(/g;
    let m: RegExpExecArray | null;
    while ((m = any.exec(code))) {
      const rest = code.slice(m.index);
      const lit = /^requirePermission\(\s*(['"])(\w+)\1\s*,\s*(['"])(\w+)\3/.exec(rest);
      if (lit) uses.push({ file: rel, resource: lit[2]!, action: lit[4]! });
      else nonLiteral.push(`${rel}: ${rest.slice(0, 60)}`);
    }
  }
  return { uses, nonLiteral };
}

describe('RBAC route coverage', () => {
  const { uses, nonLiteral } = collectUses();

  it('finds the route permission checks (scanner sanity)', () => {
    expect(uses.length).toBeGreaterThan(50);
    expect(nonLiteral).toEqual([]);
  });

  it('every requirePermission(resource, action) is granted to at least one role', () => {
    const roles = Object.values(Role);
    const ungranted = uses
      .filter((u) => !roles.some((r) => hasPermission(r, u.resource as Resource, u.action as Action)))
      .map((u) => `${u.file}: ${u.resource}:${u.action}`);
    expect(ungranted).toEqual([]);
  });

  it('AUDIT_LOGGER and ADMIN hold no case-content permission used by a route', () => {
    const caseContent = new Set(['case', 'evidence', 'graph', 'person', 'map', 'cdr', 'money', 'entityResolution', 'face', 'crossCaseSearch', 'warrant']);
    const leaks: string[] = [];
    for (const u of uses) {
      if (!caseContent.has(u.resource)) continue;
      for (const r of [Role.ADMIN, Role.AUDIT_LOGGER]) {
        if (hasPermission(r, u.resource as Resource, u.action as Action)) leaks.push(`${r} ${u.resource}:${u.action}`);
      }
    }
    expect(leaks).toEqual([]);
  });
});
