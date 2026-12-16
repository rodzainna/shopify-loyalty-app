// The level a customer holds: the one with the highest threshold they reach.
// Thresholds are "at least", and the input order does not matter.
export function highestLevelReached<T extends { threshold: number }>(
  levels: readonly T[],
  value: number,
): T | undefined {
  let best: T | undefined;
  for (const level of levels) {
    // A comparison with NaN is false, so a missing value reaches nothing
    if (
      value >= level.threshold &&
      (!best || level.threshold > best.threshold)
    ) {
      best = level;
    }
  }
  return best;
}
