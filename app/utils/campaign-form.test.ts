import { describe, expect, it } from "vitest";
import type { Campaign } from "@/shared/loyalty/types";
import { hasErrors, validateCampaign } from "@/shared/loyalty/validation";
import {
  changeMeasure,
  deletedProductErrors,
  draftFromCampaign,
  emptyDraft,
  formatDecimal,
  inputFromDraft,
  parseDecimal,
  readDraft,
  recalculatesProgress,
  thresholdMessage,
  withMeasure,
  withoutProduct,
  withPickedProducts,
  withRewardKind,
} from "./campaign-form";
import type { CampaignDraft, LevelDraft } from "./campaign-form";

function draft(overrides: Partial<CampaignDraft> = {}): CampaignDraft {
  return {
    ...emptyDraft("2026-12-10"),
    name: "Winter",
    endDate: "2026-12-31",
    levels: [
      { threshold: "50", kind: "order_percent", value: "7.5", products: [] },
    ],
    ...overrides,
  };
}

describe("changeMeasure", () => {
  // React clears an event's target once the handler returns, and runs the queued
  // change after that. This stands in for both.
  function chooseLater(value: string, current: CampaignDraft): CampaignDraft {
    const event = { currentTarget: { value } as { value: string } | null };
    let queued: ((current: CampaignDraft) => CampaignDraft) | undefined;
    changeMeasure(
      (change) => (queued = change),
      event as { currentTarget: { value: string } },
    );
    event.currentTarget = null;
    return queued!(current);
  }

  it("still knows the chosen value when the change runs after the event is over", () => {
    expect(chooseLater("cart_items", draft()).measure).toBe("cart_items");
  });

  it("applies the same rules as withMeasure", () => {
    const next = chooseLater("orders", draft());
    expect(next).toEqual(withMeasure(draft(), "orders"));
    expect(next.levels[0]?.threshold).toBe("");
  });
});

describe("withMeasure", () => {
  const base = draft({
    levels: [
      { threshold: "50.00", kind: "order_percent", value: "7.5", products: [] },
      { threshold: "100.00", kind: "free_shipping", value: "", products: [] },
    ],
  });

  it("clears the thresholds when going from money to a count, and back", () => {
    const toOrders = withMeasure(base, "orders");
    expect(toOrders.measure).toBe("orders");
    expect(toOrders.levels.map((l) => l.threshold)).toEqual(["", ""]);
    // the rewards stay
    expect(toOrders.levels.map((l) => l.value)).toEqual(["7.5", ""]);
    expect(
      withMeasure(
        { ...toOrders, levels: [{ ...toOrders.levels[0]!, threshold: "5" }] },
        "spend",
      ).levels[0]?.threshold,
    ).toBe("");
  });

  it("keeps the thresholds between two counts", () => {
    const orders = draft({
      measure: "orders",
      levels: [
        { threshold: "5", kind: "free_shipping", value: "", products: [] },
      ],
    });
    expect(withMeasure(orders, "items").levels[0]?.threshold).toBe("5");
    expect(withMeasure(orders, "cart_items").levels[0]?.threshold).toBe("5");
  });

  it("keeps the thresholds when the measure does not change", () => {
    expect(withMeasure(base, "spend")).toEqual(base);
  });
});

