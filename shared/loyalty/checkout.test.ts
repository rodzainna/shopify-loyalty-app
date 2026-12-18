import { describe, expect, it } from "vitest";
import { earnsFreeShipping, planCheckout } from "./checkout";
import type { CheckoutInput, CheckoutLine, ShippingInput } from "./checkout";
import { CONFIG_VERSION } from "./config";

const P1 = "gid://shopify/Product/1";
const P2 = "gid://shopify/Product/2";

// Two mugs at 10.00 and one hat at 5.00: three items, 25.00.
const LINES: CheckoutLine[] = [
  { id: "l1", quantity: 2, productId: P1, unitAmount: "10.00" },
  { id: "l2", quantity: 1, productId: P2, unitAmount: "5.00" },
];

function campaign(
  id: string,
  reward: unknown,
  overrides: Record<string, unknown> = {},
) {
  return {
    id,
    measure: "cart_items",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    stackRewards: true,
    levels: [{ threshold: 3, reward }],
    ...overrides,
  };
}

function input(
  campaigns: unknown[],
  overrides: Partial<CheckoutInput> = {},
  settings: Record<string, unknown> = {},
): CheckoutInput {
  return {
    config: {
      version: CONFIG_VERSION,
      percentStacking: "add_up",
      currencyCode: "USD",
      campaigns,
      ...settings,
    },
    today: "2026-12-15",
    currencyCode: "USD",
    rate: "1.0",
    classes: { order: true, product: true },
    lines: LINES,
    ...overrides,
  };
}

const percent = (hundredths: number) => ({
  kind: "order_percent",
  percent: hundredths,
});

describe("planCheckout: order rewards", () => {
  it("takes a percent off the order once the items are reached", () => {
    expect(planCheckout(input([campaign("a", percent(1000))]))).toEqual({
      lineDiscounts: [],
      orderDiscount: { percent: "10" },
    });
  });

  it("writes a percent with decimals the way Shopify takes it", () => {
    expect(planCheckout(input([campaign("a", percent(750))]))).toMatchObject({
      orderDiscount: { percent: "7.5" },
    });
  });

  it("takes a fixed amount off the order, in the cart's money text", () => {
    const plan = planCheckout(
      input([campaign("a", { kind: "order_amount", amountMinor: 500 })]),
    );
    expect(plan.orderDiscount).toEqual({ amount: "5.00" });
  });

  it("never takes more than the cart costs", () => {
    const plan = planCheckout(
      input([campaign("a", { kind: "order_amount", amountMinor: 10_000 })]),
    );
    expect(plan.orderDiscount).toEqual({ amount: "25.00" });
  });

  it("does nothing below the first level", () => {
    const two = [LINES[0]!];
    expect(
      planCheckout(input([campaign("a", percent(1000))], { lines: two })),
    ).toEqual({ lineDiscounts: [], orderDiscount: null });
  });

  it("counts the quantity of every line, not the number of lines", () => {
    const one = [{ ...LINES[0]!, quantity: 3 }];
    expect(
      planCheckout(input([campaign("a", percent(1000))], { lines: one })),
    ).toMatchObject({ orderDiscount: { percent: "10" } });
  });

  it("gives the highest level reached, in place of the lower ones", () => {
    const levels = [
      { threshold: 1, reward: percent(500) },
      { threshold: 3, reward: percent(1500) },
      { threshold: 9, reward: percent(3000) },
    ];
    const plan = planCheckout(input([campaign("a", null, { levels })]));
    expect(plan.orderDiscount).toEqual({ percent: "15" });
  });

  it("takes levels in any order", () => {
    const levels = [
      { threshold: 9, reward: percent(3000) },
      { threshold: 1, reward: percent(500) },
      { threshold: 3, reward: percent(1500) },
    ];
    const plan = planCheckout(input([campaign("a", null, { levels })]));
    expect(plan.orderDiscount).toEqual({ percent: "15" });
  });

  it("plans nothing for a level whose reward is free shipping", () => {
    const levels = [
      { threshold: 1, reward: percent(500) },
      { threshold: 3, reward: { kind: "free_shipping" } },
    ];
    expect(planCheckout(input([campaign("a", null, { levels })]))).toEqual({
      lineDiscounts: [],
      orderDiscount: null,
    });
  });
});

