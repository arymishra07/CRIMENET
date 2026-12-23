import { getFuzzyScore } from './fuzzy-match.service.js';

/**
 * A pragmatic normalization heuristic for common Indian name transliteration variants.
 * This is not a full phonetic model. It's designed to catch common spelling
 * variances (e.g., Mohammed/Muhammad/Mohd) before applying Levenshtein fuzzy matching.
 * 
 * TODO: A good candidate for replacement by a proper Indic-transliteration library
 * if one is adopted later.
 */
export function getIndianNameVariantScore(a: string, b: string): number {
    if (!a || !b) return 0;

    const normalize = (name: string) => {
        let n = name.toLowerCase().trim();
        // Normalization substitutions for common Indian name variants
        n = n.replace(/\b(mohammed|muhammad|mohammad|mohd)\b/g, 'mohammed');
        n = n.replace(/w/g, 'v');
        n = n.replace(/ee/g, 'i');
        n = n.replace(/oo/g, 'u');
        n = n.replace(/sh/g, 's');
        n = n.replace(/ph/g, 'f');
        // Reduce doubled consonants to single
        n = n.replace(/([b-df-hj-np-tv-z])\1+/g, '$1');
        return n;
    };

    const normA = normalize(a);
    const normB = normalize(b);
    
    return getFuzzyScore(normA, normB);
}
