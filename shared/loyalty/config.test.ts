import { describe, expect, it } from "vitest";
import { buildConfig, CONFIG_VERSION, readConfig } from "./config";
import { checkConfigSize } from "./validation";
import type { Campaign } from "./types";

const campaign = {
  id: "gid://shopify/Campaign/1",
  measure: "cart_items",
  startDate: "2026-12-01",
  endDate: "2026-12-31",
  stackRewards: true,
  levels: [
    { threshold: 3, reward: { kind: "order_percent", percent: 1000 } },
    { threshold: 5, reward: { kind: "free_shipping" } },
  ],
};

function config(overrides: Record<string, unknown> = {}) {
  return {
    version: CONFIG_VERSION,
    percentStacking: "add_up",
    currencyCode: "USD",
    campaigns: [campaign],
    ...overrides,
  };
}

describe("readConfig", () => {
  it("reads what the app publishes", () => {
    expect(readConfig(config())).toEqual({
      percentStacking: "add_up",
      currencyCode: "USD",
      campaigns: [campaign],
    });
  });

  it("reads every kind of reward and every measure", () => {
    const rewards = [
      { kind: "order_percent", percent: 750 },
      { kind: "order_amount", amountMinor: 500 },
      {
        kind: "product_percent",
        percent: 2000,
        productIds: ["gid://shopify/Product/1"],
      },
      {
        kind: "product_amount",
        amountMinor: 300,
        productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
      },
      { kind: "free_shipping" },
    ];
    const campaigns = ["spend", "orders", "items", "cart_items"].map(
      (measure, i) => ({
        ...campaign,
        id: `c${i}`,
        measure,
        levels: rewards.map((reward, level) => ({
          threshold: level + 1,
          reward,
        })),
      }),
    );
    expect(readConfig(config({ campaigns }))?.campaigns).toEqual(campaigns);
  });

  it("reads a config with no campaigns", () => {
    expect(readConfig(config({ campaigns: [] }))?.campaigns).toEqual([]);
  });

  it("keeps only the fields the Function uses", () => {
    const read = readConfig(
      config({
        campaigns: [
          {
            ...campaign,
            name: "Gold",
            shareProgress: true,
            revision: 4,
            levels: [
              {
                threshold: 3,
                reward: { kind: "free_shipping" },
                note: "x",
              },
            ],
          },
        ],
      }),
    );
    expect(read?.campaigns[0]).toEqual({
      ...campaign,
      levels: [{ threshold: 3, reward: { kind: "free_shipping" } }],
    });
  });

  it("is null for anything that is not a config", () => {
    for (const value of [
      undefined,
      null,
      "",
      "{}",
      42,
      true,
      [],
      {},
      [config()],
    ]) {
      expect(readConfig(value), JSON.stringify(value)).toBeNull();
    }
  });

  it("is null for another version", () => {
    expect(readConfig(config({ version: CONFIG_VERSION + 1 }))).toBeNull();
    expect(readConfig(config({ version: undefined }))).toBeNull();
    expect(readConfig(config({ version: "1" }))).toBeNull();
  });

  it("is null when the settings are missing or wrong", () => {
    expect(readConfig(config({ percentStacking: "add" }))).toBeNull();
    expect(readConfig(config({ percentStacking: undefined }))).toBeNull();
    expect(readConfig(config({ currencyCode: "usd" }))).toBeNull();
    expect(readConfig(config({ currencyCode: "US" }))).toBeNull();
    expect(readConfig(config({ currencyCode: 840 }))).toBeNull();
    expect(readConfig(config({ campaigns: undefined }))).toBeNull();
    expect(readConfig(config({ campaigns: {} }))).toBeNull();
  });

  it("is null for more campaigns than the app publishes", () => {
    const eleven = Array.from({ length: 11 }, (_, i) => ({
      ...campaign,
      id: `c${i}`,
    }));
    expect(readConfig(config({ campaigns: eleven }))).toBeNull();
    expect(
      readConfig(config({ campaigns: eleven.slice(0, 10) })),
    ).not.toBeNull();
  });

  it("leaves out a campaign that does not read, and keeps the others", () => {
    const good = { ...campaign, id: "good" };
    const bad: Record<string, unknown>[] = [
      { ...campaign, id: "" },
      { ...campaign, id: 7 },
      { ...campaign, measure: "visits" },
      { ...campaign, startDate: "2026-02-30" },
      { ...campaign, endDate: "soon" },
      { ...campaign, startDate: "2026-12-31", endDate: "2026-12-01" },
      { ...campaign, stackRewards: "yes" },
      { ...campaign, stackRewards: undefined },
      { ...campaign, levels: [] },
      { ...campaign, levels: "none" },
      {
        ...campaign,
        levels: Array.from({ length: 6 }, (_, i) => ({
          threshold: i + 1,
          reward: { kind: "free_shipping" },
        })),
      },
    ];
    for (const one of [...bad, null, 5, []]) {
      const read = readConfig(config({ campaigns: [one, good] }));
      expect(
        read?.campaigns.map((c) => c.id),
        JSON.stringify(one),
      ).toEqual(["good"]);
    }
  });

  it("leaves out a campaign with a level that does not read", () => {
    const levelsOf = (level: unknown) => [
      {
        ...campaign,
        levels: [{ threshold: 1, reward: { kind: "free_shipping" } }, level],
      },
    ];
    for (const level of [
      null,
      "x",
      {},
      { threshold: 0, reward: { kind: "free_shipping" } },
      { threshold: 1.5, reward: { kind: "free_shipping" } },
      { threshold: "2", reward: { kind: "free_shipping" } },
      { threshold: 1_000_000_000_001, reward: { kind: "free_shipping" } },
      { threshold: 2 },
      { threshold: 2, reward: null },
      { threshold: 2, reward: { kind: "gift" } },
      { threshold: 2, reward: { kind: "order_percent", percent: 0 } },
      { threshold: 2, reward: { kind: "order_percent", percent: 10_001 } },
      { threshold: 2, reward: { kind: "order_percent", percent: 12.5 } },
      { threshold: 2, reward: { kind: "order_amount", amountMinor: -1 } },
      { threshold: 2, reward: { kind: "order_amount", amountMinor: 1.5 } },
      {
        threshold: 2,
        reward: { kind: "order_amount", amountMinor: 1_000_000_001 },
      },
      {
        threshold: 2,
        reward: { kind: "product_percent", percent: 500, productIds: [] },
      },
      {
        threshold: 2,
        reward: {
          kind: "product_percent",
          percent: 500,
          productIds: ["gid://shopify/Order/1"],
        },
      },
      {
        threshold: 2,
        reward: {
          kind: "product_amount",
          amountMinor: 500,
          productIds: ["gid://shopify/Product/1", "gid://shopify/Product/1"],
        },
      },
    ]) {
      expect(
        readConfig(config({ campaigns: levelsOf(level) }))?.campaigns,
        JSON.stringify(level),
      ).toEqual([]);
    }
  });

  it("does not throw on odd values where numbers and lists belong", () => {
    const odd = [{}, [], "x", null, true, -1, NaN];
    for (const value of odd) {
      const levels = [
        { threshold: value, reward: { kind: "order_percent", percent: value } },
        { threshold: 1, reward: { kind: "product_amount", productIds: value } },
      ];
      expect(() =>
        readConfig(config({ campaigns: [{ ...campaign, levels }] })),
      ).not.toThrow();
    }
  });
});

