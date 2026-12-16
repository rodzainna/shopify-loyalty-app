import { describe, expect, it } from "vitest";
import { computeProgress, netOrder } from "./progress";
import type { Campaign, Level, OrderRecord } from "./types";

const levels: Level[] = [{ threshold: 1, reward: { kind: "free_shipping" } }];

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: "A",
    revision: 1,
    createdAt: "2026-11-01T00:00:00Z",
    name: "A",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-30",
    stackRewards: true,
    shareProgress: true,
    levels,
    ...overrides,
  };
}

function order(overrides: Partial<OrderRecord> = {}): OrderRecord {
  return {
    orderId: "1",
    processedAt: "2026-12-05T12:00:00Z",
    paidAt: "2026-12-05T12:00:05Z",
    cancelledAt: null,
    spendMinor: 10_000,
    items: 2,
    refunds: [],
    ...overrides,
  };
}

const value = (
  orders: OrderRecord[],
  campaigns: Campaign[],
  id: string,
  timeZone = "UTC",
) =>
  computeProgress(orders, campaigns, timeZone).find((p) => p.campaignId === id)
    ?.value;

describe("netOrder", () => {
  it("counts a paid order as it was placed", () => {
    expect(netOrder(order())).toEqual({
      counted: true,
      spendMinor: 10_000,
      items: 2,
    });
  });

  it("does not count an order that is not paid yet", () => {
    expect(netOrder(order({ paidAt: null })).counted).toBe(false);
  });

  it("does not count a cancelled order, even if it was paid", () => {
    const cancelled = order({ cancelledAt: "2026-12-06T00:00:00Z" });
    expect(netOrder(cancelled).counted).toBe(false);
  });

  it("takes a partial refund off spend and items, and still counts the order", () => {
    const partial = order({ refunds: [{ spendMinor: 4_000, items: 1 }] });
    expect(netOrder(partial)).toEqual({
      counted: true,
      spendMinor: 6_000,
      items: 1,
    });
  });

  it("adds up several refunds", () => {
    const refunds = [
      { spendMinor: 1_000, items: 0 },
      { spendMinor: 2_000, items: 1 },
    ];
    const net = netOrder(order({ refunds }));
    expect(net.spendMinor).toBe(7_000);
    expect(net.items).toBe(1);
  });

  it("stops counting an order when every item is refunded", () => {
    const full = order({ refunds: [{ spendMinor: 10_000, items: 2 }] });
    expect(netOrder(full).counted).toBe(false);
    // Two refunds that together take every item
    const two = order({
      refunds: [
        { spendMinor: 5_000, items: 1 },
        { spendMinor: 5_000, items: 1 },
      ],
    });
    expect(netOrder(two).counted).toBe(false);
  });

  it("never goes below zero when a refund is larger than the order", () => {
    const over = order({ refunds: [{ spendMinor: 99_999, items: 9 }] });
    expect(netOrder(over)).toEqual({ counted: false, spendMinor: 0, items: 0 });
  });

  it("does not count an order with no countable items, such as a gift card", () => {
    expect(netOrder(order({ items: 0, spendMinor: 0 })).counted).toBe(false);
  });
});

describe("netOrder: bad numbers and money-only refunds", () => {
  it("stops counting an order whose whole spend was refunded without items", () => {
    const moneyBack = order({ refunds: [{ spendMinor: 10_000, items: 0 }] });
    expect(netOrder(moneyBack).counted).toBe(false);
  });

  it("still counts a free order (spend 0) that was never refunded", () => {
    expect(netOrder(order({ spendMinor: 0 })).counted).toBe(true);
  });

  it("ignores negative or non-numeric refund values", () => {
    const refunds = [
      { spendMinor: -2_000, items: -1 },
      { spendMinor: Number.NaN, items: Number.NaN },
    ];
    expect(netOrder(order({ refunds }))).toEqual({
      counted: true,
      spendMinor: 10_000,
      items: 2,
    });
  });

  it("treats a negative or non-numeric order amount as zero", () => {
    const net = netOrder(order({ spendMinor: Number.NaN, items: -3 }));
    expect(net).toEqual({ counted: false, spendMinor: 0, items: 0 });
  });
});

