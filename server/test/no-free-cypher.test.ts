/** Model-written Cypher is never run: no production module calls the free-form path. */
import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';

const src = path.join(import.meta.dir, '..', 'src');
const DEFINED_IN = 'cypher-generator.service.ts';

describe('free-form Cypher', () => {
  it('has no caller', () => {
    const callers = (fs.readdirSync(src, { recursive: true }) as string[])
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.includes('generated') && !f.endsWith(DEFINED_IN))
      .filter((f) => /\b(executeNeo4jCypher|CYPHER_PROMPT)\b/.test(fs.readFileSync(path.join(src, f), 'utf8')));
    expect(callers).toEqual([]);
  });
});
