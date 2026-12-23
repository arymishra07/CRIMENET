import { describe, expect, it } from 'bun:test';
import { page } from '../../test/fixtures/finance/pages.js';
import { readDocument } from './document-reader.js';
import { inReadingOrder } from './hindi-order.js';

const read = (...lines: string[]) => inReadingOrder([page(1, lines)]).pages[0]!.words.map(({ text }) => text).join(' ');

describe('Hindi text that a PDF holds in the order it is drawn', () => {
  it('is put into the order it is read in, when the paper shows that it is drawn text', () => {
    expect(read('िदनांक रािश सिहत फमर् हाडर्वेयर कायार्लय िस्थित')).toBe('दिनांक राशि सहित फर्म हार्डवेयर कार्यालय स्थिति');
  });

  it('is left alone when it already is, or when nothing or both ways are shown', () => {
    for (const text of ['दिनांक राशि सहित फर्म हार्डवेयर', 'सिहत हाडर्वेयर', 'िदनांक राशि सिहत', 'Total 12']) expect(read(text)).toBe(text);
  });
});

describe('a name in Hindi', () => {
  const issuer = (name: string, ...more: string[]) => {
    const paper = readDocument({ pageCount: 1, pages: [page(1, ['Tax Invoice', `Seller: ${name}`, ...more])] });
    return [paper.issuer, paper.unknown.issuer];
  };
  it('is unknown when its letters can be in either order and the paper does not show which', () => {
    expect(issuer('गोदावरी हाडर्वेयर')).toEqual([null, 'UNREADABLE']);
    expect(issuer('गोदावरी हाडर्वेयर', 'िदनांक')).toEqual(['गोदावरी हार्डवेयर', undefined]);
    expect(issuer('गोदावरी हार्डवेयर', 'राशि')).toEqual(['गोदावरी हार्डवेयर', undefined]);
    expect(issuer('गोवर्धन भंडार')).toEqual([null, 'UNREADABLE']);
    // These are no words in the other order.
    for (const name of ['नर्मदा बीज', 'विनायक टाइल्स', 'गोदावरी हार्डवेयर', 'डेल्टा पेपर']) expect(issuer(name)).toEqual([name, undefined]);
  });
});
