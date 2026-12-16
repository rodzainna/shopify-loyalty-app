import { isRunningOn, isValidTimeZone, localDate } from "./dates";
import type { Campaign, CampaignProgress, OrderRecord } from "./types";

export interface NetOrder {
  counted: boolean;
  spendMinor: number;
  items: number;
}

// A bad webhook value (negative, NaN) must not add to progress
function amount(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

// What an order is worth now: refunds come off spend and items (never below
// zero), and a cancelled, unpaid or fully refunded order does not count. Fully
// refunded means every item was refunded; an order with no items never counts.
export function netOrder(order: OrderRecord): NetOrder {
  const placedSpend = amount(order.spendMinor);
  const placedItems = amount(order.items);
  let refundedSpend = 0;
  let refundedItems = 0;
  for (const refund of order.refunds) {
    refundedSpend += amount(refund.spendMinor);
    refundedItems += amount(refund.items);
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

function isNewer(a: Campaign, b: Campaign): boolean {
  if (a.startDate !== b.startDate) return a.startDate > b.startDate;
  if (createdTime(a) !== createdTime(b)) return createdTime(a) > createdTime(b);
  return a.id > b.id;
}

// Progress is rebuilt from the stored orders every time, never kept as a
// running counter, so repeats, refunds and edited campaigns give one answer.
// The live measure (items in the cart now) has no history and is skipped.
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

  // One entry per campaign: if a caller passes several revisions, the highest wins
  const latest = new Map<string, Campaign>();
  for (const c of campaigns) {
    const seen = latest.get(c.id);
    if (!seen || c.revision > seen.revision) latest.set(c.id, c);
  }
  const history = [...latest.values()].filter(
    (c) => c.measure !== "cart_items",
  );
  const totals = new Map<string, number>(history.map((c) => [c.id, 0]));

  for (const order of orders) {
    const net = netOrder(order);
    if (!net.counted) continue;
    const day = localDate(order.processedAt, timeZone);
    if (day === undefined) continue;

    const inWindow = history.filter((c) => isRunningOn(c, day));
    // Switch 2 off keeps the order to itself: the newest such campaign gets it
    const exclusive = inWindow.filter((c) => !c.shareProgress);
    const receivers = exclusive.length
      ? [exclusive.reduce((best, c) => (isNewer(c, best) ? c : best))]
      : inWindow;

    for (const campaign of receivers) {
      const credit =
        campaign.measure === "spend"
          ? net.spendMinor
          : campaign.measure === "items"
            ? net.items
            : 1;
      totals.set(campaign.id, (totals.get(campaign.id) ?? 0) + credit);
    }
  }

  return history
    .map((c) => ({
      campaignId: c.id,
      revision: c.revision,
      value: totals.get(c.id) ?? 0,
    }))
    .sort((a, b) => (a.campaignId < b.campaignId ? -1 : 1));
}
