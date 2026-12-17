import { describe, expect, it } from "vitest";
import {
  MAX_ACTIVE_CAMPAIGNS,
  MAX_CONFIG_BYTES,
  MAX_LEVELS,
  MAX_NAME_LENGTH,
  MAX_PRODUCTS_PER_REWARD,
  MAX_THRESHOLD,
} from "./limits";
import type { CampaignInput, Level, Reward } from "./types";
import {
  checkConfigSize,
  hasErrors,
  validateCampaign,
  validateReward,
} from "./validation";

const gid = (n: number) => `gid://shopify/Product/${n + 1}`;

function campaign(overrides: Partial<CampaignInput> = {}): CampaignInput {
  return {
    name: "Winter loyalty",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-30",
    stackRewards: true,
    shareProgress: true,
    levels: [
      { threshold: 10_000, reward: { kind: "order_percent", percent: 500 } },
      { threshold: 30_000, reward: { kind: "order_percent", percent: 1000 } },
    ],
    ...overrides,
  };
}

function levelsOf(count: number): Level[] {
  return Array.from({ length: count }, (_, i) => ({
    threshold: (i + 1) * 100,
    reward: { kind: "free_shipping" } as Reward,
  }));
}

describe("validateCampaign: a good campaign", () => {
  it("has no errors", () => {
    expect(validateCampaign(campaign())).toEqual({});
    expect(hasErrors(validateCampaign(campaign()))).toBe(false);
  });

  it("accepts every measure", () => {
    for (const measure of ["spend", "orders", "items", "cart_items"] as const) {
      expect(hasErrors(validateCampaign(campaign({ measure })))).toBe(false);
    }
  });
});

describe("validateCampaign: measure", () => {
  it("rejects a measure we do not know", () => {
    const errors = validateCampaign(
      campaign({ measure: "weight" as unknown as CampaignInput["measure"] }),
    );
    expect(errors.measure).toBeDefined();
  });
});

describe("validateCampaign: name", () => {
  it("rejects an empty or blank name", () => {
    expect(validateCampaign(campaign({ name: "" })).name).toBeDefined();
    expect(validateCampaign(campaign({ name: "   " })).name).toBeDefined();
  });

  it("rejects a name that is too long", () => {
    const name = "x".repeat(MAX_NAME_LENGTH + 1);
    expect(validateCampaign(campaign({ name })).name).toBeDefined();
    const ok = "x".repeat(MAX_NAME_LENGTH);
    expect(validateCampaign(campaign({ name: ok })).name).toBeUndefined();
  });
});

describe("validateCampaign: dates", () => {
  it("rejects a missing start or end", () => {
    expect(
      validateCampaign(campaign({ startDate: "" })).startDate,
    ).toBeDefined();
    expect(validateCampaign(campaign({ endDate: "" })).endDate).toBeDefined();
  });

  it("rejects dates that are not real calendar days", () => {
    expect(
      validateCampaign(campaign({ startDate: "2026-02-30" })).startDate,
    ).toBeDefined();
    expect(
      validateCampaign(campaign({ endDate: "12/30/2026" })).endDate,
    ).toBeDefined();
  });

  it("allows a one-day campaign", () => {
    const same = validateCampaign(
      campaign({ startDate: "2026-12-24", endDate: "2026-12-24" }),
    );
    expect(same.endDate).toBeUndefined();
  });

  it("rejects an end before the start", () => {
    const before = validateCampaign(
      campaign({ startDate: "2026-12-10", endDate: "2026-12-09" }),
    );
    expect(before.endDate).toBeDefined();
  });

  it("allows a start in the past", () => {
    expect(
      hasErrors(
        validateCampaign(
          campaign({ startDate: "2020-01-01", endDate: "2020-02-01" }),
        ),
      ),
    ).toBe(false);
  });

  it("accepts a leap day", () => {
    expect(
      hasErrors(
        validateCampaign(
          campaign({ startDate: "2028-02-29", endDate: "2028-03-01" }),
        ),
      ),
    ).toBe(false);
  });
});