describe("planCheckout: product rewards", () => {
  it("takes a percent off the chosen product's lines", () => {
    const plan = planCheckout(
      input([
        campaign("a", {
          kind: "product_percent",
          percent: 2000,
          productIds: [P1],
        }),
      ]),
    );
    // two mugs at 10.00, 20% off
    expect(plan).toEqual({
      lineDiscounts: [{ lineId: "l1", amount: "4.00" }],
      orderDiscount: null,
    });
  });

  it("takes a fixed amount off each unit of the chosen products", () => {
    const plan = planCheckout(
      input([
        campaign("a", {
          kind: "product_amount",
          amountMinor: 300,
          productIds: [P1, P2],
        }),
      ]),
    );
    // 3.00 off each of two mugs, 3.00 off the hat
    expect(plan.lineDiscounts).toEqual([
      { lineId: "l1", amount: "6.00" },
      { lineId: "l2", amount: "3.00" },
    ]);
  });

  it("does nothing when the chosen product is not in the cart", () => {
    const plan = planCheckout(
      input([
        campaign("a", {
          kind: "product_percent",
          percent: 2000,
          productIds: ["gid://shopify/Product/99"],
        }),
      ]),
    );
    expect(plan).toEqual({ lineDiscounts: [], orderDiscount: null });
  });

  it("leaves a line without a product out of a product reward", () => {
    const lines = [{ ...LINES[0]!, productId: null }, LINES[1]!];
    const plan = planCheckout(
      input(
        [
          campaign("a", {
            kind: "product_percent",
            percent: 2000,
            productIds: [P1, P2],
          }),
        ],
        { lines },
      ),
    );
    expect(plan.lineDiscounts).toEqual([{ lineId: "l2", amount: "1.00" }]);
  });

  it("still counts a line it cannot price toward the items", () => {
    const lines = [{ ...LINES[0]!, unitAmount: "ten" }, LINES[1]!];
    const plan = planCheckout(
      input(
        [
          campaign("a", {
            kind: "product_percent",
            percent: 2000,
            productIds: [P1, P2],
          }),
        ],
        { lines },
      ),
    );
    // three items reached, but only the hat can be discounted
    expect(plan.lineDiscounts).toEqual([{ lineId: "l2", amount: "1.00" }]);
  });
});

describe("planCheckout: several campaigns", () => {
  const ten = campaign("a", percent(1000));
  const five = campaign("b", percent(500));

  it("adds the percents of combinable campaigns up", () => {
    expect(planCheckout(input([ten, five])).orderDiscount).toEqual({
      percent: "15",
    });
  });

  it("multiplies them when the shop says so", () => {
    const plan = planCheckout(
      input([ten, five], {}, { percentStacking: "multiply" }),
    );
    // 1 - 0.90 * 0.95 = 14.5%
    expect(plan.orderDiscount).toEqual({ percent: "14.5" });
  });

  it("gives an exclusive reward that beats the rest combined", () => {
    const exclusive = campaign("c", percent(2000), { stackRewards: false });
    expect(planCheckout(input([ten, five, exclusive])).orderDiscount).toEqual({
      percent: "20",
    });
  });

  it("gives the combinable rewards when they beat the exclusive one", () => {
    const exclusive = campaign("c", percent(1200), { stackRewards: false });
    expect(planCheckout(input([ten, five, exclusive])).orderDiscount).toEqual({
      percent: "15",
    });
  });

  it("gives a tie to the combinable rewards", () => {
    const exclusive = campaign("c", percent(1500), { stackRewards: false });
    expect(planCheckout(input([ten, five, exclusive])).orderDiscount).toEqual({
      percent: "15",
    });
  });

  it("is the same whatever order the campaigns come in", () => {
    const exclusive = campaign("c", percent(1500), { stackRewards: false });
    const campaigns = [ten, five, exclusive];
    const reversed = [...campaigns].reverse();
    expect(planCheckout(input(reversed))).toEqual(
      planCheckout(input(campaigns)),
    );
  });

  it("gives a product reward and an order reward together", () => {
    const product = campaign("p", {
      kind: "product_percent",
      percent: 2000,
      productIds: [P1],
    });
    expect(planCheckout(input([product, ten]))).toEqual({
      lineDiscounts: [{ lineId: "l1", amount: "4.00" }],
      orderDiscount: { percent: "10" },
    });
  });
});

