import { describe, expect, it } from "vitest";
import { resolveRewards } from "./stacking";
import type { CartLine, EarnedReward, Reward, ShopSettings } from "./types";

const P1 = "gid://shopify/Product/1";
const P2 = "gid://shopify/Product/2";

// L1 is worth 10000 (2 x 5000) and L2 is worth 10000, so the cart is 20000.
const lines: CartLine[] = [
  { id: "L1", productId: P1, quantity: 2, unitMinor: 5000 },
  { id: "L2", productId: P2, quantity: 1, unitMinor: 10000 },
];

function earned(
  campaignId: string,
  stackRewards: boolean,
  reward: Reward,
): EarnedReward {
  return { campaignId, stackRewards, reward };
}

const orderPercent = (percent: number): Reward => ({
  kind: "order_percent",
  percent,
});
const orderAmount = (amountMinor: number): Reward => ({
  kind: "order_amount",
  amountMinor,
});
const productPercent = (percent: number, productIds: string[]): Reward => ({
  kind: "product_percent",
  percent,
  productIds,
});
const productAmount = (amountMinor: number, productIds: string[]): Reward => ({
  kind: "product_amount",
  amountMinor,
  productIds,
});
const freeShipping: Reward = { kind: "free_shipping" };

function resolve(
  rewards: EarnedReward[],
  options: {
    lines?: CartLine[];
    percentStacking?: ShopSettings["percentStacking"];
  } = {},
) {
  return resolveRewards({
    lines: options.lines ?? lines,
    rewards,
    percentStacking: options.percentStacking ?? "add_up",
  });
}

describe("resolveRewards: a single reward", () => {
  it("does nothing without rewards", () => {
    expect(resolve([])).toEqual({
      lineDiscounts: [],
      orderDiscount: null,
      freeShipping: false,
      applied: [],
      dropped: [],
    });
  });

  it("gives an order percent as a percent", () => {
    const result = resolve([earned("c1", true, orderPercent(1000))]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1000 });
    expect(result.applied).toEqual(["c1"]);
  });

  it("gives an order amount as an amount", () => {
    const result = resolve([earned("c1", true, orderAmount(500))]);
    expect(result.orderDiscount).toEqual({ kind: "amount", amountMinor: 500 });
  });

  it("never takes more than the cart is worth", () => {
    const result = resolve([earned("c1", true, orderAmount(999999))]);
    expect(result.orderDiscount).toEqual({
      kind: "amount",
      amountMinor: 20000,
    });
  });

  it("gives a product percent on the matching line only", () => {
    const result = resolve([earned("c1", true, productPercent(2000, [P1]))]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 2000, campaignIds: ["c1"] },
    ]);
    expect(result.orderDiscount).toBeNull();
  });

  it("takes a product amount off every unit of the line", () => {
    const result = resolve([earned("c1", true, productAmount(300, [P1]))]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 600, campaignIds: ["c1"] },
    ]);
  });

  it("never takes more than a line is worth", () => {
    const result = resolve([earned("c1", true, productAmount(6000, [P1]))]);
    expect(result.lineDiscounts[0]?.amountMinor).toBe(10000);
  });

  it("applies a product reward to every listed product in the cart", () => {
    const result = resolve([
      earned("c1", true, productPercent(1000, [P1, P2])),
    ]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 1000, campaignIds: ["c1"] },
      { lineId: "L2", amountMinor: 1000, campaignIds: ["c1"] },
    ]);
  });

  it("ignores a product reward when the product is not in the cart", () => {
    const result = resolve([
      earned("c1", true, productPercent(1000, ["gid://shopify/Product/9"])),
    ]);
    expect(result).toEqual({
      lineDiscounts: [],
      orderDiscount: null,
      freeShipping: false,
      applied: [],
      dropped: [],
    });
  });

  it("gives free shipping", () => {
    const result = resolve([earned("c1", true, freeShipping)]);
    expect(result.freeShipping).toBe(true);
    expect(result.applied).toEqual(["c1"]);
    expect(result.orderDiscount).toBeNull();
  });

  it("rounds half up to the minor unit", () => {
    const at = (unitMinor: number) =>
      resolve([earned("c1", true, productPercent(1000, [P1]))], {
        lines: [{ id: "L1", productId: P1, quantity: 1, unitMinor }],
      }).lineDiscounts[0]?.amountMinor;
    expect(at(334)).toBe(33);
    expect(at(335)).toBe(34);
  });

  it("gives nothing for an empty cart", () => {
    const result = resolve([earned("c1", true, orderPercent(1000))], {
      lines: [],
    });
    expect(result.orderDiscount).toBeNull();
    expect(result.applied).toEqual([]);
  });
});