describe("choosing products", () => {
  const mug = { id: "gid://shopify/Product/1", title: "Blue mug" };
  const hat = { id: "gid://shopify/Product/2", title: "Red hat" };
  const level: LevelDraft = {
    threshold: "50",
    kind: "product_percent",
    value: "5",
    products: [mug],
  };

  it("takes the picker's answer as the whole new list", () => {
    expect(withPickedProducts(level, [hat, mug]).products).toEqual([hat, mug]);
    expect(withPickedProducts(level, []).products).toEqual([]);
  });

  it("leaves the rest of the level alone", () => {
    expect(withPickedProducts(level, [hat])).toEqual({
      ...level,
      products: [hat],
    });
  });

  it("ignores a product answered twice", () => {
    expect(withPickedProducts(level, [hat, hat, mug]).products).toEqual([
      hat,
      mug,
    ]);
  });

  it("never holds more than the limit", () => {
    const many = Array.from({ length: 25 }, (_, i) => ({
      id: `gid://shopify/Product/${i + 1}`,
      title: `Product ${i + 1}`,
    }));
    const picked = withPickedProducts(level, many).products;
    expect(picked).toHaveLength(20);
    expect(picked.at(-1)?.id).toBe("gid://shopify/Product/20");
  });

  it("removes one product by id", () => {
    const two = { ...level, products: [mug, hat] };
    expect(withoutProduct(two, mug.id).products).toEqual([hat]);
    expect(withoutProduct(two, "gid://shopify/Product/99").products).toEqual([
      mug,
      hat,
    ]);
  });
});

describe("deletedProductErrors", () => {
  const live = { id: "gid://shopify/Product/1", title: "Blue mug" };
  const gone = {
    id: "gid://shopify/Product/2",
    title: "Deleted product 2",
    deleted: true,
  };
  const level = (products: LevelDraft["products"]): LevelDraft => ({
    threshold: "5",
    kind: "product_percent",
    value: "10",
    products,
  });

  it("asks for the deleted products to go, by the level that holds them", () => {
    expect(
      deletedProductErrors(
        draft({ levels: [level([live]), level([live, gone]), level([gone])] }),
      ),
    ).toEqual({
      "levels.1.products": "Remove the deleted products to save this campaign",
      "levels.2.products": "Remove the deleted products to save this campaign",
    });
  });

  it("has nothing to say when every product is in the store", () => {
    expect(deletedProductErrors(draft({ levels: [level([live])] }))).toEqual(
      {},
    );
    expect(deletedProductErrors(draft())).toEqual({});
  });
});

describe("thresholdMessage", () => {
  const generic = "Enter a whole number above 0";

  it("asks for an amount, shaped like the currency, on the spend measure", () => {
    expect(thresholdMessage(generic, "spend", 2)).toBe(
      "Enter an amount above 0, such as 12.50",
    );
    expect(thresholdMessage(generic, "spend", 3)).toBe(
      "Enter an amount above 0, such as 12.500",
    );
    expect(thresholdMessage(generic, "spend", 0)).toBe(
      "Enter a whole amount above 0",
    );
  });

  it("leaves counts and other messages alone", () => {
    expect(thresholdMessage(generic, "orders", 2)).toBe(generic);
    expect(
      thresholdMessage("Must be higher than the level before", "spend", 2),
    ).toBe("Must be higher than the level before");
    expect(thresholdMessage(undefined, "spend", 2)).toBeUndefined();
  });
});

describe("withRewardKind", () => {
  const level: LevelDraft = {
    threshold: "50",
    kind: "order_percent",
    value: "7.5",
    products: [],
  };
  const product = { id: "gid://shopify/Product/1", title: "Blue mug" };

  it("clears the value when the reward changes, keeping the threshold", () => {
    expect(withRewardKind(level, "order_amount")).toEqual({
      threshold: "50",
      kind: "order_amount",
      value: "",
      products: [],
    });
    expect(withRewardKind(level, "")).toEqual({
      threshold: "50",
      kind: "",
      value: "",
      products: [],
    });
  });

  it("keeps the products between the two product rewards, and drops them otherwise", () => {
    const chosen: LevelDraft = {
      threshold: "50",
      kind: "product_percent",
      value: "5",
      products: [product],
    };
    expect(withRewardKind(chosen, "product_amount")).toEqual({
      threshold: "50",
      kind: "product_amount",
      value: "",
      products: [product],
    });
    expect(withRewardKind(chosen, "order_percent").products).toEqual([]);
    expect(withRewardKind(chosen, "free_shipping").products).toEqual([]);
    expect(withRewardKind(chosen, "").products).toEqual([]);
    expect(withRewardKind(level, "product_percent").products).toEqual([]);
  });

  it("keeps what was typed when the same reward is picked again", () => {
    expect(withRewardKind(level, "order_percent")).toEqual(level);
  });
});

