import { describe, expect, it } from 'bun:test';
import { severityOf, toRisk } from './zone-risk.service.js';

describe('zone scoring', () => {
  it('weighs a hand-typed offence by the word it contains', () => {
    expect(severityOf('Armed robbery')).toBe(severityOf('ROBBERY'));
    expect(severityOf('Theft of a two-wheeler')).toBe(2);
    expect(severityOf('Public nuisance')).toBe(1);
  });

  it('does not paint a single theft red, and tops out at one', () => {
    expect(toRisk(2).band).toBe('GREEN');
    expect(toRisk(5).band).toBe('AMBER');
    expect(toRisk(10)).toEqual({ riskScore: 1, band: 'RED' });
    expect(toRisk(40).riskScore).toBe(1);
  });

  it('puts 0.33 and 0.66 in amber and starts red above 0.66', () => {
    expect(toRisk(3.29).band).toBe('GREEN');
    expect(toRisk(3.3)).toEqual({ riskScore: 0.33, band: 'AMBER' });
    expect(toRisk(6.6)).toEqual({ riskScore: 0.66, band: 'AMBER' });
    expect(toRisk(6.61).band).toBe('RED');
  });
});