describe("computeProgress: measures", () => {
  const orders = [
    order({ orderId: "1", spendMinor: 10_000, items: 2 }),
    order({ orderId: "2", spendMinor: 5_000, items: 3 }),
  ];

  it("adds up spend", () => {
    expect(value(orders, [campaign({ measure: "spend" })], "A")).toBe(15_000);
  });

  it("counts orders", () => {
    expect(value(orders, [campaign({ measure: "orders" })], "A")).toBe(2);
  });

  it("adds up items", () => {
    expect(value(orders, [campaign({ measure: "items" })], "A")).toBe(5);
  });

  it("uses net amounts after a partial refund", () => {
    const refunded = [
      order({ orderId: "1", refunds: [{ spendMinor: 4_000, items: 1 }] }),
    ];
    expect(value(refunded, [campaign({ measure: "spend" })], "A")).toBe(6_000);
    expect(value(refunded, [campaign({ measure: "items" })], "A")).toBe(1);
    expect(value(refunded, [campaign({ measure: "orders" })], "A")).toBe(1);
  });

  it("drops a fully refunded order from every measure", () => {
    const gone = [
      order({ orderId: "1", refunds: [{ spendMinor: 10_000, items: 2 }] }),
    ];
    for (const measure of ["spend", "orders", "items"] as const) {
      expect(value(gone, [campaign({ measure })], "A")).toBe(0);
    }
  });

  it("is zero with no orders, and still reports the campaign", () => {
    expect(computeProgress([], [campaign()], "UTC")).toEqual([
      { campaignId: "A", revision: 1, value: 0 },
    ]);
  });

  it("skips the live measure, which has no history", () => {
    const live = campaign({ measure: "cart_items" });
    expect(computeProgress(orders, [live], "UTC")).toEqual([]);
  });

  it("carries the revision so stale progress can be told apart", () => {
    const [progress] = computeProgress(
      orders,
      [campaign({ revision: 7 })],
      "UTC",
    );
    expect(progress?.revision).toBe(7);
  });
});

describe("computeProgress: windows", () => {
  const a = campaign({ startDate: "2026-12-10", endDate: "2026-12-15" });

  it("counts orders on the first and the last day", () => {
    const orders = [
      order({ orderId: "1", processedAt: "2026-12-10T00:00:00Z" }),
      order({ orderId: "2", processedAt: "2026-12-15T23:59:59Z" }),
    ];
    expect(value(orders, [a], "A")).toBe(20_000);
  });

  it("ignores orders the day before and the day after", () => {
    const orders = [
      order({ orderId: "1", processedAt: "2026-12-09T23:59:59Z" }),
      order({ orderId: "2", processedAt: "2026-12-16T00:00:00Z" }),
    ];
    expect(value(orders, [a], "A")).toBe(0);
  });

  it("uses the shop's day, not UTC", () => {
    // 16:00 UTC on Dec 15 is already Dec 16 in Manila
    const late = [order({ processedAt: "2026-12-15T16:00:00Z" })];
    expect(value(late, [a], "A", "Asia/Manila")).toBe(0);
    expect(value(late, [a], "A", "UTC")).toBe(10_000);
    // 00:00 UTC on Dec 10 is still Dec 9 in New York
    const early = [order({ processedAt: "2026-12-10T00:00:00Z" })];
    expect(value(early, [a], "A", "America/New_York")).toBe(0);
  });

  it("skips an order whose date cannot be read", () => {
    expect(value([order({ processedAt: "nope" })], [a], "A")).toBe(0);
  });

  it("counts an order toward a campaign that started in the past", () => {
    const old = campaign({ startDate: "2026-10-01", endDate: "2026-12-30" });
    expect(value([order()], [old], "A")).toBe(10_000);
  });
});

