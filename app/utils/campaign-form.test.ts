import { describe, expect, it } from "vitest";
import type { Campaign } from "../../shared/loyalty/types";
import { hasErrors, validateCampaign } from "../../shared/loyalty/validation";
import {
  draftFromCampaign,
  emptyDraft,
  formatDecimal,
  inputFromDraft,
  parseDecimal,
  readDraft,
  recalculatesProgress,
  thresholdMessage,
  UnsupportedRewardError,
  withMeasure,
  withRewardKind,
} from "./campaign-form";
import type { CampaignDraft } from "./campaign-form";

function draft(overrides: Partial<CampaignDraft> = {}): CampaignDraft {
  return {
    ...emptyDraft("2026-12-10"),
    name: "Winter",
    endDate: "2026-12-31",
    levels: [{ threshold: "50", kind: "order_percent", value: "7.5" }],
    ...overrides,
  };
}

describe("withMeasure", () => {
  const base = draft({
    levels: [
      { threshold: "50.00", kind: "order_percent", value: "7.5" },
      { threshold: "100.00", kind: "free_shipping", value: "" },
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
      levels: [{ threshold: "5", kind: "free_shipping", value: "" }],
    });
    expect(withMeasure(orders, "items").levels[0]?.threshold).toBe("5");
    expect(withMeasure(orders, "cart_items").levels[0]?.threshold).toBe("5");
  });

  it("keeps the thresholds when the measure does not change", () => {
    expect(withMeasure(base, "spend")).toEqual(base);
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
  const level = {
    threshold: "50",
    kind: "order_percent",
    value: "7.5",
  } as const;

  it("clears the value when the reward changes, keeping the threshold", () => {
    expect(withRewardKind(level, "order_amount")).toEqual({
      threshold: "50",
      kind: "order_amount",
      value: "",
    });
    expect(withRewardKind(level, "")).toEqual({
      threshold: "50",
      kind: "",
      value: "",
    });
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

  it("reads a spend threshold and an amount in the shop's minor digits", () => {
    const withYen = inputFromDraft(
      draft({
        levels: [{ threshold: "5000", kind: "order_amount", value: "300" }],
      }),
      0,
    );
    expect(withYen.levels[0]).toEqual({
      threshold: 5_000,
      reward: { kind: "order_amount", amountMinor: 300 },
    });
    const withDinar = inputFromDraft(
      draft({
        levels: [{ threshold: "5", kind: "order_amount", value: "1.5" }],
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
        levels: [{ threshold: "3", kind: "free_shipping", value: "" }],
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
        levels: [{ threshold: "3.5", kind: "free_shipping", value: "" }],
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
            { threshold: "abc", kind: "order_percent", value: "150" },
            { threshold: "10", kind: "", value: "" },
            { threshold: "20", kind: "order_amount", value: "0" },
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
      { threshold: "50.00", kind: "order_percent", value: "7.5" },
      { threshold: "100.00", kind: "order_amount", value: "12.50" },
      { threshold: "200.00", kind: "free_shipping", value: "" },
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

  it("does not guess at a reward it cannot edit yet", () => {
    const withProducts: Campaign = {
      ...saved,
      levels: [
        {
          threshold: 1,
          reward: {
            kind: "product_percent",
            percent: 500,
            productIds: ["gid://shopify/Product/1"],
          },
        },
      ],
    };
    expect(() => draftFromCampaign(withProducts, 2)).toThrow(
      UnsupportedRewardError,
    );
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
        levels: [{ threshold: 5, kind: "", value: "" }],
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
      levels: [{ threshold: "5", kind: "order_percent", value: "1" }],
    });
    const text = JSON.stringify({
      ...sent,
      levels: [{ threshold: "5", kind: "product_percent", value: "1" }],
    });
    expect(readDraft(text)?.levels[0]?.kind).toBe("");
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
