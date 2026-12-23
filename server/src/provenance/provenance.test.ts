import { describe, expect, it } from 'bun:test';
import { sourceFamilies } from './source-family.js';
import { sourcePlaceSchema } from './source-locator.js';

describe('source families', () => {
  const version = (id: string, documentId = id) => ({ id, documentId });
  const link = (fromVersionId: string, toVersionId: string) => ({ fromVersionId, toVersionId });
  const sizes = (families: Map<string, string>) => new Set(families.values()).size;

  it('puts versions of one document together and leaves the rest apart', () => {
    const families = sourceFamilies([version('a'), version('a2', 'a'), version('b')], []);
    expect(families.get('a2')).toBe(families.get('a')!);
    expect(sizes(families)).toBe(2);
  });

  it('follows links through any number of copies, in any order, and round in a circle', () => {
    const versions = [version('a'), version('b'), version('b2', 'b'), version('c'), version('d')];
    const links = [link('c', 'b2'), link('a', 'b'), link('c', 'a')];
    for (const order of [links, [...links].reverse()]) {
      const families = sourceFamilies(versions, order);
      expect(new Set(['a', 'b', 'b2', 'c'].map((id) => families.get(id)))).toEqual(new Set(['a']));
      expect(sizes(families)).toBe(2);
    }
  });
});

describe('a place in a file', () => {
  const accepts = (place: unknown) => sourcePlaceSchema.safeParse(place).success;

  it('is a page, a row or a time', () => {
    expect(accepts({ kind: 'page', page: 4, rect: [1, 2, 3, 4], pageWidth: 792, pageHeight: 612, rotation: 90, units: 'pt', origin: 'top-left' })).toBe(true);
    expect(accepts({ kind: 'page', page: 4, rect: null })).toBe(true);
    expect(accepts({ kind: 'row', row: 41, sheet: null, column: 'Debit' })).toBe(true);
    expect(accepts({ kind: 'time', startMs: 192_400, endMs: 192_400 })).toBe(true);
  });

  it('is never half known, impossible, or in a file of its own', () => {
    expect(accepts({ kind: 'page', page: 0, rect: null })).toBe(false);
    expect(accepts({ kind: 'page', page: 1 })).toBe(false);
    expect(accepts({ kind: 'time', startMs: 2, endMs: 1 })).toBe(false);
    expect(accepts({ kind: 'row', row: 1, sheet: null, column: null, evidenceFileId: 'of-another-case' })).toBe(false);
  });
});