describe("resolveRewards: rewards that combine", () => {
  it("adds order percents up", () => {
    const result = resolve([
      earned("c1", true, orderPercent(1000)),
      earned("c2", true, orderPercent(500)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1500 });
    expect(result.applied).toEqual(["c1", "c2"]);
  });

  it("multiplies order percents when the shop asks for it", () => {
    const result = resolve(
      [
        earned("c1", true, orderPercent(1000)),
        earned("c2", true, orderPercent(500)),
      ],
      { percentStacking: "multiply" },
    );
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1450 });
  });

  it("stops added-up percents at 100%", () => {
    const result = resolve([
      earned("c1", true, orderPercent(6000)),
      earned("c2", true, orderPercent(7000)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 10000 });
  });

  it("keeps multiplied percents under 100%", () => {
    const result = resolve(
      [
        earned("c1", true, orderPercent(6000)),
        earned("c2", true, orderPercent(7000)),
      ],
      { percentStacking: "multiply" },
    );
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 8800 });
  });

  it("takes the percent first, then the fixed amount, as one amount", () => {
    const result = resolve([
      earned("c1", true, orderPercent(1000)),
      earned("c2", true, orderAmount(500)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "amount", amountMinor: 2500 });
    expect(result.applied).toEqual(["c1", "c2"]);
  });

  it("caps the fixed amount at what the percent left", () => {
    const result = resolve([
      earned("c1", true, orderPercent(9000)),
      earned("c2", true, orderAmount(5000)),
    ]);
    expect(result.orderDiscount).toEqual({
      kind: "amount",
      amountMinor: 20000,
    });
  });

  it("adds fixed order amounts together", () => {
    const result = resolve([
      earned("c1", true, orderAmount(500)),
      earned("c2", true, orderAmount(700)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "amount", amountMinor: 1200 });
  });

  it("merges two campaigns on one line into one line discount", () => {
    const result = resolve([
      earned("c1", true, productPercent(1000, [P1])),
      earned("c2", true, productAmount(100, [P1])),
    ]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 1200, campaignIds: ["c1", "c2"] },
    ]);
  });

  it("adds product percents on the same line up, or multiplies them", () => {
    const rewards = [
      earned("c1", true, productPercent(1000, [P1])),
      earned("c2", true, productPercent(500, [P1])),
    ];
    expect(resolve(rewards).lineDiscounts[0]?.amountMinor).toBe(1500);
    expect(
      resolve(rewards, { percentStacking: "multiply" }).lineDiscounts[0]
        ?.amountMinor,
    ).toBe(1450);
  });

  it("takes the order percent off what the product rewards left", () => {
    const result = resolve([
      earned("c1", true, productPercent(5000, [P1])),
      earned("c2", true, orderPercent(1000)),
    ]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 5000, campaignIds: ["c1"] },
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1000 });
    expect(result.applied).toEqual(["c1", "c2"]);
  });

  it("takes the order percent and the fixed amount off what the product rewards left", () => {
    const result = resolve([
      earned("c1", true, productPercent(5000, [P1])),
      earned("c2", true, orderPercent(1000)),
      earned("c3", true, orderAmount(500)),
    ]);
    // 10% of the 15000 left is 1500, plus 500.
    expect(result.orderDiscount).toEqual({ kind: "amount", amountMinor: 2000 });
  });

  it("measures the fixed order amount against what the product rewards left", () => {
    const result = resolve([
      earned("c1", true, productPercent(10000, [P1, P2])),
      earned("c2", true, orderAmount(500)),
    ]);
    expect(result.orderDiscount).toBeNull();
    expect(result.applied).toEqual(["c1"]);
  });

  it("keeps the total below the cart total with everything stacked", () => {
    const result = resolve([
      earned("c1", true, productPercent(10000, [P1])),
      earned("c2", true, orderPercent(10000)),
      earned("c3", true, orderAmount(99999)),
    ]);
    const lineTotal = result.lineDiscounts.reduce(
      (sum, d) => sum + d.amountMinor,
      0,
    );
    expect(result.orderDiscount).toEqual({
      kind: "amount",
      amountMinor: 10000,
    });
    expect(lineTotal + 10000).toBe(20000);
  });
});

