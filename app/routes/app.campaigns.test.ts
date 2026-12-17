import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Campaign } from "../../shared/loyalty/types";
import { StoredDataError } from "../models/campaign-mapper";
import { getCampaign } from "../models/campaigns.server";
import { fetchProductNames } from "../product-names.server";
import { authenticate } from "../shopify.server";
import { getShopInfo } from "../shop.server";
import { loader as editLoader } from "./app.campaigns.$id";
import { loader as newLoader } from "./app.campaigns.new";

vi.mock("../shopify.server", () => ({ authenticate: { admin: vi.fn() } }));
vi.mock("../shop.server", () => ({ getShopInfo: vi.fn() }));
vi.mock("../product-names.server", () => ({ fetchProductNames: vi.fn() }));
vi.mock("../models/campaigns.server", () => ({
  getCampaign: vi.fn(),
  createCampaign: vi.fn(),
  updateCampaign: vi.fn(),
}));

const shop = "form-route.myshopify.com";
const redirect = vi.fn(
  (path: string) =>
    new Response(null, { status: 302, headers: { Location: path } }),
);

const saved: Campaign = {
  id: "c1",
  name: "Winter",
  measure: "spend",
  startDate: "2026-12-10",
  endDate: "2026-12-31",
  stackRewards: true,
  shareProgress: false,
  revision: 2,
  createdAt: "2026-12-01T00:00:00.000Z",
  levels: [
    { threshold: 5_000, reward: { kind: "order_amount", amountMinor: 1_250 } },
  ],
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T23:30:00Z"));
  vi.mocked(authenticate.admin).mockResolvedValue({
    admin: { graphql: vi.fn() },
    session: { shop },
    redirect,
  } as unknown as Awaited<ReturnType<typeof authenticate.admin>>);
  vi.mocked(getShopInfo).mockResolvedValue({
    timeZone: "Asia/Manila",
    currencyCode: "USD",
  });
});

const get = (path: string) => new Request(`http://localhost${path}`);

describe("the new campaign page", () => {
  it("starts from the shop's day, not the server's", async () => {
    const result = await (
      newLoader as (a: never) => Promise<{
        initial: { startDate: string; endDate: string };
        today: string;
        currencyCode: string;
      }>
    )({ request: get("/app/campaigns/new") } as never);
    // 23:30 UTC is already the 16th in Manila
    expect(result.today).toBe("2026-12-16");
    expect(result.initial.startDate).toBe("2026-12-16");
    expect(result.initial.endDate).toBe("");
    expect(result.currencyCode).toBe("USD");
  });
});

describe("the edit campaign page", () => {
  const load = (id: string) =>
    (editLoader as (a: never) => Promise<unknown>)({
      request: get(`/app/campaigns/${id}`),
      params: { id },
    } as never);

  it("shows the saved campaign as the merchant would type it", async () => {
    vi.mocked(getCampaign).mockResolvedValue(saved);
    expect(await load("c1")).toEqual({
      initial: {
        name: "Winter",
        measure: "spend",
        startDate: "2026-12-10",
        endDate: "2026-12-31",
        stackRewards: true,
        shareProgress: false,
        levels: [
          {
            threshold: "50.00",
            kind: "order_amount",
            value: "12.50",
            products: [],
          },
        ],
      },
      saved: {
        measure: "spend",
        startDate: "2026-12-10",
        endDate: "2026-12-31",
      },
      today: "2026-12-16",
      currencyCode: "USD",
    });
    expect(getCampaign).toHaveBeenCalledWith(shop, "c1");
  });

  it("answers 404 for a campaign that does not exist", async () => {
    vi.mocked(getCampaign).mockResolvedValue(null);
    await expect(load("nope")).rejects.toMatchObject({ status: 404 });
  });

  it("shows the names of the chosen products, asking Shopify once for all of them", async () => {
    vi.mocked(getCampaign).mockResolvedValue({
      ...saved,
      levels: [
        {
          threshold: 1,
          reward: {
            kind: "product_amount",
            amountMinor: 100,
            productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
          },
        },
        {
          threshold: 2,
          reward: {
            kind: "product_percent",
            percent: 500,
            productIds: ["gid://shopify/Product/2"],
          },
        },
        { threshold: 3, reward: { kind: "free_shipping" } },
      ],
    });
    vi.mocked(fetchProductNames).mockResolvedValue({
      "gid://shopify/Product/1": "Blue mug",
      "gid://shopify/Product/2": null,
    });

    const result = (await load("c1")) as {
      initial: { levels: { products: { id: string; title: string }[] }[] };
    };

    expect(fetchProductNames).toHaveBeenCalledTimes(1);
    expect(fetchProductNames).toHaveBeenCalledWith(expect.anything(), [
      "gid://shopify/Product/1",
      "gid://shopify/Product/2",
      "gid://shopify/Product/2",
    ]);
    expect(result.initial.levels.map((l) => l.products)).toEqual([
      [
        { id: "gid://shopify/Product/1", title: "Blue mug" },
        {
          id: "gid://shopify/Product/2",
          title: "Deleted product 2",
          deleted: true,
        },
      ],
      [
        {
          id: "gid://shopify/Product/2",
          title: "Deleted product 2",
          deleted: true,
        },
      ],
      [],
    ]);
  });

  it("sends a campaign it cannot read back to the list", async () => {
    vi.mocked(getCampaign).mockRejectedValue(new StoredDataError("bad reward"));
    await expect(load("c1")).rejects.toMatchObject({ status: 302 });
    expect(redirect).toHaveBeenCalledWith("/app");
  });

  it("does not hide a real failure as bad data", async () => {
    vi.mocked(getCampaign).mockRejectedValue(new Error("database is down"));
    await expect(load("c1")).rejects.toThrow("database is down");
  });
});
