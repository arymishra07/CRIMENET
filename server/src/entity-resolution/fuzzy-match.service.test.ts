import { describe, it, expect } from 'bun:test';
import { getFuzzyScore } from './fuzzy-match.service.js';

describe('getFuzzyScore', () => {
    it('scores identical strings as 1', () => {
        expect(getFuzzyScore('mohammed', 'mohammed')).toBe(1);
        expect(getFuzzyScore('a', 'a')).toBe(1);
    });

    it('scores completely different strings low', () => {
        expect(getFuzzyScore('john', 'qwerty')).toBeLessThan(0.2);
    });

    it('scores empty strings as 0', () => {
        expect(getFuzzyScore('', 'something')).toBe(0);
        expect(getFuzzyScore('something', '')).toBe(0);
        expect(getFuzzyScore('', '')).toBe(0);
    });

    it('is case-insensitive and trims whitespace', () => {
        expect(getFuzzyScore(' Mohammed ', 'MOHAMMED')).toBe(1);
        expect(getFuzzyScore('\tJohn\n', 'john')).toBe(1);
    });

    it('scores near-misses appropriately high', () => {
        // 'mohammad' vs 'mohammed' -> 1 char diff over 8 length -> 0.875
        expect(getFuzzyScore('mohammad', 'mohammed')).toBeCloseTo(0.875);
        // 'jon' vs 'john' -> 1 char missing over 4 length -> 0.75
        expect(getFuzzyScore('jon', 'john')).toBeCloseTo(0.75);
    });
});