describe("planCheckout: what the discount may take off", () => {
  const product = campaign(
    "p",
    { kind: "product_percent", percent: 4000, productIds: [P1] },
    { stackRewards: false },
  );
  const order = campaign("o", percent(1000));

  it("lets an exclusive product reward beat an order reward when it may", () => {
    // 40% of the two mugs is 8.00, more than 10% of 25.00
    expect(planCheckout(input([product, order]))).toEqual({
      lineDiscounts: [{ lineId: "l1", amount: "8.00" }],
      orderDiscount: null,
    });
  });

  it("gives the order reward when the product reward cannot be sent", () => {
    const plan = planCheckout(
      input([product, order], { classes: { order: true, product: false } }),
    );
    expect(plan).toEqual({
      lineDiscounts: [],
      orderDiscount: { percent: "10" },
    });
  });

  it("gives the product reward when the order reward cannot be sent", () => {
    const plan = planCheckout(
      input([product, order], { classes: { order: false, product: true } }),
    );
    expect(plan).toEqual({
      lineDiscounts: [{ lineId: "l1", amount: "8.00" }],
      orderDiscount: null,
    });
  });

  it("plans nothing when the discount may take nothing off", () => {
    const plan = planCheckout(
      input([product, order], { classes: { order: false, product: false } }),
    );
    expect(plan).toEqual({ lineDiscounts: [], orderDiscount: null });
  });

  it("keeps the amount rewards to their own class too", () => {
    const amount = campaign("a", { kind: "order_amount", amountMinor: 500 });
    const plan = planCheckout(
      input([amount], { classes: { order: false, product: true } }),
    );
    expect(plan.orderDiscount).toBeNull();
  });
});

describe("planCheckout: days", () => {
  const ten = campaign("a", percent(1000));
  const on = (today: string) => planCheckout(input([ten], { today }));
  const applies = { lineDiscounts: [], orderDiscount: { percent: "10" } };
  const nothing = { lineDiscounts: [], orderDiscount: null };

  it("runs from the first day to the last, both included", () => {
    expect(on("2026-12-01")).toEqual(applies);
    expect(on("2026-12-31")).toEqual(applies);
  });

  it("does not run the day before or the day after", () => {
    expect(on("2026-11-30")).toEqual(nothing);
    expect(on("2027-01-01")).toEqual(nothing);
  });

  it("works out each campaign's days on its own", () => {
    const later = campaign("b", percent(500), {
      startDate: "2026-12-20",
      endDate: "2026-12-31",
    });
    expect(planCheckout(input([ten, later])).orderDiscount).toEqual({
      percent: "10",
    });
  });
});

describe("planCheckout: measures", () => {
  it("leaves out campaigns that count past orders", () => {
    for (const measure of ["spend", "orders", "items"]) {
      const plan = planCheckout(
        input([campaign("a", percent(1000), { measure })]),
      );
      expect(plan, measure).toEqual({ lineDiscounts: [], orderDiscount: null });
    }
  });

  it("applies the live campaign next to one it leaves out", () => {
    const plan = planCheckout(
      input([
        campaign("a", percent(1000), { measure: "spend" }),
        campaign("b", percent(500)),
      ]),
    );
    expect(plan.orderDiscount).toEqual({ percent: "5" });
  });
});

