import { describe, expect, it } from 'bun:test';
import { metaphone } from 'metaphone';
import { scoreMatch, type Signals } from './secondary-signal.service.js';

const NOTHING: Signals = {
  sharedPhones: 0, sharedAccounts: 0, sharedVehicles: 0, sameDateOfBirth: null, caseOverlap: false, nearby: false, faceSimilarity: null,
};
const named = (name: string) => ({ name, phoneticLat: metaphone(name), phoneticIndic: null });
const score = (a: string, b: string, signals: Partial<Signals> = {}) => scoreMatch(named(a), named(b), { ...NOTHING, ...signals });

describe('scoring two records as one person', () => {
  it('does not call the same name alone a strong match', () => {
    expect(score('ravi kumar', 'ravi kumar')).toMatchObject({ score: 0.85, tier: 'MEDIUM', method: 'FUZZY' });
    expect(score('ravi kumar', 'ravi kumar', { nearby: true })?.tier).toBe('MEDIUM');
  });

  it.each([
    ['a phone', { sharedPhones: 1 }],
    ['an account', { sharedAccounts: 1 }],
    ['a vehicle', { sharedVehicles: 1 }],
    ['a face', { faceSimilarity: 0.6 }],
    ['a date of birth', { sameDateOfBirth: true }],
    ['a case', { caseOverlap: true }],
  ] as Array<[string, Partial<Signals>]>)('ranks the same name higher when they also share %s', (_what, signals) => {
    const match = score('ravi kumar', 'ravi kumar', signals)!;
    expect(match).toMatchObject({ tier: 'HIGH', method: 'SECONDARY_SIGNAL' });
    expect(match.score).toBeGreaterThan(score('ravi kumar', 'ravi kumar')!.score);
  });

  it('ranks different dates of birth lower, and drops a name that only sounds alike', () => {
    expect(score('ravi kumar', 'ravi kumar', { sameDateOfBirth: false })).toBeNull();
    expect(score('ravi kumar', 'ravi kumar', { sameDateOfBirth: false, sharedPhones: 1 })).toMatchObject({ score: 0.85, tier: 'MEDIUM' });
  });

  it('offers part of a name only beside a shared number or face', () => {
    expect(score('ravi', 'ravi kumar')).toBeNull();
    expect(score('ravi', 'ravi kumar', { caseOverlap: true, nearby: true })).toBeNull();
    expect(score('ravi', 'ravi kumar', { sharedPhones: 1 })).toMatchObject({ score: 0.75, tier: 'LOW' });
  });

  it('does not offer two different names, whatever they share', () => {
    expect(score('sunita devi', 'ravi kumar', { sharedPhones: 2, sharedVehicles: 1, caseOverlap: true })).toBeNull();
  });

  it('explains the score without quoting what was shared', () => {
    const { explanation, score: total } = score('ravi kumar', 'ravi kumar', { sharedPhones: 1 })!;
    expect(explanation).toEqual({ ...NOTHING, sharedPhones: 1, fuzzyScore: 1, finalScore: total });
  });
});