describe("computeProgress: switch 2 (orders also count toward others)", () => {
  // Campaign A: Dec 1 to 30, shares. Campaign B: Dec 10 to 15, does not.
  const a = campaign({ id: "A", measure: "spend" });
  const b = campaign({
    id: "B",
    measure: "spend",
    startDate: "2026-12-10",
    endDate: "2026-12-15",
    shareProgress: false,
  });
  const orders = [
    order({ orderId: "dec5", processedAt: "2026-12-05T12:00:00Z" }),
    order({ orderId: "dec12", processedAt: "2026-12-12T12:00:00Z" }),
    order({ orderId: "dec20", processedAt: "2026-12-20T12:00:00Z" }),
  ];

  it("counts an order only toward the campaign with switch 2 off", () => {
    expect(value(orders, [a, b], "A")).toBe(20_000);
    expect(value(orders, [a, b], "B")).toBe(10_000);
  });

  it("counts toward all campaigns when every switch is on", () => {
    const shared = { ...b, shareProgress: true };
    expect(value(orders, [a, shared], "A")).toBe(30_000);
    expect(value(orders, [a, shared], "B")).toBe(10_000);
  });

  it("gives the order to the newest start when two have switch 2 off", () => {
    const older = campaign({
      id: "old",
      startDate: "2026-12-01",
      shareProgress: false,
    });
    const newer = campaign({
      id: "new",
      startDate: "2026-12-10",
      shareProgress: false,
    });
    const dec12 = [order({ processedAt: "2026-12-12T12:00:00Z" })];
    expect(value(dec12, [older, newer], "new")).toBe(10_000);
    expect(value(dec12, [older, newer], "old")).toBe(0);
  });

  it("compares creation times as instants, not as text", () => {
    // 02:00Z, created earlier although the text sorts higher
    const early = campaign({
      id: "e",
      createdAt: "2026-11-01T10:00:00+08:00",
      shareProgress: false,
    });
    const later = campaign({
      id: "l",
      createdAt: "2026-11-01T05:00:00Z",
      shareProgress: false,
    });
    expect(value([order()], [early, later], "l")).toBe(10_000);
    expect(value([order()], [early, later], "e")).toBe(0);
  });

  it("breaks a same-day start by the later creation, then by id", () => {
    const first = campaign({
      id: "x1",
      createdAt: "2026-11-01T00:00:00Z",
      shareProgress: false,
    });
    const second = campaign({
      id: "x2",
      createdAt: "2026-11-02T00:00:00Z",
      shareProgress: false,
    });
    expect(value([order()], [first, second], "x2")).toBe(10_000);
    expect(value([order()], [first, second], "x1")).toBe(0);

    const sameTime = { ...second, id: "x0", createdAt: first.createdAt };
    expect(value([order()], [first, sameTime], "x1")).toBe(10_000);
    expect(value([order()], [first, sameTime], "x0")).toBe(0);
  });

  it("ignores a switch-2-off campaign whose window does not hold the order", () => {
    const dec5 = [order({ processedAt: "2026-12-05T12:00:00Z" })];
    expect(value(dec5, [a, b], "A")).toBe(10_000);
    expect(value(dec5, [a, b], "B")).toBe(0);
  });

  it("does not let the live measure take orders away", () => {
    const live = campaign({
      id: "live",
      measure: "cart_items",
      shareProgress: false,
    });
    expect(value([order()], [a, live], "A")).toBe(10_000);
  });

  it("applies the same rule to every measure", () => {
    const items = campaign({ id: "I", measure: "items" });
    const exclusive = campaign({
      id: "E",
      measure: "orders",
      shareProgress: false,
    });
    expect(value([order()], [items, exclusive], "I")).toBe(0);
    expect(value([order()], [items, exclusive], "E")).toBe(1);
  });
});

