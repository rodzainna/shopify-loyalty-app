import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readConfig } from "@/shared/loyalty/config";
import type { CampaignInput } from "@/shared/loyalty/types";
import {
  findOwnDiscounts,
  getDiscountStatus,
  publishToShopify,
  switchOnDiscount,
} from "./checkout-discount.server";
import db from "./db.server";
import { toLevelRows } from "./models/campaign-mapper";
import {
  archiveCampaign,
  createCampaign,
  saveSettings,
} from "./models/campaigns.server";
import {
  discountCopies,
  discountStatus,
  isPublishPending,
  publishCampaigns,
} from "./publish.server";
import { getShopInfo } from "./shop.server";

// Publishing against a real Postgres (pnpm run test:db), where the lock and the
// counts are the point. Only the calls to Shopify are replaced.
vi.mock("./checkout-discount.server", () => ({
  publishToShopify: vi.fn(),
  getDiscountStatus: vi.fn(),
  switchOnDiscount: vi.fn(),
  findOwnDiscounts: vi.fn(),
}));
vi.mock("./shop.server", () => ({ getShopInfo: vi.fn() }));

const admin = { graphql: vi.fn() };
const shops: string[] = [];
let counter = 0;
let error: ReturnType<typeof vi.spyOn>;

function newShop(): string {
  const shop = `publish-${process.pid}-${counter++}.myshopify.com`;
  shops.push(shop);
  return shop;
}

beforeEach(() => {
  vi.mocked(getShopInfo).mockResolvedValue({
    timeZone: "UTC",
    currencyCode: "EUR",
  });
  vi.mocked(publishToShopify).mockResolvedValue("gid://shopify/Discount/1");
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(async () => {
  vi.mocked(publishToShopify).mockReset();
  vi.mocked(getDiscountStatus).mockReset();
  vi.mocked(switchOnDiscount).mockReset();
  vi.mocked(findOwnDiscounts).mockReset();
  error.mockRestore();
  await db.campaign.deleteMany({ where: { shop: { in: shops } } });
  await db.shopSettings.deleteMany({ where: { shop: { in: shops } } });
  shops.length = 0;
});

function input(overrides: Partial<CampaignInput> = {}): CampaignInput {
  return {
    name: "Winter",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    stackRewards: true,
    shareProgress: true,
    levels: [{ threshold: 5_000, reward: { kind: "free_shipping" } }],
    ...overrides,
  };
}

async function created(shop: string, overrides: Partial<CampaignInput> = {}) {
  const result = await createCampaign(shop, input(overrides));
  if (!result.ok) throw new Error(`setup failed: ${JSON.stringify(result)}`);
  return result.campaign;
}

async function stored(shop: string) {
  return db.shopSettings.findUniqueOrThrow({ where: { shop } });
}

function sentConfig(call = 0) {
  return vi.mocked(publishToShopify).mock.calls[call]![2];
}

describe("publishCampaigns", () => {
  it("sends the shop's campaigns, its stacking mode and its currency", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await saveSettings(shop, { percentStacking: "multiply" });

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: true });

    expect(publishToShopify).toHaveBeenCalledTimes(1);
    expect(publishToShopify).toHaveBeenCalledWith(
      admin,
      null,
      expect.anything(),
      expect.any(Function),
    );
    expect(readConfig(sentConfig())).toEqual({
      percentStacking: "multiply",
      currencyCode: "EUR",
      campaigns: [
        {
          id: campaign.id,
          measure: "spend",
          startDate: "2026-12-01",
          endDate: "2026-12-31",
          stackRewards: true,
          levels: campaign.levels,
        },
      ],
    });
  });

  it("leaves out archived campaigns and other shops' campaigns", async () => {
    const shop = newShop();
    const kept = await created(shop, { name: "Kept" });
    const archived = await created(shop, { name: "Archived" });
    await archiveCampaign(shop, archived.id);
    await created(newShop(), { name: "Someone else's" });

    await publishCampaigns(shop, admin);

    expect(sentConfig().campaigns.map((c) => c.id)).toEqual([kept.id]);
  });

  it("publishes an empty set, so an archived last campaign stops applying", async () => {
    const shop = newShop();
    const only = await created(shop);
    await publishCampaigns(shop, admin);
    await archiveCampaign(shop, only.id);
    expect(await isPublishPending(shop)).toBe(true);

    await publishCampaigns(shop, admin);

    expect(sentConfig(1).campaigns).toEqual([]);
    expect(await isPublishPending(shop)).toBe(false);
  });

  it("remembers the discount, and gives its id back to Shopify next time", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    expect((await stored(shop)).discountId).toBe("gid://shopify/Discount/1");

    await created(shop, { name: "Second" });
    await publishCampaigns(shop, admin);

    expect(publishToShopify).toHaveBeenLastCalledWith(
      admin,
      "gid://shopify/Discount/1",
      expect.anything(),
      expect.anything(),
    );
  });

  it("takes the id of a discount that had to be created again", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(publishToShopify).mockResolvedValue("gid://shopify/Discount/2");

    await publishCampaigns(shop, admin);

    expect((await stored(shop)).discountId).toBe("gid://shopify/Discount/2");
  });

  it("works for a shop that has never saved anything", async () => {
    const shop = newShop();
    expect(await publishCampaigns(shop, admin)).toEqual({ ok: true });
    expect(sentConfig().campaigns).toEqual([]);
    expect(await isPublishPending(shop)).toBe(false);
  });
});