describe("validateCampaign: levels", () => {
  it("needs at least one level", () => {
    expect(validateCampaign(campaign({ levels: [] })).levels).toBeDefined();
  });

  it("allows up to the maximum and no more", () => {
    expect(
      validateCampaign(campaign({ levels: levelsOf(MAX_LEVELS) })).levels,
    ).toBeUndefined();
    expect(
      validateCampaign(campaign({ levels: levelsOf(MAX_LEVELS + 1) })).levels,
    ).toBeDefined();
  });

  it("rejects thresholds that do not rise", () => {
    const equal = campaign({
      levels: [
        { threshold: 100, reward: { kind: "free_shipping" } },
        { threshold: 100, reward: { kind: "free_shipping" } },
      ],
    });
    expect(validateCampaign(equal)["levels.1.threshold"]).toBeDefined();
    const falling = campaign({
      levels: [
        { threshold: 200, reward: { kind: "free_shipping" } },
        { threshold: 100, reward: { kind: "free_shipping" } },
      ],
    });
    expect(validateCampaign(falling)["levels.1.threshold"]).toBeDefined();
  });

  it("rejects a threshold that is zero, negative, fractional or not a number", () => {
    for (const threshold of [0, -5, 1.5, Number.NaN]) {
      const errors = validateCampaign(
        campaign({
          levels: [{ threshold, reward: { kind: "free_shipping" } }],
        }),
      );
      expect(errors["levels.0.threshold"]).toBeDefined();
    }
  });

  it("accepts the highest threshold and refuses one above it", () => {
    const at = (threshold: number) =>
      validateCampaign(
        campaign({
          levels: [{ threshold, reward: { kind: "free_shipping" } }],
        }),
      )["levels.0.threshold"];
    expect(at(1)).toBeUndefined();
    expect(at(MAX_THRESHOLD)).toBeUndefined();
    expect(at(MAX_THRESHOLD + 1)).toBeDefined();
  });

  it("lists errors in form order, so a form can focus the first one", () => {
    const errors = validateCampaign(
      campaign({
        name: "",
        measure: "nope" as never,
        endDate: "2026-02-30",
        levels: [],
      }),
    );
    expect(Object.keys(errors)).toEqual([
      "name",
      "measure",
      "endDate",
      "levels",
    ]);
  });

  it("names the level that is wrong", () => {
    const errors = validateCampaign(
      campaign({
        levels: [
          { threshold: 100, reward: { kind: "free_shipping" } },
          { threshold: 200, reward: { kind: "order_percent", percent: 0 } },
        ],
      }),
    );
    expect(errors["levels.1.reward"]).toBeDefined();
    expect(errors["levels.0.reward"]).toBeUndefined();
  });
});

describe("a product reward's two kinds of problem", () => {
  const level = (reward: unknown) =>
    campaign({
      levels: [{ threshold: 100, reward: reward as Reward }],
    });

  it("reports a bad percent and missing products together, under separate keys", () => {
    expect(
      validateCampaign(
        level({ kind: "product_percent", percent: 0, productIds: [] }),
      ),
    ).toEqual({
      "levels.0.reward": "Percent must be from 0.01 to 100",
      "levels.0.products": "Choose at least one product",
    });
    expect(
      validateCampaign(
        level({ kind: "product_amount", amountMinor: 0, productIds: [] }),
      ),
    ).toEqual({
      "levels.0.reward": "Amount must be more than 0",
      "levels.0.products": "Choose at least one product",
    });
  });

  it("reports only the products when the percent is fine", () => {
    expect(
      validateCampaign(
        level({ kind: "product_percent", percent: 500, productIds: [] }),
      ),
    ).toEqual({ "levels.0.products": "Choose at least one product" });
  });

  it("reports only the percent when the products are fine", () => {
    expect(
      validateCampaign(
        level({
          kind: "product_percent",
          percent: 0,
          productIds: ["gid://shopify/Product/1"],
        }),
      ),
    ).toEqual({ "levels.0.reward": "Percent must be from 0.01 to 100" });
  });

  it("keeps order rewards on the reward key alone", () => {
    expect(
      validateCampaign(level({ kind: "order_percent", percent: 0 })),
    ).toEqual({ "levels.0.reward": "Percent must be from 0.01 to 100" });
    expect(validateCampaign(level(undefined))).toEqual({
      "levels.0.reward": "Choose a reward",
    });
  });

  it("still gives validateReward one message, the percent first", () => {
    expect(
      validateReward({ kind: "product_percent", percent: 0, productIds: [] }),
    ).toBe("Percent must be from 0.01 to 100");
    expect(
      validateReward({ kind: "product_percent", percent: 500, productIds: [] }),
    ).toBe("Choose at least one product");
  });
});