describe("computeProgress: the window uses the placed date", () => {
  it("counts an order placed in the window even if paid after it ends", () => {
    const a = campaign({ startDate: "2026-12-10", endDate: "2026-12-15" });
    const late = order({
      processedAt: "2026-12-15T22:00:00Z",
      paidAt: "2026-12-17T09:00:00Z",
    });
    expect(value([late], [a], "A")).toBe(10_000);
  });
});

describe("computeProgress: a bad shop timezone", () => {
  it("fails loudly instead of reporting zero for everyone", () => {
    expect(() => computeProgress([order()], [campaign()], "")).toThrow(
      RangeError,
    );
    expect(() =>
      computeProgress([order()], [campaign()], "Mars/Olympus"),
    ).toThrow(/timezone/i);
  });
});

describe("computeProgress: one entry per campaign", () => {
  it("uses only the highest revision when an id appears twice", () => {
    const old = campaign({ id: "A", revision: 1 });
    const current = campaign({ id: "A", revision: 2 });
    const result = computeProgress([order()], [old, current], "UTC");
    expect(result).toEqual([{ campaignId: "A", revision: 2, value: 10_000 }]);
    // Same answer whichever comes first
    expect(computeProgress([order()], [current, old], "UTC")).toEqual(result);
  });
});

describe("computeProgress: stability", () => {
  const campaigns = [
    campaign({ id: "A" }),
    campaign({
      id: "B",
      startDate: "2026-12-10",
      endDate: "2026-12-15",
      shareProgress: false,
    }),
    campaign({ id: "C", measure: "items" }),
  ];
  const orders = [
    order({ orderId: "1", processedAt: "2026-12-05T12:00:00Z" }),
    order({ orderId: "2", processedAt: "2026-12-12T12:00:00Z" }),
    order({
      orderId: "3",
      processedAt: "2026-12-20T12:00:00Z",
      refunds: [{ spendMinor: 2_000, items: 1 }],
    }),
    order({ orderId: "4", paidAt: null }),
    order({ orderId: "5", cancelledAt: "2026-12-06T00:00:00Z" }),
  ];

  it("gives the same answer whatever order the input comes in", () => {
    const expected = computeProgress(orders, campaigns, "UTC");
    const reversedOrders = [...orders].reverse();
    const reversedCampaigns = [...campaigns].reverse();
    expect(computeProgress(reversedOrders, reversedCampaigns, "UTC")).toEqual(
      expected,
    );
    const rotated = [...orders.slice(2), ...orders.slice(0, 2)];
    expect(computeProgress(rotated, campaigns, "UTC")).toEqual(expected);
  });

  it("returns campaigns sorted by id", () => {
    const ids = computeProgress(orders, [...campaigns].reverse(), "UTC").map(
      (p) => p.campaignId,
    );
    expect(ids).toEqual(["A", "B", "C"]);
  });

  it("does not change its input", () => {
    const before = JSON.stringify({ orders, campaigns });
    computeProgress(orders, campaigns, "UTC");
    expect(JSON.stringify({ orders, campaigns })).toBe(before);
  });

  it("copes with many campaigns", () => {
    const many = Array.from({ length: 50 }, (_, i) =>
      campaign({ id: `c${String(i).padStart(2, "0")}` }),
    );
    const result = computeProgress(orders, many, "UTC");
    expect(result).toHaveLength(50);
    expect(new Set(result.map((p) => p.value)).size).toBe(1);
  });
});

describe("computeProgress with a stored measure it does not know", () => {
  it("leaves that campaign out and keeps the others correct", () => {
    // Stored data is not trusted to match the types
    const odd = campaign({ id: "odd", measure: "visits" as never });
    const result = computeProgress([order()], [odd, campaign()], "UTC");
    expect(result.map((p) => p.campaignId)).toEqual(["A"]);
    expect(result.every((p) => Number.isFinite(p.value))).toBe(true);
  });
});
