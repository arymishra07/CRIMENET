/** A correction beside the two readings of a page. All papers are invented. */
import { describe, expect, it } from 'bun:test';
import type { PageCheck } from '../parsers/pdf/compare-readings.js';
import { compareWithPage, withCorrections, type Correction, type StoredPage } from './correct-value.js';
import type { DocumentReading } from './document-reader.js';

const word = (text: string, top: number) => ({ text, x0: 100, x1: 180, top, bottom: top + 10 });
const checked = (change: Partial<PageCheck> = {}): PageCheck => ({ notCompared: null, same: 2, values: [], ...change });
const page = (textCheck: PageCheck | null = checked()): StoredPage => ({ page: 1, width: 595, height: 842, rotation: 0, textCheck, words: [word('1,05,000.00', 100), word('1,28,900.00', 200)] });
const rect: [number, number, number, number] = [100, 200, 180, 210];
const own = [{ value: '128900.00', place: { kind: 'page' as const, page: 1, rect } }];
const total = (value: string, place: Correction['place'] = { page: 1, rect }): Correction => ({ field: 'total', value, place });
const differs = (unclear = false) => checked({ values: [{ kind: 'amount', status: 'different', file: '1,28,900.00', picture: '1,23,900.00', rect, ...(unclear && { unclear: true as const }) }] });
const codeOf = (correction: Correction, on: StoredPage | null, places = own) => compareWithPage(correction, on, places).code;

describe('a correction beside the page', () => {
  it('matches when one of the two readings has it where the reader took its value from', () => {
    expect(compareWithPage(total('123900.00'), page(differs()), own)).toMatchObject({ state: 'MATCHES', text: '1,28,900.00', picture: '1,23,900.00' });
    expect(codeOf(total('123900.00', { page: 1, rect: null }), page(differs()))).toBe('FOUND_THERE');
  });
  it('does not match when both say something else', () => expect(codeOf(total('124900.00'), page())).toBe('BOTH_SAY_OTHERWISE'));
  it('is not compared where the value stands elsewhere, or the reader found none', () => {
    expect(codeOf(total('105000.00', { page: 1, rect: null }), page())).toBe('OTHER_PLACE');
    expect(codeOf(total('105000.00', { page: 1, rect: [100, 100, 180, 110] }), page())).toBe('OTHER_PLACE');
    expect(codeOf(total('128900.00'), page(), [])).toBe('OTHER_PLACE');
  });
  it('is not compared where nothing certain was read', () => {
    expect(codeOf(total('123900.00'), null)).toBe('PAGE_NOT_READ');
    expect(codeOf(total('123900.00'), { ...page(), words: [] })).toBe('PAGE_NOT_READ');
    expect(codeOf(total('123900.00'), page(differs(true)))).toBe('PICTURE_NOT_CLEAR');
  });
});

describe('a reading with corrections', () => {
  const reading = { total: 12890000n, revision: null, unknown: { revision: 'NOT_FOUND' }, pages: { count: 1, withoutText: [], uncertain: [1], missing: [] } } as unknown as DocumentReading;
  it('leaves the reading itself alone', () => {
    const changed = withCorrections(reading, [total('123900.00'), { field: 'revision', value: '0', place: { page: 1, rect: null } }], [page(differs())]);
    expect(changed).toMatchObject({ total: 12390000n, revision: '0', unknown: {}, pages: { uncertain: [] } });
    expect(reading).toMatchObject({ total: 12890000n, revision: null, unknown: { revision: 'NOT_FOUND' }, pages: { uncertain: [1] } });
  });
  it('keeps a page uncertain unless every difference on it is settled by one of its readings', () => {
    expect(withCorrections(reading, [total('124900.00')], [page(differs())]).pages.uncertain).toEqual([1]);
    expect(withCorrections(reading, [total('123900.00')], [page({ ...differs(), fromPicture: true })]).pages.uncertain).toEqual([1]);
  });
});
