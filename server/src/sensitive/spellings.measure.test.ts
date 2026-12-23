/**
 * How many spellings of a protected name are still missed, and how much is left out although it names somebody
 * else. Counted on invented names (test/fixtures/spellings). The held-out list was written before the rules and
 * was not used to tune them.
 */
import { describe, expect, it, mock } from 'bun:test';
import { DEVELOPMENT } from '../../test/fixtures/spellings/development.js';
import { HELD_OUT, HELD_OUT_AGAIN } from '../../test/fixtures/spellings/held-out.js';
import { DEVELOPMENT_PAGES, HELD_OUT_PAGES, pagesNaming, type NameList } from '../../test/fixtures/spellings/pages.js';

let fullName = '';
mock.module('../lib/db.js', () => ({
  default: {
    personCase: {
      findMany: async () => [{
        id: 'l1', personId: 'p1', role: 'VICTIM', sensitivity: 'VICTIM_SEXUAL_OFFENCE',
        person: { fullName, aliases: [], isMinor: false, caseLinks: [] },
      }],
    },
    personNameReading: { findMany: async () => [] },
    ownership: { findMany: async () => [] },
  },
}));
const { loadProtection } = await import('./protected-text.js');

const LABEL = '[Protected person 1]';
const WORD = /[\p{L}\p{M}]+/gu;
const KINDS = ['spellings', 'hindi', 'slips'] as const;

async function measure(list: NameList, texts: string[]) {
  const pages = pagesNaming(list.others, texts);
  const counts = { missed: { spellings: 0, hindi: 0, slips: 0 }, masked: 0, leftOut: 0, forms: { spellings: 0, hindi: 0, slips: 0 }, pages: 0, pagesLeftOut: 0, othersMasked: 0 };
  const missed: string[] = [];
  const needless = new Map<string, number>();
  const others = new Set<string>();
  for (const entry of list.names) {
    fullName = entry.name;
    const { mask, stillNamed } = await loadProtection('case-1');
    for (const kind of KINDS) {
      for (const form of entry[kind]) {
        counts.forms[kind] += 1;
        const masked = mask(kind === 'hindi' ? `बयान के अनुसार ${form} घर पर थी।` : `The statement of ${form} was taken at home.`);
        if (stillNamed(masked)) counts.leftOut += 1;
        else if ((form.match(WORD) ?? []).some((word) => word.toLowerCase() !== 'ben' && masked.includes(word))) {
          counts.missed[kind] += 1;
          missed.push(`${entry.name}: ${form}`);
        } else counts.masked += 1;
      }
    }
    const own = new Set(entry.name.split(' '));
    for (const page of pages) {
      counts.pages += 1;
      const masked = mask(page);
      const expected = (page.match(WORD) ?? []).filter((word) => own.has(word)).length;
      if (masked.split(LABEL).length - 1 > expected) {
        counts.othersMasked += 1;
        for (const word of new Set(page.match(WORD))) if (!own.has(word) && mask(word) === LABEL) others.add(`${entry.name}: ${word}`);
      }
      if (!stillNamed(masked)) continue;
      counts.pagesLeftOut += 1;
      for (const word of new Set(masked.match(WORD))) if (stillNamed(word)) needless.set(`${entry.name}: ${word}`, (needless.get(`${entry.name}: ${word}`) ?? 0) + 1);
    }
  }
  const all = (of: Record<string, number>) => Object.values(of).reduce((sum, n) => sum + n, 0);
  const share = (part: number, of: number) => Math.round((part / of) * 1000) / 10;
  const result = { ...counts, missedShare: share(all(counts.missed), all(counts.forms)), needlessShare: share(counts.pagesLeftOut, counts.pages) };
  if (process.env.SHOW_SPELLINGS) console.log(JSON.stringify({ result, missed, needless: [...needless], others: [...others] }, null, 1));
  return result;
}

describe('other spellings of a protected name, counted', () => {
  it('on the list the rules were tuned on', async () => {
    const { missedShare, needlessShare } = await measure(DEVELOPMENT, DEVELOPMENT_PAGES);
    expect(missedShare).toBeLessThanOrEqual(5);
    expect(needlessShare).toBeLessThanOrEqual(5);
  });

  it('on the list that was held back first', async () => {
    const { missedShare, needlessShare } = await measure(HELD_OUT, HELD_OUT_PAGES);
    expect(missedShare).toBeLessThanOrEqual(15);
    expect(needlessShare).toBeLessThanOrEqual(10);
  });

  it('on the list that was held back to the end', async () => {
    const { missedShare, needlessShare } = await measure(HELD_OUT_AGAIN, [...DEVELOPMENT_PAGES, ...HELD_OUT_PAGES]);
    expect(missedShare).toBeLessThanOrEqual(15);
    expect(needlessShare).toBeLessThanOrEqual(10);
  });
});