describe("resolveRewards: exclusive rewards", () => {
  it("lets a bigger exclusive reward beat the combined rewards", () => {
    const result = resolve([
      earned("s1", true, orderPercent(1000)),
      earned("s2", true, orderPercent(500)),
      earned("ex", false, orderPercent(2000)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 2000 });
    expect(result.applied).toEqual(["ex"]);
    expect(result.dropped).toEqual(["s1", "s2"]);
  });

  it("drops an exclusive reward that is smaller than the combined rewards", () => {
    const result = resolve([
      earned("s1", true, orderPercent(1000)),
      earned("s2", true, orderPercent(500)),
      earned("ex", false, orderPercent(1200)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1500 });
    expect(result.applied).toEqual(["s1", "s2"]);
    expect(result.dropped).toEqual(["ex"]);
  });

  it("gives a tie to the combined rewards", () => {
    const result = resolve([
      earned("s1", true, orderPercent(1000)),
      earned("s2", true, orderPercent(500)),
      earned("ex", false, orderPercent(1500)),
    ]);
    expect(result.applied).toEqual(["s1", "s2"]);
    expect(result.dropped).toEqual(["ex"]);
  });

  it("lets only the best exclusive reward compete", () => {
    const result = resolve([
      earned("ex1", false, orderPercent(1000)),
      earned("ex2", false, orderPercent(2500)),
      earned("s", true, orderPercent(1500)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 2500 });
    expect(result.applied).toEqual(["ex2"]);
    expect(result.dropped).toEqual(["ex1", "s"]);
  });

  it("drops every exclusive reward when the combined rewards win", () => {
    const result = resolve([
      earned("ex1", false, orderPercent(500)),
      earned("ex2", false, orderPercent(800)),
      earned("s", true, orderPercent(1500)),
    ]);
    expect(result.applied).toEqual(["s"]);
    expect(result.dropped).toEqual(["ex1", "ex2"]);
  });

  it("applies a lone exclusive reward", () => {
    const result = resolve([earned("ex", false, orderPercent(1000))]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1000 });
    expect(result.applied).toEqual(["ex"]);
    expect(result.dropped).toEqual([]);
  });

  it("breaks a tie between exclusive rewards by campaign id", () => {
    const result = resolve([
      earned("ex-b", false, orderPercent(1000)),
      earned("ex-a", false, orderPercent(1000)),
    ]);
    expect(result.applied).toEqual(["ex-a"]);
    expect(result.dropped).toEqual(["ex-b"]);
  });

  it("ignores an exclusive reward that saves nothing", () => {
    const result = resolve([
      earned("ex", false, productPercent(1000, ["gid://shopify/Product/9"])),
      earned("s", true, orderPercent(1000)),
    ]);
    expect(result.applied).toEqual(["s"]);
    expect(result.dropped).toEqual([]);
  });

  it("compares what the rewards really save, product rewards included", () => {
    const result = resolve([
      earned("ex", false, productPercent(5000, [P1])),
      earned("s", true, orderPercent(1000)),
    ]);
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 5000, campaignIds: ["ex"] },
    ]);
    expect(result.orderDiscount).toBeNull();
    expect(result.dropped).toEqual(["s"]);
  });

  it("compares the capped savings, not the amount asked for", () => {
    const result = resolve([
      earned("s", true, orderPercent(10000)),
      earned("ex", false, orderAmount(50000)),
    ]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 10000 });
    expect(result.dropped).toEqual(["ex"]);
  });

  it("compares using the shop's percent setting", () => {
    const rewards = [
      earned("s1", true, orderPercent(1000)),
      earned("s2", true, orderPercent(500)),
      earned("ex", false, orderPercent(1480)),
    ];
    expect(resolve(rewards).applied).toEqual(["s1", "s2"]);
    expect(resolve(rewards, { percentStacking: "multiply" }).applied).toEqual([
      "ex",
    ]);
  });
});

describe("resolveRewards: free shipping", () => {
  it("stays when an exclusive reward wins", () => {
    const result = resolve([
      earned("ship", false, freeShipping),
      earned("ex", false, orderPercent(2000)),
      earned("s", true, orderPercent(1000)),
    ]);
    expect(result.freeShipping).toBe(true);
    expect(result.applied).toEqual(["ex", "ship"]);
    expect(result.dropped).toEqual(["s"]);
  });

  it("stays when the combined rewards win", () => {
    const result = resolve([
      earned("ship", false, freeShipping),
      earned("ex", false, orderPercent(500)),
      earned("s", true, orderPercent(1000)),
    ]);
    expect(result.freeShipping).toBe(true);
    expect(result.applied).toEqual(["s", "ship"]);
    expect(result.dropped).toEqual(["ex"]);
  });
});

