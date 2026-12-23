import { describe, it, expect } from 'bun:test';
import { calculateSourceReliability, explainReliabilityScore } from './source-reliability.service.js';

describe('Source Reliability', () => {
    it('scores BANK and CDR higher baseline than SOCIAL and HUMAN_INTEL', () => {
        const bank = calculateSourceReliability({ sourceType: 'BANK', corroborationCount: 0, historicalAccuracy: 0 });
        const cdr = calculateSourceReliability({ sourceType: 'CDR', corroborationCount: 0, historicalAccuracy: 0 });
        const social = calculateSourceReliability({ sourceType: 'SOCIAL', corroborationCount: 0, historicalAccuracy: 0 });
        const human = calculateSourceReliability({ sourceType: 'HUMAN_INTEL', corroborationCount: 0, historicalAccuracy: 0 });
        
        expect(bank).toBeGreaterThan(social);
        expect(cdr).toBeGreaterThan(human);
        expect(bank).toBeGreaterThan(cdr); // 0.95 vs 0.90
    });

    it('caps corroboration bonus at 0.3 even with very high corroborationCount', () => {
        const noCorrob = calculateSourceReliability({ sourceType: 'HUMAN_INTEL', corroborationCount: 0, historicalAccuracy: 0 });
        const maxCorrob = calculateSourceReliability({ sourceType: 'HUMAN_INTEL', corroborationCount: 3, historicalAccuracy: 0 });
        const excessCorrob = calculateSourceReliability({ sourceType: 'HUMAN_INTEL', corroborationCount: 10, historicalAccuracy: 0 });
        
        // 0.1 per count, capped at 0.3
        expect(maxCorrob - noCorrob).toBeCloseTo(0.3);
        expect(excessCorrob).toBeCloseTo(maxCorrob);
    });

    it('caps final score at 1.0', () => {
        // High baseline + high corroboration + high historical accuracy -> should cap at 1.0
        const maxScore = calculateSourceReliability({ sourceType: 'BANK', corroborationCount: 10, historicalAccuracy: 1.0 });
        expect(maxScore).toBe(1.0);
    });

    it('explains reliability score correctly across branches', () => {
        const low = explainReliabilityScore(0.4, { sourceType: 'SOCIAL', corroborationCount: 0, historicalAccuracy: 0 });
        expect(low).toContain('Low confidence');
            
        const highCorrob = explainReliabilityScore(0.8, { sourceType: 'CDR', corroborationCount: 2, historicalAccuracy: 0.8 });
        expect(highCorrob).toContain('High confidence');
        expect(highCorrob).toContain('corroborated across 2 other records');
            
        const moderate = explainReliabilityScore(0.6, { sourceType: 'CCTV', corroborationCount: 0, historicalAccuracy: 0.8 });
        expect(moderate).toContain('Moderate confidence');
        expect(moderate).toContain('no independent corroboration yet');
    });
});