describe("buildConfig", () => {
  const saved: Campaign = {
    id: "gid-1",
    name: "Holiday spend",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    stackRewards: false,
    shareProgress: true,
    revision: 3,
    createdAt: "2026-11-30T10:00:00.000Z",
    levels: [
      { threshold: 5000, reward: { kind: "order_percent", percent: 1000 } },
    ],
  };

  it("keeps only what the Function reads", () => {
    const built = buildConfig({
      campaigns: [saved],
      percentStacking: "multiply",
      currencyCode: "EUR",
    });
    expect(built).toEqual({
      version: CONFIG_VERSION,
      percentStacking: "multiply",
      currencyCode: "EUR",
      campaigns: [
        {
          id: "gid-1",
          measure: "spend",
          startDate: "2026-12-01",
          endDate: "2026-12-31",
          stackRewards: false,
          levels: saved.levels,
        },
      ],
    });
    expect(Object.keys(built.campaigns[0]!).sort()).toEqual(
      [
        "endDate",
        "id",
        "levels",
        "measure",
        "stackRewards",
        "startDate",
      ].sort(),
    );
  });

  it("is read back unchanged by readConfig", () => {
    const built = buildConfig({
      campaigns: [saved, { ...saved, id: "gid-2", measure: "cart_items" }],
      percentStacking: "add_up",
      currencyCode: "USD",
    });
    const { version: _version, ...expected } = built;
    expect(readConfig(JSON.parse(JSON.stringify(built)))).toEqual(expected);
  });

  it("keeps the campaigns in the order given", () => {
    const built = buildConfig({
      campaigns: [saved, { ...saved, id: "gid-2" }, { ...saved, id: "gid-0" }],
      percentStacking: "add_up",
      currencyCode: "USD",
    });
    expect(built.campaigns.map((c) => c.id)).toEqual([
      "gid-1",
      "gid-2",
      "gid-0",
    ]);
  });

  it("has no campaigns when there are none, and is still a valid config", () => {
    const built = buildConfig({
      campaigns: [],
      percentStacking: "add_up",
      currencyCode: "USD",
    });
    expect(built.campaigns).toEqual([]);
    expect(readConfig(built)).not.toBeNull();
    expect(checkConfigSize(built).ok).toBe(true);
  });
});
