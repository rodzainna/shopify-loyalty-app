import { describe, expect, it } from "vitest";
import type { Campaign, Reward } from "../../shared/loyalty/types";
import {
  campaignRows,
  campaignStatus,
  formatPercent,
  levelsSummary,
  measureLabel,
  moneyFormatter,
  resolveLocale,
  rewardSummary,
  windowText,
} from "./campaign-labels";

const usd = moneyFormatter("USD");

describe("formatPercent", () => {
  it.each([
    [1_000, "10"],
    [750, "7.5"],
    [1, "0.01"],
    [1_250, "12.5"],
    [10_000, "100"],
  ])("writes %i hundredths as %s", (hundredths, text) => {
    expect(formatPercent(hundredths)).toBe(text);
  });
});

describe("moneyFormatter", () => {
  it("writes minor units as money in the shop's currency", () => {
    expect(usd(1_250)).toBe("$12.50");
    expect(usd(5)).toBe("$0.05");
    expect(usd(1_000_000_000)).toBe("$10,000,000.00");
  });

  it("knows a currency with no minor units", () => {
    expect(moneyFormatter("JPY")(500)).toBe("¥500");
  });

  it("knows a currency with three minor digits", () => {
    expect(moneyFormatter("KWD")(1_500)).toContain("1.500");
  });

  it("falls back to two decimals and the code for a code Intl rejects", () => {
    expect(moneyFormatter("dollars")(1_250)).toBe("12.50 dollars");
  });
});

describe("resolveLocale", () => {
  it.each([
    ["de", "de"],
    ["pt-BR", "pt-BR"],
    ["en", "en"],
    ["fr-ca", "fr-CA"],
    ["zh-Hant-TW", "zh-Hant-TW"],
  ])("accepts %s as %s", (value, locale) => {
    expect(resolveLocale(value)).toBe(locale);
  });

  it.each([
    ["en-u-ca-japanese", "en"],
    ["de-DE-u-nu-thai-ca-buddhist", "de-DE"],
    ["en-US-x-private", "en-US"],
  ])("drops the extensions of %s, keeping %s", (value, locale) => {
    expect(resolveLocale(value)).toBe(locale);
  });

  it.each([null, undefined, "", "xx", "not a locale!", "a".repeat(500)])(
    "falls back to en-US for %j",
    (value) => {
      expect(resolveLocale(value)).toBe("en-US");
    },
  );
});

describe("formatting in another locale", () => {
  it("writes money the way that locale does", () => {
    expect(moneyFormatter("EUR", "de-DE")(1_250)).toBe("12,50\u00a0€");
    expect(moneyFormatter("EUR", "en-US")(1_250)).toBe("€12.50");
  });

  it("writes days the way that locale does, and does not shift them", () => {
    const text = windowText("2026-12-10", "2026-12-20", "de-DE");
    expect(text).toContain("Dez");
    expect(text).toContain("10.");
    expect(text).not.toContain("Dec");
  });

  it("builds rows with that locale's days", () => {
    const campaign = {
      id: "c1",
      name: "Winter",
      measure: "spend" as const,
      startDate: "2026-12-10",
      endDate: "2026-12-20",
      stackRewards: true,
      shareProgress: true,
      revision: 1,
      createdAt: "2026-12-01T00:00:00.000Z",
      levels: [{ threshold: 1, reward: { kind: "free_shipping" as const } }],
    };
    const [row] = campaignRows([campaign], "2026-12-15", usd, "de-DE");
    expect(row?.window).toContain("Dez");
  });
});

describe("the date format cache", () => {
  it("keeps working after many different locales", () => {
    for (let i = 0; i < 120; i++) {
      const locale = `de-${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(65 + Math.floor(i / 26))}`;
      expect(windowText("2026-12-24", "2026-12-24", locale)).toContain("2026");
    }
    expect(windowText("2026-12-24", "2026-12-24")).toBe("Dec 24, 2026");
  });
});

describe("measureLabel", () => {
  it("has a plain-English name for every measure", () => {
    expect(measureLabel("spend")).toBe("Amount spent");
    expect(measureLabel("orders")).toBe("Number of orders");
    expect(measureLabel("items")).toBe("Items bought");
    expect(measureLabel("cart_items")).toBe("Items in the cart");
  });
});

