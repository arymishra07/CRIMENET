export interface Movement {
  amount: number;
  at: Date;
  incoming: boolean;
}

/**
 * How much of what went out had arrived in the `windowMs` before it. A rupee received is
 * counted against one payment only, so the answer never exceeds what came in.
 * `movements` must be in time order.
 */
export function passedThrough(movements: Movement[], windowMs: number): number {
  const credits: { left: number; at: number }[] = [];
  let total = 0;
  for (const move of movements) {
    const at = move.at.getTime();
    if (move.incoming) {
      credits.push({ left: move.amount, at });
      continue;
    }
    let owed = move.amount;
    for (const credit of credits) {
      if (owed <= 0) break;
      if (credit.left <= 0 || at - credit.at >= windowMs || at < credit.at) continue;
      const used = Math.min(credit.left, owed);
      credit.left -= used;
      owed -= used;
      total += used;
    }
  }
  return total;
}
