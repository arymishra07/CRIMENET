import { describe, expect, it } from 'bun:test';
import { threatAlerts } from './threat-rules.js';

const quiet = { denialsLast5m: 0, exportsLast5m: 0, exportsLast30d: 0 };

describe('threatAlerts', () => {
  it('says nothing about ordinary work, including three exports', () => {
    expect(threatAlerts({ ...quiet, exportsLast5m: 3, exportsLast30d: 3 })).toEqual([]);
  });

  it('flags repeated refusals', () => {
    expect(threatAlerts({ ...quiet, denialsLast5m: 5 }).map((a) => a.kind)).toEqual(['REPEATED_DENIALS']);
  });

  it('flags a burst of exports as critical and a heavy month as high', () => {
    expect(threatAlerts({ ...quiet, exportsLast5m: 10, exportsLast30d: 10 })[0]?.severity).toBe('CRITICAL');
    expect(threatAlerts({ ...quiet, exportsLast30d: 51 })[0]?.severity).toBe('HIGH');
  });
});
