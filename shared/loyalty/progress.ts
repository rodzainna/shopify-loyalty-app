import { isRunningOn, isValidTimeZone, localDate } from "./dates";
import { compareText } from "./text";
import type { Campaign, CampaignProgress, Measure, OrderRecord } from "./types";

export interface NetOrder {
  counted: boolean;
  spendMinor: number;
  items: number;
}

// A bad webhook value (negative, NaN) must not add to progress
function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// What an order is worth now: refunds come off spend and items (never below
// zero), and a cancelled, unpaid or fully refunded order does not count. Fully
// refunded means every item was refunded; an order with no items never counts.
export function netOrder(order: OrderRecord): NetOrder {
  const placedSpend = nonNegative(order.spendMinor);
  const placedItems = nonNegative(order.items);
  let refundedSpend = 0;
  let refundedItems = 0;
  for (const refund of order.refunds) {
    refundedSpend += nonNegative(refund.spendMinor);
    refundedItems += nonNegative(refund.items);
  }
  const spendMinor = Math.max(0, placedSpend - refundedSpend);
  const items = Math.max(0, placedItems - refundedItems);

  // Money-only refunds count too: an order that had spend and now has none is gone
  const counted =
    order.paidAt !== null &&
    order.cancelledAt === null &&
    placedItems >= 1 &&
    items >= 1 &&
    !(placedSpend > 0 && spendMinor === 0);
  return { counted, spendMinor, items };
}

// ISO strings in different forms do not sort as text, so compare instants
function createdTime(campaign: Campaign): number {
  return Date.parse(campaign.createdAt) || 0;
}

// Newest start wins; the same start goes to the later creation, then the higher id
function isNewer(a: Campaign, b: Campaign): boolean {
  if (a.startDate !== b.startDate) return a.startDate > b.startDate;
  if (createdTime(a) !== createdTime(b)) return createdTime(a) > createdTime(b);
  return a.id > b.id;
}

// One entry per campaign: if a caller passes several revisions, the highest wins
function latestRevisions(campaigns: readonly Campaign[]): Campaign[] {
  const latest = new Map<string, Campaign>();
  for (const campaign of campaigns) {
    const seen = latest.get(campaign.id);
    if (!seen || campaign.revision > seen.revision) {
      latest.set(campaign.id, campaign);
    }
  }
  return [...latest.values()];
}

// Switch 2: an order counts toward every running campaign, unless some of them
// keep their orders to themselves; then the newest of those gets it alone.
function receiversOf(running: readonly Campaign[]): readonly Campaign[] {
  const exclusive = running.filter((c) => !c.shareProgress);
  return exclusive.length
    ? [exclusive.reduce((best, c) => (isNewer(c, best) ? c : best))]
    : running;
}

// The measures worked out from stored orders; cart_items is live, with no history
const HISTORY_MEASURES: readonly Measure[] = ["spend", "orders", "items"];

// What one counted order adds to a campaign's progress
function creditFor(measure: Measure, net: NetOrder): number {
  switch (measure) {
    case "spend":
      return net.spendMinor;
    case "items":
      return net.items;
    case "orders":
      return 1;
    case "cart_items":
      // Live in the cart, no history: never credited from orders
      return 0;
  }
}

// Progress is rebuilt from the stored orders every time, never kept as a
// running counter, so repeats, refunds and edited campaigns give one answer.
// The live measure (items in the cart now) has no history and is skipped, and so
// is a campaign whose stored measure is unknown: it gets no row at all, so callers
// must not assume one row per campaign.
// Pass one record per order (the table's unique key). A bad shop timezone
// throws, because it would otherwise report zero for everyone; an order whose
// date cannot be read is skipped, and intake checks dates before storing.
export function computeProgress(
  orders: readonly OrderRecord[],
  campaigns: readonly Campaign[],
  timeZone: string,
): CampaignProgress[] {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError(`Unknown timezone: "${timeZone}"`);
  }

  // Stored data is not trusted to match the types: a campaign whose measure is
  // not a known one is left out, rather than reporting a made-up number.
  const history = latestRevisions(campaigns).filter((c) =>
    HISTORY_MEASURES.includes(c.measure),
  );
  const totals = new Map<string, number>(history.map((c) => [c.id, 0]));

  for (const order of orders) {
    const net = netOrder(order);
    if (!net.counted) continue;
    const day = localDate(order.processedAt, timeZone);
    if (day === undefined) continue;

    const running = history.filter((c) => isRunningOn(c, day));
    for (const campaign of receiversOf(running)) {
      const credit = creditFor(campaign.measure, net);
      totals.set(campaign.id, (totals.get(campaign.id) ?? 0) + credit);
    }
  }

  return history
    .map((c) => ({
      campaignId: c.id,
      revision: c.revision,
      value: totals.get(c.id) ?? 0,
    }))
    .sort((a, b) => compareText(a.campaignId, b.campaignId));
}
