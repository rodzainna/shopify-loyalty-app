import { describe, expect, it } from "vitest";
import {
  StoredDataError,
  toCampaign,
  toLevelRows,
  toSettings,
  type CampaignWithLevels,
} from "./campaign-mapper";

const created = new Date("2026-12-01T10:30:00.000Z");

function row(overrides: Partial<CampaignWithLevels> = {}): CampaignWithLevels {
  return {
    id: "c1",
    shop: "a.myshopify.com",
    name: "Winter",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    stackRewards: true,
    shareProgress: false,
    revision: 3,
    archivedAt: null,
    createdAt: created,
    updatedAt: created,
    levels: [
      {
        campaignId: "c1",
        position: 0,
        threshold: 5_000n,
        reward: { kind: "order_percent", percent: 500 },
      },
      {
        campaignId: "c1",
        position: 1,
        threshold: 10_000n,
        reward: { kind: "free_shipping" },
      },
    ],
    ...overrides,
  };
}

describe("toCampaign", () => {
  it("maps a row to the shared campaign", () => {
    expect(toCampaign(row())).toEqual({
      id: "c1",
      name: "Winter",
      measure: "spend",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      stackRewards: true,
      shareProgress: false,
      revision: 3,
      createdAt: "2026-12-01T10:30:00.000Z",
      levels: [
        { threshold: 5_000, reward: { kind: "order_percent", percent: 500 } },
        { threshold: 10_000, reward: { kind: "free_shipping" } },
      ],
    });
  });

  it("puts the levels in position order, whatever order they arrive in", () => {
    const [first, second] = row().levels;
    const campaign = toCampaign(row({ levels: [second!, first!] }));
    expect(campaign.levels.map((level) => level.threshold)).toEqual([
      5_000, 10_000,
    ]);
  });

  it("does not change the row it was given", () => {
    const [first, second] = row().levels;
    const input = row({ levels: [second!, first!] });
    toCampaign(input);
    expect(input.levels.map((level) => level.position)).toEqual([1, 0]);
  });

  it("keeps a threshold at the largest safe integer", () => {
    const [first] = row().levels;
    const campaign = toCampaign(
      row({
        levels: [{ ...first!, threshold: BigInt(Number.MAX_SAFE_INTEGER) }],
      }),
    );
    expect(campaign.levels[0]?.threshold).toBe(Number.MAX_SAFE_INTEGER);
  });

  it("refuses a threshold above the largest safe integer", () => {
    const [first] = row().levels;
    const unsafe = row({
      levels: [{ ...first!, threshold: BigInt(Number.MAX_SAFE_INTEGER) + 1n }],
    });
    expect(() => toCampaign(unsafe)).toThrow(/c1.*level 0.*threshold/);
  });

  it("refuses a stored reward that is not valid, and names where", () => {
    const [first] = row().levels;
    const bad = row({
      levels: [{ ...first!, reward: { kind: "order_percent", percent: -5 } }],
    });
    expect(() => toCampaign(bad)).toThrow(/c1.*level 0.*reward/);
  });

  it.each([null, "x", 5, [1, 2]])(
    "refuses a stored reward that is %j",
    (reward) => {
      const [first] = row().levels;
      const bad = row({ levels: [{ ...first!, reward }] });
      expect(() => toCampaign(bad)).toThrow(/reward/);
    },
  );

  it("refuses a measure it does not know", () => {
    expect(() => toCampaign(row({ measure: "points" }))).toThrow(/c1.*measure/);
  });

  it("gives a campaign with no levels an empty list", () => {
    expect(toCampaign(row({ levels: [] })).levels).toEqual([]);
  });
});

describe("rewards carry only their own fields", () => {
  const junk = { junk: "x".repeat(1_000), percent: 500, amountMinor: 5 };
  const kinds = [
    ["order_percent", { kind: "order_percent", percent: 500 }],
    ["order_amount", { kind: "order_amount", amountMinor: 500 }],
    [
      "product_percent",
      {
        kind: "product_percent",
        percent: 500,
        productIds: ["gid://shopify/Product/1"],
      },
    ],
    [
      "product_amount",
      {
        kind: "product_amount",
        amountMinor: 500,
        productIds: ["gid://shopify/Product/1"],
      },
    ],
    ["free_shipping", { kind: "free_shipping" }],
  ] as const;

  it.each(kinds)(
    "drops extra keys from a %s reward when saving",
    (_, reward) => {
      const [saved] = toLevelRows([
        { threshold: 1, reward: { ...junk, ...reward } as never },
      ]);
      expect(saved?.reward).toEqual(reward);
    },
  );

  it.each(kinds)(
    "drops extra keys from a %s reward when reading",
    (_, reward) => {
      const [first] = row().levels;
      const campaign = toCampaign(
        row({
          levels: [{ ...first!, reward: { ...junk, ...reward } as never }],
        }),
      );
      expect(campaign.levels[0]?.reward).toEqual(reward);
    },
  );

  it("does not share the product list with the input", () => {
    const productIds = ["gid://shopify/Product/1"];
    const [saved] = toLevelRows([
      {
        threshold: 1,
        reward: { kind: "product_percent", percent: 500, productIds },
      },
    ]);
    productIds.push("gid://shopify/Product/2");
    expect(saved?.reward).toEqual({
      kind: "product_percent",
      percent: 500,
      productIds: ["gid://shopify/Product/1"],
    });
  });
});

describe("stored data problems", () => {
  it("are all reported as a StoredDataError", () => {
    const [first] = row().levels;
    const unsafe = BigInt(Number.MAX_SAFE_INTEGER) + 1n;
    expect(() =>
      toCampaign(row({ levels: [{ ...first!, threshold: unsafe }] })),
    ).toThrow(StoredDataError);
    expect(() =>
      toCampaign(
        row({
          levels: [
            { ...first!, reward: { kind: "order_percent", percent: -5 } },
          ],
        }),
      ),
    ).toThrow(StoredDataError);
    expect(() => toCampaign(row({ measure: "points" }))).toThrow(
      StoredDataError,
    );
    expect(() => toSettings({ percentStacking: "max" })).toThrow(
      StoredDataError,
    );
  });
});

describe("toLevelRows", () => {
  it("numbers the levels from 0 and turns thresholds into bigints", () => {
    expect(
      toLevelRows([
        { threshold: 5_000, reward: { kind: "free_shipping" } },
        {
          threshold: 1_000_000_000_000,
          reward: { kind: "order_amount", amountMinor: 500 },
        },
      ]),
    ).toEqual([
      { position: 0, threshold: 5_000n, reward: { kind: "free_shipping" } },
      {
        position: 1,
        threshold: 1_000_000_000_000n,
        reward: { kind: "order_amount", amountMinor: 500 },
      },
    ]);
  });

  it("gives nothing for no levels", () => {
    expect(toLevelRows([])).toEqual([]);
  });
});

describe("toSettings", () => {
  it("defaults to adding percentages up when the shop has no row", () => {
    expect(toSettings(null)).toEqual({ percentStacking: "add_up" });
  });

  it("reads a stored mode", () => {
    expect(toSettings({ percentStacking: "multiply" })).toEqual({
      percentStacking: "multiply",
    });
  });

  it("refuses a mode it does not know", () => {
    expect(() => toSettings({ percentStacking: "max" })).toThrow(
      /percent stacking/i,
    );
  });
});
