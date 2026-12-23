/**
 * Pairs whose first recorded call or transfer falls just before the incident. People who plan
 * something often start talking, or paying, shortly before it. It is a reason to look, not a finding.
 */
import type { ChartLink } from '../../cases/case-chart.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** How shortly before the incident a contact has to begin. A judgement call, not a measured figure. */
export const NEW_CONTACT_DAYS = 7;

export interface NewContact {
  kind: 'call' | 'money';
  source: string;
  target: string;
  firstAt: string;
  /** Records between the two up to the incident. */
  before: number;
}

/**
 * A pair counts only if one of the two has older records of the same kind. Without them the files
 * may simply start here, and everybody in them would look new.
 */
export function newContacts(links: ChartLink[], incidentAt: Date): NewContact[] {
  const incident = incidentAt.getTime();
  const opens = incident - NEW_CONTACT_DAYS * DAY_MS;
  const oldest = new Map<string, number>();
  const pairs = new Map<string, { kind: 'call' | 'money'; source: string; target: string; times: number[] }>();

  for (const { kind, source, target, events } of links) {
    if (kind !== 'call' && kind !== 'money') continue;
    const times = events.map((event) => Date.parse(event.at));
    if (times.length === 0) continue;
    const first = times.reduce((a, b) => Math.min(a, b));
    for (const end of [source, target]) {
      const key = `${kind}:${end}`;
      oldest.set(key, Math.min(oldest.get(key) ?? Infinity, first));
    }
    // A call back is the same contact.
    const key = `${kind}:${[source, target].sort().join('|')}`;
    const pair = pairs.get(key) ?? { kind, source, target, times: [] };
    pair.times.push(...times);
    pairs.set(key, pair);
  }

  return [...pairs.values()]
    .flatMap(({ kind, source, target, times }) => {
      const first = times.reduce((a, b) => Math.min(a, b));
      const seenEarlier = [source, target].some((end) => oldest.get(`${kind}:${end}`)! < opens);
      if (first < opens || first >= incident || !seenEarlier) return [];
      return [{ kind, source, target, firstAt: new Date(first).toISOString(), before: times.filter((t) => t < incident).length }];
    })
    .sort((a, b) => b.before - a.before || b.firstAt.localeCompare(a.firstAt));
}