describe("parseDecimal", () => {
  it.each([
    ["12.50", 2, 1250],
    ["12.5", 2, 1250],
    ["12", 2, 1200],
    ["12,50", 2, 1250],
    [" 7.5 ", 2, 750],
    ["0.01", 2, 1],
    ["500", 0, 500],
    ["1.500", 3, 1500],
    ["12.35", 2, 1235],
    ["0.29", 2, 29],
  ])("reads %s with %i places as %i", (text, places, expected) => {
    expect(parseDecimal(text, places)).toBe(expected);
  });

  it.each([
    ["", 2],
    ["abc", 2],
    ["-5", 2],
    ["1e3", 2],
    ["12.345", 2],
    ["12.5", 0],
    ["1,234.50", 2],
    ["12.", 2],
    [".5", 2],
    ["99999999999999999999", 0],
  ])("refuses %j with %i places", (text, places) => {
    expect(parseDecimal(text, places)).toBeNaN();
  });
});

describe("formatDecimal", () => {
  it.each([
    [1250, 2, false, "12.50"],
    [5, 2, false, "0.05"],
    [0, 2, false, "0.00"],
    [750, 2, true, "7.5"],
    [1000, 2, true, "10"],
    [500, 0, false, "500"],
    [1500, 3, false, "1.500"],
  ])("writes %i with %i places (trim %s) as %s", (v, places, trim, text) => {
    expect(formatDecimal(v, places, trim)).toBe(text);
  });

  it("reads back what it writes", () => {
    for (const value of [1, 9, 10, 99, 100, 101, 1250, 999_999]) {
      expect(parseDecimal(formatDecimal(value, 2), 2)).toBe(value);
      expect(parseDecimal(formatDecimal(value, 2, true), 2)).toBe(value);
    }
  });
});