describe("validateReward", () => {
  it("accepts free shipping with no value", () => {
    expect(validateReward({ kind: "free_shipping" })).toBeUndefined();
  });

  it("accepts a percent from 0.01% to 100%", () => {
    expect(
      validateReward({ kind: "order_percent", percent: 1 }),
    ).toBeUndefined();
    expect(
      validateReward({ kind: "order_percent", percent: 10_000 }),
    ).toBeUndefined();
  });

  it("rejects a percent of 0, over 100%, or not a whole number", () => {
    for (const percent of [0, -1, 10_001, 12.5, Number.NaN]) {
      expect(validateReward({ kind: "order_percent", percent })).toBeDefined();
      expect(
        validateReward({
          kind: "product_percent",
          percent,
          productIds: [gid(1)],
        }),
      ).toBeDefined();
    }
  });

  it("rejects an amount at or below 0, fractional, or not a number", () => {
    for (const amountMinor of [0, -100, 1.5, Number.NaN]) {
      expect(
        validateReward({ kind: "order_amount", amountMinor }),
      ).toBeDefined();
      expect(
        validateReward({
          kind: "product_amount",
          amountMinor,
          productIds: [gid(1)],
        }),
      ).toBeDefined();
    }
    expect(
      validateReward({ kind: "order_amount", amountMinor: 1 }),
    ).toBeUndefined();
  });

  it("needs products for a product reward, up to the maximum", () => {
    const base = { kind: "product_percent", percent: 1000 } as const;
    expect(validateReward({ ...base, productIds: [] })).toBeDefined();
    const max = Array.from({ length: MAX_PRODUCTS_PER_REWARD }, (_, i) =>
      gid(i),
    );
    expect(validateReward({ ...base, productIds: max })).toBeUndefined();
    expect(
      validateReward({ ...base, productIds: [...max, gid(999)] }),
    ).toBeDefined();
  });

  it("rejects a reward kind we do not know", () => {
    const reward = { kind: "free_item" } as unknown as Reward;
    expect(validateReward(reward)).toBeDefined();
  });

  it("rejects a product id that is not a Shopify product id", () => {
    const base = { kind: "product_percent", percent: 1000 } as const;
    expect(validateReward({ ...base, productIds: ["123"] })).toBeDefined();
    expect(
      validateReward({ ...base, productIds: ["gid://shopify/Collection/1"] }),
    ).toBeDefined();
  });

  it("rejects zero or zero-padded product ids", () => {
    const base = { kind: "product_percent", percent: 1000 } as const;
    expect(
      validateReward({ ...base, productIds: ["gid://shopify/Product/0"] }),
    ).toBeDefined();
    expect(
      validateReward({
        ...base,
        productIds: ["gid://shopify/Product/1", "gid://shopify/Product/01"],
      }),
    ).toBeDefined();
  });

  it("rejects empty or repeated product ids", () => {
    const base = { kind: "product_amount", amountMinor: 500 } as const;
    expect(validateReward({ ...base, productIds: [""] })).toBeDefined();
    expect(
      validateReward({ ...base, productIds: [gid(1), gid(1)] }),
    ).toBeDefined();
  });
});