describe("planCheckout: currencies", () => {
  const five = { kind: "order_amount", amountMinor: 500 };

  it("converts a fixed amount into the cart's currency", () => {
    // 5.00 USD at 0.9 is 4.50 EUR
    const plan = planCheckout(
      input([campaign("a", five)], { currencyCode: "EUR", rate: "0.9" }),
    );
    expect(plan.orderDiscount).toEqual({ amount: "4.50" });
  });

  it("leaves a percent as it is", () => {
    const plan = planCheckout(
      input([campaign("a", percent(1000))], {
        currencyCode: "EUR",
        rate: "0.9",
      }),
    );
    expect(plan.orderDiscount).toEqual({ percent: "10" });
  });

  it("writes yen with no decimals", () => {
    const lines = [
      { id: "l1", quantity: 3, productId: P1, unitAmount: "1000.0" },
    ];
    const plan = planCheckout(
      input([campaign("a", five)], { currencyCode: "JPY", rate: "150", lines }),
    );
    // 5.00 USD at 150 is 750 yen
    expect(plan.orderDiscount).toEqual({ amount: "750" });
  });

  it("reads a shop whose own currency has no decimals", () => {
    const plan = planCheckout(
      input(
        [campaign("a", { kind: "order_amount", amountMinor: 500 })],
        {
          currencyCode: "USD",
          rate: "0.0067",
        },
        { currencyCode: "JPY" },
      ),
    );
    // 500 yen at 0.0067 is 3.35 USD
    expect(plan.orderDiscount).toEqual({ amount: "3.35" });
  });

  it("writes a product discount in yen with no decimals", () => {
    const lines = [
      { id: "l1", quantity: 3, productId: P1, unitAmount: "1000.0" },
    ];
    const plan = planCheckout(
      input(
        [
          campaign("a", {
            kind: "product_percent",
            percent: 1000,
            productIds: [P1],
          }),
        ],
        { currencyCode: "JPY", rate: "150", lines },
      ),
    );
    // 10% of three pairs at 1000 yen
    expect(plan.lineDiscounts).toEqual([{ lineId: "l1", amount: "300" }]);
  });

  it("writes dinar with three decimals", () => {
    const lines = [
      { id: "l1", quantity: 3, productId: P1, unitAmount: "10.000" },
    ];
    const plan = planCheckout(
      input([campaign("a", five)], { currencyCode: "KWD", rate: "0.3", lines }),
    );
    // 5.00 USD at 0.3 is 1.500 dinar
    expect(plan.orderDiscount).toEqual({ amount: "1.500" });
  });

  it("leaves out a fixed amount it cannot convert, and keeps the rest", () => {
    const plan = planCheckout(
      input([campaign("a", five), campaign("b", percent(500))], { rate: "0" }),
    );
    expect(plan.orderDiscount).toEqual({ percent: "5" });
  });
});

describe("planCheckout: what cannot be used", () => {
  const nothing = { lineDiscounts: [], orderDiscount: null };

  it("plans nothing without a config", () => {
    for (const config of [undefined, null, "", {}, []]) {
      expect(planCheckout({ ...input([]), config }), String(config)).toEqual(
        nothing,
      );
    }
  });

  it("plans nothing for a cart with no lines", () => {
    expect(
      planCheckout(input([campaign("a", percent(1000))], { lines: [] })),
    ).toEqual(nothing);
  });

  it("does not count a line whose quantity is wrong", () => {
    const wrong = [0, 1.5, -3, NaN, Infinity];
    const lines = wrong.map((quantity, i) => ({
      ...LINES[0]!,
      id: `w${i}`,
      quantity,
    }));
    expect(
      planCheckout(input([campaign("a", percent(1000))], { lines })),
    ).toEqual(nothing);
  });

  it("does not let a wrong quantity take away from the others", () => {
    const four = campaign("a", percent(1000), {
      levels: [{ threshold: 4, reward: percent(1000) }],
    });
    const lines = [
      { ...LINES[0]!, quantity: 4 },
      { ...LINES[1]!, quantity: -1 },
    ];
    expect(planCheckout(input([four], { lines })).orderDiscount).toEqual({
      percent: "10",
    });
  });

  it("does not count a fraction of an item toward a level", () => {
    const lines = [LINES[0]!, { ...LINES[1]!, quantity: 1.5 }];
    expect(
      planCheckout(input([campaign("a", percent(1000))], { lines })),
    ).toEqual(nothing);
  });

  it("never throws on odd cart text", () => {
    const lines = ["", "x", "-1", "1e5", "1,5", "NaN", "Infinity"].map(
      (unitAmount, i) => ({
        id: `l${i}`,
        quantity: 1,
        productId: P1,
        unitAmount,
      }),
    );
    expect(() =>
      planCheckout(
        input([campaign("a", percent(1000))], {
          lines,
          rate: "abc",
          today: "",
        }),
      ),
    ).not.toThrow();
  });
});

