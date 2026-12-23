import { describe, it, expect } from 'bun:test';
import { classifyConfidence } from './resolution-confidence.js';

describe('classifyConfidence', () => {
    const textThresholds = { high: 0.90, medium: 0.80 };
    const faceThresholds = { high: 0.85, medium: 0.70 };

    it('classifies at and around text threshold boundaries correctly', () => {
        // High
        expect(classifyConfidence(0.95, textThresholds)).toBe('HIGH');
        expect(classifyConfidence(0.90, textThresholds)).toBe('HIGH'); // Exactly at high boundary

        // Medium
        expect(classifyConfidence(0.899, textThresholds)).toBe('MEDIUM'); // Just below high
        expect(classifyConfidence(0.85, textThresholds)).toBe('MEDIUM');
        expect(classifyConfidence(0.80, textThresholds)).toBe('MEDIUM'); // Exactly at medium boundary

        // Low
        expect(classifyConfidence(0.799, textThresholds)).toBe('LOW'); // Just below medium
        expect(classifyConfidence(0.50, textThresholds)).toBe('LOW');
    });

    it('classifies at and around face threshold boundaries correctly', () => {
        // High
        expect(classifyConfidence(0.99, faceThresholds)).toBe('HIGH');
        expect(classifyConfidence(0.85, faceThresholds)).toBe('HIGH'); // Exactly at high boundary

        // Medium
        expect(classifyConfidence(0.849, faceThresholds)).toBe('MEDIUM'); // Just below high
        expect(classifyConfidence(0.70, faceThresholds)).toBe('MEDIUM'); // Exactly at medium boundary

        // Low
        expect(classifyConfidence(0.699, faceThresholds)).toBe('LOW'); // Just below medium
        expect(classifyConfidence(0.20, faceThresholds)).toBe('LOW');
    });
});