describe("resolveRewards: careful input handling", () => {
  it("gives the same answer whatever order the rewards come in", () => {
    const rewards = [
      earned("s1", true, orderPercent(1000)),
      earned("s2", true, orderAmount(300)),
      earned("s3", true, productPercent(500, [P1])),
      earned("ex", false, orderPercent(2500)),
      earned("ship", true, freeShipping),
    ];
    for (const percentStacking of ["add_up", "multiply"] as const) {
      const expected = resolve(rewards, { percentStacking });
      for (const order of permutations(rewards)) {
        expect(resolve(order, { percentStacking })).toEqual(expected);
      }
    }
  });

  it("does not change its input", () => {
    const rewards = [
      earned("s1", true, productPercent(1000, [P1])),
      earned("ex", false, orderPercent(2000)),
    ];
    const before = structuredClone({ lines, rewards });
    resolveRewards({ lines, rewards, percentStacking: "add_up" });
    expect({ lines, rewards }).toEqual(before);
  });

  it("ignores lines with no quantity or no price", () => {
    const result = resolve([earned("c1", true, productPercent(1000, [P1]))], {
      lines: [
        { id: "L1", productId: P1, quantity: 0, unitMinor: 5000 },
        { id: "L2", productId: P1, quantity: -1, unitMinor: 5000 },
        { id: "L3", productId: P1, quantity: 1, unitMinor: Number.NaN },
        { id: "L4", productId: P1, quantity: 1, unitMinor: 0 },
      ],
    });
    expect(result.lineDiscounts).toEqual([]);
    expect(result.applied).toEqual([]);
  });

  it("ignores rewards with no usable amount", () => {
    for (const reward of [
      orderPercent(Number.NaN),
      orderPercent(0),
      orderPercent(12.5),
      orderAmount(-5),
      orderAmount(0),
      orderAmount(1.5),
      productPercent(1000, []),
    ]) {
      expect(resolve([earned("c1", true, reward)]).applied).toEqual([]);
    }
  });

  it("treats a percent above 100% as 100% when multiplying too", () => {
    const result = resolve([earned("c1", true, orderPercent(25000))], {
      percentStacking: "multiply",
    });
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 10000 });
  });

  it("rounds a multiplied half the same way as everything else, up", () => {
    // 50% and 0.01% leave 49.995%, so the discount is 50.005%, which rounds up.
    const result = resolve(
      [
        earned("c1", true, orderPercent(5000)),
        earned("c2", true, orderPercent(1)),
      ],
      { percentStacking: "multiply" },
    );
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 5001 });
  });

  it("rounds an exact multiplied half up even when floating point is a hair under", () => {
    // 99.8% x 67.5% leaves 67.365%, so the discount is exactly 32.635%.
    const result = resolve(
      [
        earned("c1", true, orderPercent(20)),
        earned("c2", true, orderPercent(3250)),
      ],
      { percentStacking: "multiply" },
    );
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 3264 });
  });

  it("gives free shipping even when the cart is empty", () => {
    const result = resolve([earned("ship", true, freeShipping)], { lines: [] });
    expect(result.freeShipping).toBe(true);
    expect(result.applied).toEqual(["ship"]);
  });

  it("counts a campaign once even if it arrives twice", () => {
    const rewards = [
      earned("c1", true, orderPercent(1000)),
      earned("c1", true, orderPercent(1000)),
    ];
    const result = resolve(rewards);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 1000 });
    expect(result.applied).toEqual(["c1"]);
  });

  it("picks the same one of two different rewards for one campaign, in any order", () => {
    const small = earned("c1", true, orderPercent(500));
    const big = earned("c1", true, orderPercent(2000));
    expect(resolve([small, big])).toEqual(resolve([big, small]));
    expect(resolve([small, big]).applied).toEqual(["c1"]);
  });

  it("still discounts the good lines next to bad ones", () => {
    const result = resolve([earned("c1", true, productPercent(1000, [P1]))], {
      lines: [
        { id: "bad", productId: P1, quantity: 0, unitMinor: 5000 },
        ...lines,
      ],
    });
    expect(result.lineDiscounts).toEqual([
      { lineId: "L1", amountMinor: 1000, campaignIds: ["c1"] },
    ]);
  });

  it("gives no discount, and does not guess, when the cart is too big to add up exactly", () => {
    const huge = Array.from({ length: 4 }, (_, index) => ({
      id: `H${index}`,
      productId: P1,
      quantity: 1,
      unitMinor: 900_000_000_000,
    }));
    const result = resolve(
      [
        earned("c1", true, orderPercent(1000)),
        earned("ship", true, freeShipping),
      ],
      { lines: huge },
    );
    expect(result.orderDiscount).toBeNull();
    expect(result.lineDiscounts).toEqual([]);
    expect(result.freeShipping).toBe(true);
  });

  it("treats a percent above 100% as 100%", () => {
    const result = resolve([earned("c1", true, orderPercent(25000))]);
    expect(result.orderDiscount).toEqual({ kind: "percent", percent: 10000 });
  });
});

function permutations<T>(items: T[]): T[][] {
  if (items.length <= 1) return [items];
  return items.flatMap((item, index) =>
    permutations([...items.slice(0, index), ...items.slice(index + 1)]).map(
      (rest) => [item, ...rest],
    ),
  );
}