describe("validation never throws on a bad shape", () => {
  const bad = (value: unknown) => value as never;

  it("reports a missing name, levels and dates", () => {
    const errors = validateCampaign(
      bad({ measure: "spend", stackRewards: true, shareProgress: true }),
    );
    expect(errors.name).toBeDefined();
    expect(errors.startDate).toBeDefined();
    expect(errors.endDate).toBeDefined();
    expect(errors.levels).toBeDefined();
  });

  it("reports a level with no reward or a null level", () => {
    const errors = validateCampaign(
      campaign({ levels: bad([{ threshold: 100 }, null]) }),
    );
    expect(errors["levels.0.reward"]).toBeDefined();
    expect(errors["levels.1.threshold"]).toBeDefined();
    expect(errors["levels.1.reward"]).toBeDefined();
  });

  it("reports a product reward with no product list", () => {
    expect(
      validateReward(bad({ kind: "product_percent", percent: 1000 })),
    ).toBeDefined();
    expect(
      validateReward(
        bad({ kind: "product_amount", amountMinor: 100, productIds: [5] }),
      ),
    ).toBeDefined();
    expect(validateReward(null)).toBeDefined();
    expect(validateReward(undefined)).toBeDefined();
  });
});

describe("validateCampaign: switches", () => {
  it("rejects a switch that is not a boolean", () => {
    const text = (value: string) => value as unknown as boolean;
    const errors = validateCampaign(
      campaign({ stackRewards: text("false"), shareProgress: text("true") }),
    );
    expect(errors.stackRewards).toBeDefined();
    expect(errors.shareProgress).toBeDefined();
  });
});

describe("validateCampaign: threshold order with a bad level between", () => {
  it("compares with the last valid level", () => {
    const errors = validateCampaign(
      campaign({
        levels: [
          { threshold: 200, reward: { kind: "free_shipping" } },
          null as unknown as Level,
          { threshold: 100, reward: { kind: "free_shipping" } },
        ],
      }),
    );
    expect(errors["levels.1.threshold"]).toBeDefined();
    expect(errors["levels.2.threshold"]).toBeDefined();
  });
});

describe("checkConfigSize", () => {
  it("returns a refusal, not an error, when the config cannot be turned into text", () => {
    const circular: { campaigns: unknown[] } = { campaigns: [] };
    circular.campaigns.push(circular);
    for (const config of [circular, { campaigns: [{ id: 1n }] }]) {
      const result = checkConfigSize(config);
      expect(result.ok).toBe(false);
      expect(result.error).toBeTruthy();
    }
  });

  it("returns an error, not an exception, when there is no campaigns list", () => {
    const result = checkConfigSize({} as never);
    expect(result.ok).toBe(false);
    expect(result.error).toBeDefined();
  });

  it("accepts a small config", () => {
    const result = checkConfigSize({ campaigns: [campaign()] });
    expect(result.ok).toBe(true);
    expect(result.bytes).toBeGreaterThan(0);
  });

  it("accepts the maximum number of campaigns and refuses one more", () => {
    const some = (n: number) => ({
      campaigns: Array.from({ length: n }, () => ({ id: 1 })),
    });
    expect(checkConfigSize(some(MAX_ACTIVE_CAMPAIGNS)).ok).toBe(true);
    const over = checkConfigSize(some(MAX_ACTIVE_CAMPAIGNS + 1));
    expect(over.ok).toBe(false);
    expect(over.error).toMatch(/campaigns/i);
  });

  it("refuses a config over the byte limit and says how big it is", () => {
    const big = { campaigns: [{ note: "x".repeat(MAX_CONFIG_BYTES) }] };
    const result = checkConfigSize(big);
    expect(result.ok).toBe(false);
    expect(result.bytes).toBeGreaterThan(MAX_CONFIG_BYTES);
    expect(result.error).toBeDefined();
  });

  it("counts bytes, not characters", () => {
    // 3 bytes per character
    const text = "€".repeat(Math.floor(MAX_CONFIG_BYTES / 3));
    const result = checkConfigSize({ campaigns: [{ note: text }] });
    expect(result.bytes).toBeGreaterThan(text.length);
    expect(result.ok).toBe(false);
  });

  it("accepts a config of exactly the byte limit", () => {
    const wrapper = JSON.stringify({ campaigns: [{ note: "" }] }).length;
    const note = "x".repeat(MAX_CONFIG_BYTES - wrapper);
    const result = checkConfigSize({ campaigns: [{ note }] });
    expect(result.bytes).toBe(MAX_CONFIG_BYTES);
    expect(result.ok).toBe(true);
  });
});