describe("rewardSummary", () => {
  const ids = (count: number) =>
    Array.from({ length: count }, (_, i) => `gid://shopify/Product/${i + 1}`);
  const cases: [string, Reward, string][] = [
    [
      "a percent off the order",
      { kind: "order_percent", percent: 1_000 },
      "10% off the order",
    ],
    [
      "a part of a percent",
      { kind: "order_percent", percent: 750 },
      "7.5% off the order",
    ],
    [
      "an amount off the order",
      { kind: "order_amount", amountMinor: 500 },
      "$5.00 off the order",
    ],
    [
      "a percent off one product",
      { kind: "product_percent", percent: 1_000, productIds: ids(1) },
      "10% off 1 product",
    ],
    [
      "a percent off several products",
      { kind: "product_percent", percent: 1_000, productIds: ids(3) },
      "10% off 3 products",
    ],
    [
      "an amount off products",
      { kind: "product_amount", amountMinor: 250, productIds: ids(2) },
      "$2.50 off 2 products",
    ],
    ["free shipping", { kind: "free_shipping" }, "Free shipping"],
  ];
  it.each(cases)("describes %s", (_, reward, text) => {
    expect(rewardSummary(reward, usd)).toBe(text);
  });
});

describe("levelsSummary", () => {
  const level = (threshold: number, reward: Reward) => ({ threshold, reward });
  it("counts the levels and names the top reward", () => {
    expect(
      levelsSummary(
        [
          level(1, { kind: "order_percent", percent: 500 }),
          level(2, { kind: "order_percent", percent: 1_000 }),
          level(3, { kind: "free_shipping" }),
        ],
        usd,
      ),
    ).toBe("3 levels · top reward: Free shipping");
  });

  it("says level, not levels, for one", () => {
    expect(levelsSummary([level(1, { kind: "free_shipping" })], usd)).toBe(
      "1 level · top reward: Free shipping",
    );
  });

  it("handles a campaign with no levels", () => {
    expect(levelsSummary([], usd)).toBe("No levels");
  });
});

describe("windowText", () => {
  it("writes both days", () => {
    expect(windowText("2026-12-01", "2026-12-31")).toBe(
      "Dec 1, 2026 – Dec 31, 2026",
    );
  });

  it("writes a one-day campaign as one day", () => {
    expect(windowText("2026-12-24", "2026-12-24")).toBe("Dec 24, 2026");
  });

  it("does not shift a day with the viewer's time zone", () => {
    expect(windowText("2026-01-01", "2026-01-02")).toBe(
      "Jan 1, 2026 – Jan 2, 2026",
    );
  });
});

describe("campaignStatus", () => {
  const window = { startDate: "2026-12-10", endDate: "2026-12-20" };
  it.each([
    ["2026-12-09", "scheduled"],
    ["2026-12-10", "running"],
    ["2026-12-15", "running"],
    ["2026-12-20", "running"],
    ["2026-12-21", "ended"],
  ])("on %s it is %s", (today, status) => {
    expect(campaignStatus(window, today)).toBe(status);
  });

  it("is running all day on a one-day campaign", () => {
    const oneDay = { startDate: "2026-12-24", endDate: "2026-12-24" };
    expect(campaignStatus(oneDay, "2026-12-23")).toBe("scheduled");
    expect(campaignStatus(oneDay, "2026-12-24")).toBe("running");
    expect(campaignStatus(oneDay, "2026-12-25")).toBe("ended");
  });
});

describe("campaignRows", () => {
  const campaign: Campaign = {
    id: "c1",
    name: "Winter",
    measure: "spend",
    startDate: "2026-12-10",
    endDate: "2026-12-20",
    stackRewards: true,
    shareProgress: true,
    revision: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    levels: [{ threshold: 5_000, reward: { kind: "free_shipping" } }],
  };

  it("builds what the table shows", () => {
    expect(campaignRows([campaign], "2026-12-15", usd)).toEqual([
      {
        id: "c1",
        name: "Winter",
        measure: "Amount spent",
        window: "Dec 10, 2026 – Dec 20, 2026",
        status: "running",
        levels: "1 level · top reward: Free shipping",
      },
    ]);
  });

  it("keeps the order it was given", () => {
    const rows = campaignRows(
      [campaign, { ...campaign, id: "c2", name: "Spring" }],
      "2026-12-15",
      usd,
    );
    expect(rows.map((row) => row.id)).toEqual(["c1", "c2"]);
  });
});
