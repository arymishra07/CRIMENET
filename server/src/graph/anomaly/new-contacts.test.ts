import { describe, expect, it } from 'bun:test';
import type { ChartLink } from '../../cases/case-chart.service.js';
import { newContacts } from './new-contacts.js';

const INCIDENT = new Date('2026-12-10T22:00:00Z');
const link = (source: string, target: string, days: string[], kind: ChartLink['kind'] = 'call'): ChartLink => ({
  id: `${kind}:${source}>${target}`, source, target, kind, note: null, confirmed: true, evidenceIds: [],
  events: days.map((day) => ({ at: `${day}T10:00:00.000Z`, evidenceId: null })),
});

describe('contacts that began just before the incident', () => {
  it('finds a pair first in touch that week, counting calls both ways up to the incident', () => {
    const links = [
      link('a', 'old', ['2026-11-01', '2026-12-09']),
      link('a', 'new', ['2026-12-08', '2026-12-12']),
      link('new', 'a', ['2026-12-09']),
    ];
    expect(newContacts(links, INCIDENT)).toEqual([
      { kind: 'call', source: 'a', target: 'new', firstAt: '2026-12-08T10:00:00.000Z', before: 2 },
    ]);
  });

  it('says nothing when the records themselves only start that week', () => {
    expect(newContacts([link('a', 'b', ['2026-12-08']), link('a', 'c', ['2026-12-09'])], INCIDENT)).toEqual([]);
  });

  it('leaves out contacts that began long before or only afterwards', () => {
    const links = [link('a', 'b', ['2026-11-01', '2026-12-09']), link('a', 'c', ['2026-12-11'])];
    expect(newContacts(links, INCIDENT)).toEqual([]);
  });

  it('does not take old calls as proof that a first payment is new', () => {
    const calls = link('a', 'b', ['2026-11-01']);
    expect(newContacts([calls, link('a', 'c', ['2026-12-09'], 'money')], INCIDENT)).toEqual([]);
    expect(newContacts([link('a', 'x', ['2026-11-01'], 'money'), link('a', 'c', ['2026-12-09'], 'money')], INCIDENT)).toHaveLength(1);
  });

  it('puts the busiest new contact first', () => {
    const links = [link('a', 'old', ['2026-11-01']), link('a', 'x', ['2026-12-09']), link('a', 'y', ['2026-12-05', '2026-12-06'])];
    expect(newContacts(links, INCIDENT).map((c) => c.target)).toEqual(['y', 'x']);
  });
});