describe("whether a publish is pending", () => {
  it("is not for a shop that has never saved anything", async () => {
    expect(await isPublishPending(newShop())).toBe(false);
  });

  it("is after each kind of save, until a publish carries it", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(await isPublishPending(shop)).toBe(true);
    await publishCampaigns(shop, admin);
    expect(await isPublishPending(shop)).toBe(false);

    await saveSettings(shop, { percentStacking: "multiply" });
    expect(await isPublishPending(shop)).toBe(true);
    await publishCampaigns(shop, admin);

    await archiveCampaign(shop, campaign.id);
    expect(await isPublishPending(shop)).toBe(true);
  });

  it("is per shop", async () => {
    const shop = newShop();
    await created(shop);
    expect(await isPublishPending(newShop())).toBe(false);
  });
});

describe("when publishing fails", () => {
  it("reports it, keeps the campaign, and stays pending", async () => {
    const shop = newShop();
    await created(shop);
    vi.mocked(publishToShopify).mockRejectedValue(new Error("Shopify is down"));

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: false });

    expect(await isPublishPending(shop)).toBe(true);
    const row = await stored(shop);
    expect(row.discountId).toBeNull();
    expect(row.publishedSeq).toBe(0);
    expect(await db.campaign.count({ where: { shop } })).toBe(1);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(shop),
      expect.objectContaining({ message: "Shopify is down" }),
    );
  });

  it("goes through on the next try", async () => {
    const shop = newShop();
    await created(shop);
    vi.mocked(publishToShopify).mockRejectedValueOnce(new Error("Down"));
    await publishCampaigns(shop, admin);

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: true });
    expect(await isPublishPending(shop)).toBe(false);
  });

  it("does not forget the discount it already had", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    await created(shop, { name: "Second" });
    vi.mocked(publishToShopify).mockRejectedValue(new Error("Down"));

    await publishCampaigns(shop, admin);

    expect((await stored(shop)).discountId).toBe("gid://shopify/Discount/1");
  });

  it("keeps a discount Shopify made even when the publish then fails", async () => {
    const shop = newShop();
    await created(shop);
    vi.mocked(publishToShopify).mockImplementationOnce(
      async (_admin, _known, _config, onCreated) => {
        await onCreated?.("gid://shopify/Discount/9");
        throw new Error("The transaction timed out");
      },
    );

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: false });

    // Still pending, but the next try updates that discount instead of making another
    expect(await isPublishPending(shop)).toBe(true);
    expect((await stored(shop)).discountId).toBe("gid://shopify/Discount/9");
    await publishCampaigns(shop, admin);
    expect(publishToShopify).toHaveBeenLastCalledWith(
      admin,
      "gid://shopify/Discount/9",
      expect.anything(),
      expect.anything(),
    );
  });

  it("reports it when the shop cannot be read, without asking Shopify", async () => {
    const shop = newShop();
    await created(shop);
    vi.mocked(getShopInfo).mockRejectedValue(new Error("No shop"));

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: false });
    expect(publishToShopify).not.toHaveBeenCalled();
  });

  it("does not send a set that is too big, whatever got it there", async () => {
    const shop = newShop();
    const productIds = Array.from(
      { length: 20 },
      (_, i) => `gid://shopify/Product/${1_000_000_000_000 + i}`,
    );
    const levels = [1, 2, 3, 4, 5].map((n) => ({
      threshold: n * 1_000,
      reward: { kind: "product_percent" as const, percent: 500, productIds },
    }));
    // Written straight to the database, past the check that a save makes
    for (let i = 0; i < 4; i++) {
      await db.campaign.create({
        data: {
          shop,
          ...input({ name: `Big ${i}` }),
          levels: { create: toLevelRows(levels) },
        },
      });
    }

    expect(await publishCampaigns(shop, admin)).toEqual({ ok: false });

    expect(publishToShopify).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(shop),
      expect.objectContaining({ message: expect.stringContaining("too big") }),
    );
  });

  it("passes on a lost access, and stores nothing", async () => {
    const shop = newShop();
    await created(shop);
    const refusal = new Response(null, { status: 401 });
    vi.mocked(publishToShopify).mockRejectedValue(refusal);

    await expect(publishCampaigns(shop, admin)).rejects.toBe(refusal);

    expect(await isPublishPending(shop)).toBe(true);
    expect(error).not.toHaveBeenCalled();
  });
});

