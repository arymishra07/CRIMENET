import { describe, it, expect } from 'bun:test';
import { getIndianNameVariantScore } from './name-variant-match.service.js';

describe('getIndianNameVariantScore', () => {
    it('returns 0 if either string is empty', () => {
        expect(getIndianNameVariantScore('', 'name')).toBe(0);
        expect(getIndianNameVariantScore('name', '')).toBe(0);
    });

    it('scores known transliteration-variant pairs higher than plain fuzzy', () => {
        // Without normalization, "Mohammed Khan" vs "Mohd Khan" is:
        // dist("mohammed khan", "mohd khan") = 4 missing characters.
        // length 13. dist 4. score = 1 - 4/13 = 0.69 (which is < 0.80 medium threshold).
        // With normalization, 'mohd' -> 'mohammed', so it becomes "mohammed khan" vs "mohammed khan" = 1.0.
        expect(getIndianNameVariantScore('Mohammed Khan', 'Mohd Khan')).toBe(1.0);
        expect(getIndianNameVariantScore('muhammad', 'mohd')).toBe(1.0);
    });

    it('handles consonant doubling and v/w interchange', () => {
        // e.g. "Vishwanath" vs "Visvanath" vs "Vishwvanath"
        // 'w' -> 'v', 'sh' -> 's'.
        // "Vishwa" -> "visva" (after w->v, sh->s)
        // "Visva" -> "visva"
        expect(getIndianNameVariantScore('Vishwa', 'Visva')).toBe(1.0);
        
        // doubled consonants
        // "Sunita" vs "Sunnita"
        // "nn" -> "n"
        expect(getIndianNameVariantScore('Sunita', 'Sunnita')).toBe(1.0);
    });

    it('handles ee/i and oo/u vowel interchanges', () => {
        // "Pooja" vs "Puja"
        // "oo" -> "u", "Pooja" -> "puja"
        expect(getIndianNameVariantScore('Pooja', 'Puja')).toBe(1.0);

        // "Meera" vs "Mira"
        // "ee" -> "i", "Meera" -> "mira"
        expect(getIndianNameVariantScore('Meera', 'Mira')).toBe(1.0);
    });
});