describe("inputFromDraft", () => {
  it("builds a campaign that passes the shared validation", () => {
    const input = inputFromDraft(draft(), 2);
    expect(input.levels).toEqual([
      { threshold: 5_000, reward: { kind: "order_percent", percent: 750 } },
    ]);
    expect(validateCampaign(input)).toEqual({});
  });

  it("builds product rewards with the chosen ids", () => {
    const products = [
      { id: "gid://shopify/Product/1", title: "Blue mug" },
      { id: "gid://shopify/Product/2", title: "Red hat" },
    ];
    const input = inputFromDraft(
      draft({
        levels: [
          { threshold: "50", kind: "product_percent", value: "15", products },
          { threshold: "100", kind: "product_amount", value: "2.50", products },
        ],
      }),
      2,
    );
    expect(input.levels).toEqual([
      {
        threshold: 5_000,
        reward: {
          kind: "product_percent",
          percent: 1_500,
          productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
        },
      },
      {
        threshold: 10_000,
        reward: {
          kind: "product_amount",
          amountMinor: 250,
          productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
        },
      },
    ]);
    expect(validateCampaign(input)).toEqual({});
  });

  it("reads a product amount in the shop's minor digits", () => {
    const products = [{ id: "gid://shopify/Product/1", title: "Blue mug" }];
    const input = (digits: number) =>
      inputFromDraft(
        draft({
          levels: [
            {
              threshold: "5000",
              kind: "product_amount",
              value: "300",
              products,
            },
          ],
        }),
        digits,
      ).levels[0]?.reward;
    expect(input(0)).toMatchObject({ amountMinor: 300 });
    expect(input(3)).toMatchObject({ amountMinor: 300_000 });
  });

  it("asks for products on a product reward that has none", () => {
    const errors = validateCampaign(
      inputFromDraft(
        draft({
          levels: [
            {
              threshold: "50",
              kind: "product_percent",
              value: "15",
              products: [],
            },
          ],
        }),
        2,
      ),
    );
    expect(errors["levels.0.products"]).toBe("Choose at least one product");
  });

  it("reads a spend threshold and an amount in the shop's minor digits", () => {
    const withYen = inputFromDraft(
      draft({
        levels: [
          {
            threshold: "5000",
            kind: "order_amount",
            value: "300",
            products: [],
          },
        ],
      }),
      0,
    );
    expect(withYen.levels[0]).toEqual({
      threshold: 5_000,
      reward: { kind: "order_amount", amountMinor: 300 },
    });
    const withDinar = inputFromDraft(
      draft({
        levels: [
          { threshold: "5", kind: "order_amount", value: "1.5", products: [] },
        ],
      }),
      3,
    );
    expect(withDinar.levels[0]).toEqual({
      threshold: 5_000,
      reward: { kind: "order_amount", amountMinor: 1_500 },
    });
  });

  it("reads other measures as plain counts", () => {
    const input = inputFromDraft(
      draft({
        measure: "orders",
        levels: [
          { threshold: "3", kind: "free_shipping", value: "", products: [] },
        ],
      }),
      2,
    );
    expect(input.levels[0]).toEqual({
      threshold: 3,
      reward: { kind: "free_shipping" },
    });
    // a count with a decimal point is not a count
    const bad = inputFromDraft(
      draft({
        measure: "orders",
        levels: [
          { threshold: "3.5", kind: "free_shipping", value: "", products: [] },
        ],
      }),
      2,
    );
    expect(validateCampaign(bad)["levels.0.threshold"]).toBe(
      "Enter a whole number above 0",
    );
  });

  it("turns the live measure's share switch off, whatever it says", () => {
    const input = inputFromDraft(
      draft({ measure: "cart_items", shareProgress: true }),
      2,
    );
    expect(input.shareProgress).toBe(false);
    expect(
      inputFromDraft(draft({ measure: "items", shareProgress: true }), 2)
        .shareProgress,
    ).toBe(true);
  });

  it("lets the validation name every typing mistake next to its field", () => {
    const errors = validateCampaign(
      inputFromDraft(
        draft({
          name: " ",
          endDate: "",
          levels: [
            {
              threshold: "abc",
              kind: "order_percent",
              value: "150",
              products: [],
            },
            { threshold: "10", kind: "", value: "", products: [] },
            { threshold: "20", kind: "order_amount", value: "0", products: [] },
          ],
        }),
        2,
      ),
    );
    expect(Object.keys(errors).sort()).toEqual([
      "endDate",
      "levels.0.reward",
      "levels.0.threshold",
      "levels.1.reward",
      "levels.2.reward",
      "name",
    ]);
    expect(errors["levels.1.reward"]).toBe("Choose a reward");
  });

  it("reports an empty new form as incomplete, not valid", () => {
    expect(
      hasErrors(validateCampaign(inputFromDraft(emptyDraft("2026-12-10"), 2))),
    ).toBe(true);
  });
});

const saved: Campaign = {
  id: "c1",
  name: "Winter",
  measure: "spend",
  startDate: "2026-12-10",
  endDate: "2026-12-31",
  stackRewards: false,
  shareProgress: true,
  revision: 3,
  createdAt: "2026-12-01T00:00:00.000Z",
  levels: [
    { threshold: 5_000, reward: { kind: "order_percent", percent: 750 } },
    { threshold: 10_000, reward: { kind: "order_amount", amountMinor: 1_250 } },
    { threshold: 20_000, reward: { kind: "free_shipping" } },
  ],
};

