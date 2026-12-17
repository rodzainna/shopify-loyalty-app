import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearShopInfoCache, getShopInfo } from "./shop.server";

function adminReturning(body: unknown) {
  return { graphql: vi.fn().mockResolvedValue({ json: async () => body }) };
}

const shop = "info-test.myshopify.com";
const answer = (timeZone = "UTC", currencyCode = "USD") => ({
  data: { shop: { ianaTimezone: timeZone, currencyCode } },
});

beforeEach(() => {
  clearShopInfoCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getShopInfo", () => {
  it("returns the shop's time zone and currency", async () => {
    const admin = adminReturning({
      data: { shop: { ianaTimezone: "Pacific/Auckland", currencyCode: "NZD" } },
    });
    expect(await getShopInfo(shop, admin)).toEqual({
      timeZone: "Pacific/Auckland",
      currencyCode: "NZD",
    });
    expect(admin.graphql).toHaveBeenCalledTimes(1);
  });

  it("throws when Shopify reports errors", async () => {
    const admin = adminReturning({ errors: [{ message: "Throttled" }] });
    await expect(getShopInfo(shop, admin)).rejects.toThrow(/Throttled/);
  });

  it("throws when the shop is missing from the answer", async () => {
    await expect(
      getShopInfo(shop, adminReturning({ data: {} })),
    ).rejects.toThrow("no shop in the answer");
    await expect(getShopInfo(shop, adminReturning({}))).rejects.toThrow(
      "no shop in the answer",
    );
  });

  it("throws when the time zone is not one the app knows", async () => {
    const admin = adminReturning({
      data: { shop: { ianaTimezone: "Mars/Olympus", currencyCode: "USD" } },
    });
    await expect(getShopInfo(shop, admin)).rejects.toThrow(/Mars\/Olympus/);
  });

  it.each([null, "", 5])("throws when the currency is %j", async (code) => {
    const admin = adminReturning({
      data: { shop: { ianaTimezone: "UTC", currencyCode: code } },
    });
    await expect(getShopInfo(shop, admin)).rejects.toThrow(/currency/i);
  });
});

describe("getShopInfo's memory", () => {
  const minutes = (count: number) => count * 60_000;

  it("asks Shopify once, then remembers for ten minutes", async () => {
    const admin = adminReturning(answer());
    await getShopInfo(shop, admin);
    vi.advanceTimersByTime(minutes(9));
    await getShopInfo(shop, admin);
    expect(admin.graphql).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(minutes(2));
    await getShopInfo(shop, admin);
    expect(admin.graphql).toHaveBeenCalledTimes(2);
  });

  it("remembers each shop separately", async () => {
    const nz = adminReturning(answer("Pacific/Auckland", "NZD"));
    const us = adminReturning(answer("America/New_York", "USD"));
    expect(await getShopInfo("a.myshopify.com", nz)).toMatchObject({
      currencyCode: "NZD",
    });
    expect(await getShopInfo("b.myshopify.com", us)).toMatchObject({
      currencyCode: "USD",
    });
    expect(await getShopInfo("a.myshopify.com", us)).toMatchObject({
      currencyCode: "NZD",
    });
  });

  it("does not remember a failure", async () => {
    const admin = {
      graphql: vi
        .fn()
        .mockResolvedValueOnce({
          json: async () => ({ errors: [{ message: "Throttled" }] }),
        })
        .mockResolvedValue({ json: async () => answer() }),
    };
    await expect(getShopInfo(shop, admin)).rejects.toThrow("Throttled");
    expect(await getShopInfo(shop, admin)).toEqual({
      timeZone: "UTC",
      currencyCode: "USD",
    });
  });

  it("falls back to the last answer when a refresh fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = {
      graphql: vi
        .fn()
        .mockResolvedValueOnce({
          json: async () => answer("Pacific/Auckland", "NZD"),
        })
        .mockResolvedValue({
          json: async () => ({ errors: [{ message: "Down" }] }),
        }),
    };
    await getShopInfo(shop, admin);
    vi.advanceTimersByTime(minutes(11));
    expect(await getShopInfo(shop, admin)).toEqual({
      timeZone: "Pacific/Auckland",
      currencyCode: "NZD",
    });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Down"));
    warn.mockRestore();
  });

  it("does not hide an authorization failure behind the last answer", async () => {
    const admin = {
      graphql: vi
        .fn()
        .mockResolvedValueOnce({ json: async () => answer() })
        .mockRejectedValue(new Response(null, { status: 401 })),
    };
    await getShopInfo(shop, admin);
    vi.advanceTimersByTime(minutes(11));
    await expect(getShopInfo(shop, admin)).rejects.toBeInstanceOf(Response);
  });

  it("falls back to the last answer when Shopify throttles or fails with a response", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = {
      graphql: vi
        .fn()
        .mockResolvedValueOnce({ json: async () => answer() })
        .mockRejectedValue(new Response(null, { status: 503 })),
    };
    const first = await getShopInfo(shop, admin);
    vi.advanceTimersByTime(minutes(11));
    expect(await getShopInfo(shop, admin)).toEqual(first);
    warn.mockRestore();
  });

  it("still throws when there is no earlier answer to fall back on", async () => {
    const admin = adminReturning({ errors: [{ message: "Down" }] });
    await expect(getShopInfo(shop, admin)).rejects.toThrow("Down");
  });

  it("does not grow without limit: the oldest shop is forgotten first", async () => {
    const admin = adminReturning(answer());
    for (let i = 0; i < 1_001; i++) {
      await getShopInfo(`shop-${i}.myshopify.com`, admin);
    }
    expect(admin.graphql).toHaveBeenCalledTimes(1_001);
    await getShopInfo("shop-1000.myshopify.com", admin);
    expect(admin.graphql).toHaveBeenCalledTimes(1_001);
    await getShopInfo("shop-0.myshopify.com", admin);
    expect(admin.graphql).toHaveBeenCalledTimes(1_002);
  });
});
