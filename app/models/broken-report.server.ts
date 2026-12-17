// A campaign that cannot be read is logged once, not on every page load. It is
// logged again if the reason changes, or if it was fixed and breaks again. Reports
// are kept per shop: shops share this process, and one shop's page load must not
// forget another's.
const reported = new Map<string, Map<string, string>>();

export function resetBrokenReport(): void {
  reported.clear();
}

export function reportBroken(
  shop: string,
  broken: readonly { id: string; problem: string }[],
): void {
  if (broken.length === 0) {
    reported.delete(shop);
    return;
  }
  const before = reported.get(shop) ?? new Map<string, string>();
  const now = new Map<string, string>();
  for (const { id, problem } of broken) {
    now.set(id, problem);
    if (before.get(id) !== problem) {
      console.error(`A campaign cannot be read (${shop}): ${problem}`);
    }
  }
  // Campaigns that are no longer broken are forgotten, so a new break is logged
  reported.set(shop, now);
}