const FREE_SHIPPING = { kind: "free_shipping" };

function shipping(
  campaigns: unknown[],
  overrides: Partial<ShippingInput> = {},
): ShippingInput {
  const { config, today } = input(campaigns);
  return {
    config,
    today,
    classes: { shipping: true },
    lines: LINES,
    ...overrides,
  };
}

describe("earnsFreeShipping", () => {
  it("is free once the items are reached", () => {
    expect(earnsFreeShipping(shipping([campaign("a", FREE_SHIPPING)]))).toBe(
      true,
    );
  });

  it("is not free below the first level", () => {
    const lines = [{ quantity: 2 }];
    expect(
      earnsFreeShipping(shipping([campaign("a", FREE_SHIPPING)], { lines })),
    ).toBe(false);
  });

  it("is not free when the discount may not take off shipping", () => {
    const classes = { shipping: false };
    expect(
      earnsFreeShipping(shipping([campaign("a", FREE_SHIPPING)], { classes })),
    ).toBe(false);
  });

  it("is free on the first and the last day only", () => {
    const campaigns = [campaign("a", FREE_SHIPPING)];
    const on = (today: string) =>
      earnsFreeShipping(shipping(campaigns, { today }));
    expect(on("2026-11-30")).toBe(false);
    expect(on("2026-12-01")).toBe(true);
    expect(on("2026-12-31")).toBe(true);
    expect(on("2027-01-01")).toBe(false);
  });

  it("is not free when the campaign gives another reward", () => {
    expect(earnsFreeShipping(shipping([campaign("a", percent(1000))]))).toBe(
      false,
    );
  });

  it("is lost when a higher level gives something else", () => {
    const levels = [
      { threshold: 1, reward: FREE_SHIPPING },
      { threshold: 3, reward: percent(1000) },
    ];
    const campaigns = [campaign("a", FREE_SHIPPING, { levels })];
    expect(earnsFreeShipping(shipping(campaigns))).toBe(false);
    expect(
      earnsFreeShipping(shipping(campaigns, { lines: [{ quantity: 2 }] })),
    ).toBe(true);
  });

  it("is free even when an exclusive campaign takes the other rewards", () => {
    const campaigns = [
      campaign("a", FREE_SHIPPING),
      campaign("b", percent(2000), { stackRewards: false }),
    ];
    expect(earnsFreeShipping(shipping(campaigns))).toBe(true);
  });

  it("is free when the campaign itself is exclusive", () => {
    const campaigns = [campaign("a", FREE_SHIPPING, { stackRewards: false })];
    expect(earnsFreeShipping(shipping(campaigns))).toBe(true);
  });

  it("does not count a campaign that needs past orders", () => {
    const campaigns = [campaign("a", FREE_SHIPPING, { measure: "spend" })];
    expect(earnsFreeShipping(shipping(campaigns))).toBe(false);
  });

  it("counts whole units only", () => {
    const campaigns = [campaign("a", FREE_SHIPPING)];
    const free = (lines: { quantity: number }[]) =>
      earnsFreeShipping(shipping(campaigns, { lines }));
    expect(free([{ quantity: 2 }, { quantity: 1.5 }])).toBe(false);
    expect(free([{ quantity: 4 }, { quantity: -1 }])).toBe(true);
    expect(free([{ quantity: 2 }, { quantity: -1 }])).toBe(false);
  });

  it("is not free for a config that cannot be read", () => {
    for (const config of [undefined, null, "nope", 7, [], { version: 99 }]) {
      expect(earnsFreeShipping(shipping([], { config }))).toBe(false);
    }
  });

  it("leaves out only the campaign that cannot be read", () => {
    const campaigns = [
      campaign("bad", { kind: "free_shipping" }, { levels: "nope" }),
      campaign("good", FREE_SHIPPING),
    ];
    expect(earnsFreeShipping(shipping(campaigns))).toBe(true);
  });

  it("is not free for an empty cart", () => {
    expect(
      earnsFreeShipping(
        shipping([campaign("a", FREE_SHIPPING)], { lines: [] }),
      ),
    ).toBe(false);
  });
});
