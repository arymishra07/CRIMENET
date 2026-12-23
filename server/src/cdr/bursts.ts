export interface Burst {
  windowStart: Date;
  windowEnd: Date;
  callCount: number;
}

/**
 * Stretches with at least `threshold` calls inside `windowMs` of the first one. Each call is
 * counted in one burst only. `times` must be in ascending order.
 */
export function groupBursts(times: Date[], windowMs: number, threshold: number): Burst[] {
  const bursts: Burst[] = [];
  let first = 0;
  while (first < times.length) {
    let last = first;
    while (last + 1 < times.length && times[last + 1]!.getTime() - times[first]!.getTime() <= windowMs) last++;
    const callCount = last - first + 1;
    if (callCount >= threshold) {
      bursts.push({ windowStart: times[first]!, windowEnd: times[last]!, callCount });
      first = last + 1;
    } else {
      first++;
    }
  }
  return bursts;
}