describe("draftFromCampaign", () => {
  it("writes each reward the way the merchant types it", () => {
    expect(draftFromCampaign(saved, 2).levels).toEqual([
      { threshold: "50.00", kind: "order_percent", value: "7.5", products: [] },
      {
        threshold: "100.00",
        kind: "order_amount",
        value: "12.50",
        products: [],
      },
      { threshold: "200.00", kind: "free_shipping", value: "", products: [] },
    ]);
  });

  it("writes counts without decimals", () => {
    const orders = draftFromCampaign({ ...saved, measure: "orders" }, 2);
    expect(orders.levels[0]?.threshold).toBe("5000");
  });

  it("saves back exactly what was loaded", () => {
    for (const digits of [0, 2, 3]) {
      const input = inputFromDraft(draftFromCampaign(saved, digits), digits);
      expect(input).toEqual({
        name: saved.name,
        measure: saved.measure,
        startDate: saved.startDate,
        endDate: saved.endDate,
        stackRewards: saved.stackRewards,
        shareProgress: saved.shareProgress,
        levels: saved.levels,
      });
    }
  });

  it("shows product rewards with the names Shopify gave", () => {
    const withProducts: Campaign = {
      ...saved,
      levels: [
        {
          threshold: 5_000,
          reward: {
            kind: "product_percent",
            percent: 500,
            productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
          },
        },
        {
          threshold: 9_000,
          reward: {
            kind: "product_amount",
            amountMinor: 250,
            productIds: ["gid://shopify/Product/3"],
          },
        },
      ],
    };
    const names = {
      "gid://shopify/Product/1": "Blue mug",
      "gid://shopify/Product/2": null,
    };
    expect(draftFromCampaign(withProducts, 2, names).levels).toEqual([
      {
        threshold: "50.00",
        kind: "product_percent",
        value: "5",
        products: [
          { id: "gid://shopify/Product/1", title: "Blue mug" },
          {
            id: "gid://shopify/Product/2",
            title: "Deleted product 2",
            deleted: true,
          },
        ],
      },
      {
        threshold: "90.00",
        kind: "product_amount",
        value: "2.50",
        // the lookup did not answer for this one
        products: [{ id: "gid://shopify/Product/3", title: "Product 3" }],
      },
    ]);
    // and saves back the same ids
    expect(
      inputFromDraft(draftFromCampaign(withProducts, 2, names), 2).levels,
    ).toEqual(withProducts.levels);
  });
});