describe("publishes that overlap", () => {
  it("run one after the other, the second seeing what the first stored", async () => {
    const shop = newShop();
    await created(shop);
    let running = 0;
    let most = 0;
    vi.mocked(publishToShopify).mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 50));
      running--;
      return "gid://shopify/Discount/1";
    });

    await Promise.all([
      publishCampaigns(shop, admin),
      publishCampaigns(shop, admin),
      publishCampaigns(shop, admin),
    ]);

    expect(most).toBe(1);
    const known = vi.mocked(publishToShopify).mock.calls.map((call) => call[1]);
    expect(known).toEqual([
      null,
      "gid://shopify/Discount/1",
      "gid://shopify/Discount/1",
    ]);
  });

  it("do not make a save that came during one look published", async () => {
    const shop = newShop();
    await created(shop);
    let release: () => void = () => {};
    vi.mocked(publishToShopify).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return "gid://shopify/Discount/1";
    });

    const publishing = publishCampaigns(shop, admin);
    // Wait until the publish has read the database and is out at Shopify
    await vi.waitFor(() => expect(publishToShopify).toHaveBeenCalled());
    await created(shop, { name: "Saved meanwhile" });
    release();
    await publishing;

    expect(sentConfig().campaigns).toHaveLength(1);
    expect(await isPublishPending(shop)).toBe(true);

    // Its own publish then carries it
    await publishCampaigns(shop, admin);
    expect(sentConfig(1).campaigns).toHaveLength(2);
    expect(await isPublishPending(shop)).toBe(false);
  });

  it("do not hold up a save while Shopify is slow", async () => {
    const shop = newShop();
    await created(shop);
    let release: () => void = () => {};
    vi.mocked(publishToShopify).mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => (release = resolve));
      return "gid://shopify/Discount/1";
    });
    const publishing = publishCampaigns(shop, admin);
    await vi.waitFor(() => expect(publishToShopify).toHaveBeenCalled());

    const result = await createCampaign(shop, input({ name: "Quick" }));

    expect(result.ok).toBe(true);
    release();
    await publishing;
  });
});