describe("readDraft", () => {
  it("reads what the form sends", () => {
    const sent = draft();
    expect(readDraft(JSON.stringify(sent))).toEqual(sent);
  });

  it.each([
    ["nothing", undefined],
    ["a file", new Blob(["x"])],
    ["text that is not JSON", "{oops"],
    ["a number", "5"],
    ["null", "null"],
    ["no levels", JSON.stringify({ ...draft(), levels: undefined })],
    ["levels as text", JSON.stringify({ ...draft(), levels: "x" })],
    [
      "a level that is not an object",
      JSON.stringify({ ...draft(), levels: [1] }),
    ],
    [
      "a level with a number as its threshold",
      JSON.stringify({
        ...draft(),
        levels: [{ threshold: 5, kind: "", value: "", products: [] }],
      }),
    ],
    ["a name that is not text", JSON.stringify({ ...draft(), name: 5 })],
    ["an unknown measure", JSON.stringify({ ...draft(), measure: "spent" })],
    [
      "a switch that is not a boolean",
      JSON.stringify({ ...draft(), stackRewards: "yes" }),
    ],
    [
      "far too many levels",
      JSON.stringify({
        ...draft(),
        levels: Array.from({ length: 50 }, () => draft().levels[0]),
      }),
    ],
  ])("refuses %s", (_name, value) => {
    expect(readDraft(value)).toBeNull();
  });

  it("keeps a draft with a reward kind it does not know, as no reward", () => {
    const sent = draft({
      levels: [
        { threshold: "5", kind: "order_percent", value: "1", products: [] },
      ],
    });
    const text = JSON.stringify({
      ...sent,
      levels: [
        { threshold: "5", kind: "buy_one_get_one", value: "1", products: [] },
      ],
    });
    expect(readDraft(text)?.levels[0]?.kind).toBe("");
  });

  it("reads the products of a level", () => {
    const sent = draft({
      levels: [
        {
          threshold: "5",
          kind: "product_percent",
          value: "10",
          products: [{ id: "gid://shopify/Product/1", title: "Blue mug" }],
        },
      ],
    });
    expect(readDraft(JSON.stringify(sent))).toEqual(sent);
  });

  it("reads a level with no products as having none", () => {
    const text = JSON.stringify({
      ...draft(),
      levels: [{ threshold: "5", kind: "free_shipping", value: "" }],
    });
    expect(readDraft(text)?.levels[0]?.products).toEqual([]);
  });

  it.each([
    ["products that are not a list", "x"],
    ["a product that is not an object", [1]],
    ["a product without an id", [{ title: "a" }]],
    ["a product id that is not text", [{ id: 5, title: "a" }]],
    [
      "far too many products",
      Array.from({ length: 30 }, (_, i) => ({
        id: `gid://shopify/Product/${i + 1}`,
        title: "a",
      })),
    ],
  ])("refuses a level with %s", (_name, products) => {
    const text = JSON.stringify({
      ...draft(),
      levels: [
        { threshold: "5", kind: "product_percent", value: "1", products },
      ],
    });
    expect(readDraft(text)).toBeNull();
  });

  it("lets one product more than the limit through, for the validation to refuse", () => {
    const products = Array.from({ length: 21 }, (_, i) => ({
      id: `gid://shopify/Product/${i + 1}`,
      title: "a",
    }));
    const text = JSON.stringify({
      ...draft(),
      levels: [
        { threshold: "5", kind: "product_percent", value: "1", products },
      ],
    });
    const errors = validateCampaign(inputFromDraft(readDraft(text)!, 2));
    expect(errors["levels.0.products"]).toBe("Choose at most 20 products");
  });

  it("keeps only an id and a title of each product", () => {
    const text = JSON.stringify({
      ...draft(),
      levels: [
        {
          threshold: "5",
          kind: "product_percent",
          value: "1",
          products: [{ id: "gid://shopify/Product/1", title: "a", price: 5 }],
        },
      ],
    });
    expect(readDraft(text)?.levels[0]?.products).toEqual([
      { id: "gid://shopify/Product/1", title: "a" },
    ]);
  });

  it("ignores extra fields", () => {
    const text = JSON.stringify({
      ...draft(),
      shop: "evil.myshopify.com",
      id: "x",
    });
    expect(readDraft(text)).toEqual(draft());
  });
});

describe("recalculatesProgress", () => {
  const same = {
    measure: "spend",
    startDate: "2026-12-10",
    endDate: "2026-12-31",
  } as const;

  it("is false for a new campaign", () => {
    expect(recalculatesProgress(null, same, "2026-12-15")).toBe(false);
  });

  it("is false when only the name, rewards or switches change", () => {
    expect(recalculatesProgress(same, same, "2026-12-15")).toBe(false);
  });

  it.each([
    ["the measure", { ...same, measure: "orders" as const }],
    ["the start date", { ...same, startDate: "2026-12-11" }],
    ["the end date", { ...same, endDate: "2027-01-05" }],
  ])("is true when a started campaign changes %s", (_name, changed) => {
    expect(recalculatesProgress(same, changed, "2026-12-15")).toBe(true);
  });

  it("is true on the first day and false the day before", () => {
    const changed = { ...same, endDate: "2027-01-05" };
    expect(recalculatesProgress(same, changed, "2026-12-10")).toBe(true);
    expect(recalculatesProgress(same, changed, "2026-12-09")).toBe(false);
  });
});