describe("publishCampaigns asked to repair", () => {
  async function shopWithDiscount() {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(switchOnDiscount).mockClear();
    vi.mocked(publishToShopify).mockClear();
    return shop;
  }

  it("switches the saved discount on, before it publishes", async () => {
    const shop = await shopWithDiscount();

    expect(await publishCampaigns(shop, admin, { repair: true })).toEqual({
      ok: true,
    });

    expect(switchOnDiscount).toHaveBeenCalledExactlyOnceWith(
      admin,
      "gid://shopify/Discount/1",
    );
    expect(
      vi.mocked(switchOnDiscount).mock.invocationCallOrder[0],
    ).toBeLessThan(vi.mocked(publishToShopify).mock.invocationCallOrder[0]!);
  });

  it("leaves a discount alone on an ordinary publish", async () => {
    const shop = await shopWithDiscount();
    await publishCampaigns(shop, admin);
    expect(switchOnDiscount).not.toHaveBeenCalled();
  });

  it("has nothing to switch on before a discount has been made", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin, { repair: true });
    expect(switchOnDiscount).not.toHaveBeenCalled();
    expect(publishToShopify).toHaveBeenCalledTimes(1);
  });

  it("publishes nothing, and says so, when it cannot switch the discount on", async () => {
    const shop = await shopWithDiscount();
    await created(shop, { name: "Spring" });
    vi.mocked(switchOnDiscount).mockRejectedValueOnce(new Error("Refused"));

    expect(await publishCampaigns(shop, admin, { repair: true })).toEqual({
      ok: false,
    });

    expect(publishToShopify).not.toHaveBeenCalled();
    expect(await isPublishPending(shop)).toBe(true);
  });
});

describe("discountStatus", () => {
  it("answers what Shopify says about the saved discount", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(getDiscountStatus).mockResolvedValue("off");

    expect(await discountStatus(shop, admin)).toBe("off");
    expect(getDiscountStatus).toHaveBeenCalledWith(
      admin,
      "gid://shopify/Discount/1",
    );
  });

  it("does not ask Shopify when there is no discount yet", async () => {
    const shop = newShop();
    await created(shop);
    expect(await discountStatus(shop, admin)).toBeNull();
    expect(await discountStatus(newShop(), admin)).toBeNull();
    expect(getDiscountStatus).not.toHaveBeenCalled();
  });

  it("answers null, and logs, when Shopify cannot say", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(getDiscountStatus).mockRejectedValue(new Error("Down"));

    expect(await discountStatus(shop, admin)).toBeNull();
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(shop),
      expect.any(Error),
    );
  });

  it("passes on a lost access", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    const refusal = new Response(null, { status: 401 });
    vi.mocked(getDiscountStatus).mockRejectedValue(refusal);

    await expect(discountStatus(shop, admin)).rejects.toBe(refusal);
  });
});

describe("discountCopies", () => {
  const ids = ["gid://shopify/Discount/1", "gid://shopify/Discount/2"];

  it("counts the discounts of this app that Shopify has", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(findOwnDiscounts).mockResolvedValue({ ids, more: false });

    expect(await discountCopies(shop, admin)).toBe(2);
    // One page only: this runs on every page load
    expect(findOwnDiscounts).toHaveBeenCalledWith(admin, 1);
  });

  it("does not ask Shopify when nothing has been published yet", async () => {
    const shop = newShop();
    await created(shop);
    expect(await discountCopies(shop, admin)).toBe(0);
    expect(await discountCopies(newShop(), admin)).toBe(0);
    expect(findOwnDiscounts).not.toHaveBeenCalled();
  });

  it("answers 0, and logs, when Shopify cannot say", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    vi.mocked(findOwnDiscounts).mockRejectedValue(new Error("Down"));

    expect(await discountCopies(shop, admin)).toBe(0);
    expect(error).toHaveBeenCalledWith(
      expect.stringContaining(shop),
      expect.any(Error),
    );
  });

  it("passes on a lost access", async () => {
    const shop = newShop();
    await created(shop);
    await publishCampaigns(shop, admin);
    const refusal = new Response(null, { status: 401 });
    vi.mocked(findOwnDiscounts).mockRejectedValue(refusal);

    await expect(discountCopies(shop, admin)).rejects.toBe(refusal);
  });
});
