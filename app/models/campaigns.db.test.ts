import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_ACTIVE_CAMPAIGNS } from "../../shared/loyalty/limits";
import type { CampaignInput } from "../../shared/loyalty/types";
import db from "../db.server";
import {
  archiveCampaign,
  createCampaign,
  getCampaign,
  getSettings,
  listCampaigns,
  lockShop,
  saveSettings,
  updateCampaign,
} from "./campaigns.server";

// These run against a real Postgres (pnpm run test:db), because the transaction,
// the cascade and the CHECK constraints are the point.

// The rollback test needs validation to let a bad campaign through to the database
vi.mock("../../shared/loyalty/validation", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../../shared/loyalty/validation")>();
  return { ...actual, validateCampaign: vi.fn(actual.validateCampaign) };
});

// A real bug in the mapper must not be mistaken for bad stored data
vi.mock("./campaign-mapper", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./campaign-mapper")>();
  return { ...actual, toCampaign: vi.fn(actual.toCampaign) };
});

const shops: string[] = [];
let counter = 0;

function newShop(): string {
  const shop = `models-${process.pid}-${counter++}.myshopify.com`;
  shops.push(shop);
  return shop;
}

afterEach(async () => {
  // Levels go with their campaign (cascade)
  await db.campaign.deleteMany({ where: { shop: { in: shops } } });
  await db.shopSettings.deleteMany({ where: { shop: { in: shops } } });
  shops.length = 0;
});

async function campaignsOf(shop: string) {
  return (await listCampaigns(shop)).campaigns;
}

function input(overrides: Partial<CampaignInput> = {}): CampaignInput {
  return {
    name: "Winter",
    measure: "spend",
    startDate: "2026-12-01",
    endDate: "2026-12-31",
    stackRewards: true,
    shareProgress: true,
    levels: [
      { threshold: 5_000, reward: { kind: "order_percent", percent: 500 } },
      { threshold: 10_000, reward: { kind: "free_shipping" } },
    ],
    ...overrides,
  };
}

async function created(shop: string, overrides: Partial<CampaignInput> = {}) {
  const result = await createCampaign(shop, input(overrides));
  if (!result.ok) throw new Error(`setup failed: ${JSON.stringify(result)}`);
  return result.campaign;
}

describe("createCampaign", () => {
  it("saves the campaign with its levels, starting at revision 1", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(campaign).toMatchObject({ ...input(), revision: 1 });
    expect(campaign.id).toBeTruthy();
    expect(Date.parse(campaign.createdAt)).not.toBeNaN();
  });

  it("saves the name without the spaces around it", async () => {
    const campaign = await created(newShop(), { name: "  Winter  " });
    expect(campaign.name).toBe("Winter");
  });

  it("keeps every kind of reward exactly as given", async () => {
    const shop = newShop();
    const levels: CampaignInput["levels"] = [
      { threshold: 1, reward: { kind: "order_percent", percent: 750 } },
      { threshold: 2, reward: { kind: "order_amount", amountMinor: 500 } },
      {
        threshold: 3,
        reward: {
          kind: "product_percent",
          percent: 1_000,
          productIds: ["gid://shopify/Product/1", "gid://shopify/Product/2"],
        },
      },
      {
        threshold: 4,
        reward: {
          kind: "product_amount",
          amountMinor: 250,
          productIds: ["gid://shopify/Product/3"],
        },
      },
      { threshold: 5, reward: { kind: "free_shipping" } },
    ];
    const campaign = await created(shop, { levels });
    expect(campaign.levels).toEqual(levels);
    expect((await getCampaign(shop, campaign.id))?.levels).toEqual(levels);
  });

  it("can be read back by id and in the list", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(await getCampaign(shop, campaign.id)).toEqual(campaign);
    expect(await campaignsOf(shop)).toEqual([campaign]);
  });

  it("returns the errors, and saves nothing, for an invalid campaign", async () => {
    const shop = newShop();
    const result = await createCampaign(
      shop,
      input({ name: "  ", levels: [] }),
    );
    expect(result).toMatchObject({
      ok: false,
      errors: { name: expect.any(String), levels: expect.any(String) },
    });
    expect(await campaignsOf(shop)).toEqual([]);
  });

  it("stores a threshold above 32 bits", async () => {
    const shop = newShop();
    const campaign = await created(shop, {
      levels: [
        {
          threshold: 1_000_000_000_000,
          reward: { kind: "free_shipping" },
        },
      ],
    });
    expect(campaign.levels[0]?.threshold).toBe(1_000_000_000_000);
  });

  it("allows a one-day campaign", async () => {
    const shop = newShop();
    const campaign = await created(shop, {
      startDate: "2026-12-24",
      endDate: "2026-12-24",
    });
    expect(campaign.startDate).toBe(campaign.endDate);
  });

  describe("the limit on campaigns", () => {
    async function fill(shop: string, count: number) {
      for (let i = 0; i < count; i++) await created(shop, { name: `C${i}` });
    }

    it("refuses an extra campaign once the shop has the maximum", async () => {
      const shop = newShop();
      await fill(shop, MAX_ACTIVE_CAMPAIGNS);
      const result = await createCampaign(shop, input());
      expect(result).toMatchObject({
        ok: false,
        errors: { form: expect.stringContaining(String(MAX_ACTIVE_CAMPAIGNS)) },
      });
      expect(await campaignsOf(shop)).toHaveLength(MAX_ACTIVE_CAMPAIGNS);
    });

    it("does not count archived campaigns", async () => {
      const shop = newShop();
      await fill(shop, MAX_ACTIVE_CAMPAIGNS);
      const [first] = await campaignsOf(shop);
      await archiveCampaign(shop, first!.id);
      expect((await createCampaign(shop, input())).ok).toBe(true);
    });

    it("does not count another shop's campaigns", async () => {
      const other = newShop();
      await fill(other, MAX_ACTIVE_CAMPAIGNS);
      expect((await createCampaign(newShop(), input())).ok).toBe(true);
    });

    it("holds when several saves arrive at the same moment", async () => {
      const shop = newShop();
      const results = await Promise.all(
        Array.from({ length: MAX_ACTIVE_CAMPAIGNS + 3 }, (_, i) =>
          createCampaign(shop, input({ name: `C${i}` })),
        ),
      );
      expect(results.filter((result) => result.ok)).toHaveLength(
        MAX_ACTIVE_CAMPAIGNS,
      );
      expect(await campaignsOf(shop)).toHaveLength(MAX_ACTIVE_CAMPAIGNS);
    });
  });
});

describe("listCampaigns and getCampaign", () => {
  it("lists the oldest campaign first", async () => {
    const shop = newShop();
    const a = await created(shop, { name: "A" });
    const b = await created(shop, { name: "B" });
    const c = await created(shop, { name: "C" });
    expect((await campaignsOf(shop)).map((campaign) => campaign.id)).toEqual([
      a.id,
      b.id,
      c.id,
    ]);
  });

  it("leaves out archived campaigns", async () => {
    const shop = newShop();
    const kept = await created(shop, { name: "Kept" });
    const gone = await created(shop, { name: "Gone" });
    await archiveCampaign(shop, gone.id);
    expect(await campaignsOf(shop)).toEqual([kept]);
    expect(await getCampaign(shop, gone.id)).toBeNull();
  });

  it("never shows another shop's campaign", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    const other = newShop();
    expect(await getCampaign(other, campaign.id)).toBeNull();
    expect(await campaignsOf(other)).toEqual([]);
  });

  it("gives null for an id that does not exist", async () => {
    expect(await getCampaign(newShop(), "nope")).toBeNull();
  });

  it("lists a broken campaign apart, and still lists the healthy ones", async () => {
    const shop = newShop();
    const healthy = await created(shop, { name: "Healthy" });
    const broken = await created(shop, { name: "Broken" });
    await db.level.update({
      where: {
        campaignId_position: { campaignId: broken.id, position: 0 },
      },
      data: { reward: { kind: "order_percent", percent: 0 } },
    });
    const { campaigns, broken: problems } = await listCampaigns(shop);
    expect(campaigns).toEqual([healthy]);
    expect(problems).toEqual([
      {
        id: broken.id,
        name: "Broken",
        problem: expect.stringContaining("reward"),
      },
    ]);
  });

  it("does not call a campaign broken when the mapper itself fails", async () => {
    const { toCampaign } = await import("./campaign-mapper");
    const shop = newShop();
    await created(shop);
    vi.mocked(toCampaign).mockImplementationOnce(() => {
      throw new TypeError("a bug, not bad data");
    });
    await expect(listCampaigns(shop)).rejects.toThrow("a bug, not bad data");
  });

  it("can archive a broken campaign", async () => {
    const shop = newShop();
    const broken = await created(shop);
    // The database refuses an unknown measure, but not a reward the app rejects
    await db.level.update({
      where: { campaignId_position: { campaignId: broken.id, position: 0 } },
      data: { reward: { kind: "order_percent", percent: 0 } },
    });
    expect((await listCampaigns(shop)).broken).toHaveLength(1);
    expect(await archiveCampaign(shop, broken.id)).toBe(true);
    expect(await listCampaigns(shop)).toEqual({ campaigns: [], broken: [] });
  });

  it("throws, naming the campaign, when a stored reward is broken", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await db.level.update({
      where: {
        campaignId_position: { campaignId: campaign.id, position: 0 },
      },
      data: { reward: { kind: "order_percent", percent: 0 } },
    });
    await expect(getCampaign(shop, campaign.id)).rejects.toThrow(campaign.id);
  });
});

describe("updateCampaign", () => {
  it("changes the fields and replaces the levels", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    const changed = input({
      name: "Spring",
      stackRewards: false,
      shareProgress: false,
      levels: [{ threshold: 1, reward: { kind: "free_shipping" } }],
    });
    const result = await updateCampaign(shop, campaign.id, changed);
    expect(result).toMatchObject({ ok: true });
    expect(await getCampaign(shop, campaign.id)).toMatchObject(changed);
  });

  it("can add levels as well as remove them", async () => {
    const shop = newShop();
    const campaign = await created(shop, {
      levels: [{ threshold: 1, reward: { kind: "free_shipping" } }],
    });
    await updateCampaign(shop, campaign.id, input());
    expect((await getCampaign(shop, campaign.id))?.levels).toEqual(
      input().levels,
    );
  });

  it("saves the name without the spaces around it", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await updateCampaign(shop, campaign.id, input({ name: "  Spring " }));
    expect((await getCampaign(shop, campaign.id))?.name).toBe("Spring");
  });

  it("keeps the id and the created time", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await updateCampaign(shop, campaign.id, input({ name: "Renamed" }));
    const after = await getCampaign(shop, campaign.id);
    expect(after?.id).toBe(campaign.id);
    expect(after?.createdAt).toBe(campaign.createdAt);
  });

  describe("the revision", () => {
    async function revisionAfter(change: Partial<CampaignInput>) {
      const shop = newShop();
      const campaign = await created(shop);
      const result = await updateCampaign(shop, campaign.id, input(change));
      if (!result || !result.ok) throw new Error("update failed");
      return result.campaign.revision;
    }

    it.each([
      ["the name", { name: "Renamed" }],
      ["the switches", { stackRewards: false, shareProgress: false }],
      [
        "the levels",
        { levels: [{ threshold: 9, reward: { kind: "free_shipping" } }] },
      ],
      ["nothing", {}],
    ] as [string, Partial<CampaignInput>][])(
      "stays the same when %s changes",
      async (_, change) => {
        expect(await revisionAfter(change)).toBe(1);
      },
    );

    it.each([
      ["the measure", { measure: "orders" }],
      ["the start day", { startDate: "2026-12-02" }],
      ["the end day", { endDate: "2026-12-30" }],
    ] as [string, Partial<CampaignInput>][])(
      "goes up by one when %s changes",
      async (_, change) => {
        expect(await revisionAfter(change)).toBe(2);
      },
    );

    it("goes up by one, not three, when all of them change", async () => {
      expect(
        await revisionAfter({
          measure: "items",
          startDate: "2026-12-02",
          endDate: "2026-12-30",
        }),
      ).toBe(2);
    });

    it("counts every window change when saves arrive at the same moment", async () => {
      const shop = newShop();
      const campaign = await created(shop);
      await Promise.all(
        ["2026-12-20", "2026-12-21", "2026-12-22"].map((endDate) =>
          updateCampaign(shop, campaign.id, input({ endDate })),
        ),
      );
      expect((await getCampaign(shop, campaign.id))?.revision).toBe(4);
    });
  });

  it("gives null for another shop's campaign, and changes nothing", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(
      await updateCampaign(newShop(), campaign.id, input({ name: "Hijacked" })),
    ).toBeNull();
    expect(await getCampaign(shop, campaign.id)).toEqual(campaign);
  });

  it("gives null for an archived campaign, and changes nothing", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await archiveCampaign(shop, campaign.id);
    expect(
      await updateCampaign(shop, campaign.id, input({ name: "Late" })),
    ).toBeNull();
    const row = await db.campaign.findUnique({ where: { id: campaign.id } });
    expect(row?.name).toBe(campaign.name);
  });

  it("gives null for an id that does not exist", async () => {
    expect(await updateCampaign(newShop(), "nope", input())).toBeNull();
  });

  it("returns the errors, and changes nothing, for invalid input", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    const result = await updateCampaign(
      shop,
      campaign.id,
      input({ endDate: "2026-11-01" }),
    );
    expect(result).toMatchObject({
      ok: false,
      errors: { endDate: expect.any(String) },
    });
    expect(await getCampaign(shop, campaign.id)).toEqual(campaign);
  });

  it("leaves the old campaign untouched when the database refuses a save", async () => {
    const { validateCampaign } =
      await import("../../shared/loyalty/validation");
    const shop = newShop();
    const campaign = await created(shop);
    // Validation passes this, but the database refuses a threshold of 0
    vi.mocked(validateCampaign).mockReturnValueOnce({});
    await expect(
      updateCampaign(
        shop,
        campaign.id,
        input({
          name: "Half saved",
          endDate: "2026-12-30",
          levels: [{ threshold: 0, reward: { kind: "free_shipping" } }],
        }),
      ),
    ).rejects.toThrow();
    expect(await getCampaign(shop, campaign.id)).toEqual(campaign);
  });
});

describe("archiveCampaign", () => {
  it("hides the campaign but keeps the row", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(await archiveCampaign(shop, campaign.id)).toBe(true);
    const row = await db.campaign.findUnique({ where: { id: campaign.id } });
    expect(row?.archivedAt).toBeInstanceOf(Date);
  });

  it("waits for a save of the same shop that is in progress", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let locked!: () => void;
    const lockTaken = new Promise<void>((resolve) => (locked = resolve));
    // Stands in for a save that holds the shop's lock
    const otherSave = db.$transaction(async (tx) => {
      await lockShop(tx, shop);
      locked();
      await held;
    });
    await lockTaken;
    let archived = false;
    const archiving = archiveCampaign(shop, campaign.id).then((result) => {
      archived = true;
      return result;
    });
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(archived).toBe(false);
    release();
    await otherSave;
    expect(await archiving).toBe(true);
  });

  it("says no the second time", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    await archiveCampaign(shop, campaign.id);
    expect(await archiveCampaign(shop, campaign.id)).toBe(false);
  });

  it("does not archive another shop's campaign", async () => {
    const shop = newShop();
    const campaign = await created(shop);
    expect(await archiveCampaign(newShop(), campaign.id)).toBe(false);
    expect(await getCampaign(shop, campaign.id)).toEqual(campaign);
  });

  it("says no for an id that does not exist", async () => {
    expect(await archiveCampaign(newShop(), "nope")).toBe(false);
  });
});

describe("settings", () => {
  it("default to adding percentages up for a shop that never saved them", async () => {
    expect(await getSettings(newShop())).toEqual({ percentStacking: "add_up" });
  });

  it("save and read back, and can be changed again", async () => {
    const shop = newShop();
    expect(await saveSettings(shop, { percentStacking: "multiply" })).toEqual({
      ok: true,
      settings: { percentStacking: "multiply" },
    });
    expect(await getSettings(shop)).toEqual({ percentStacking: "multiply" });
    await saveSettings(shop, { percentStacking: "add_up" });
    expect(await getSettings(shop)).toEqual({ percentStacking: "add_up" });
  });

  it("refuse an unknown mode, and keep what was saved", async () => {
    const shop = newShop();
    await saveSettings(shop, { percentStacking: "multiply" });
    const result = await saveSettings(shop, { percentStacking: "max" });
    expect(result).toMatchObject({
      ok: false,
      errors: { percentStacking: expect.any(String) },
    });
    expect(await getSettings(shop)).toEqual({ percentStacking: "multiply" });
  });

  it("belong to one shop", async () => {
    const shop = newShop();
    await saveSettings(shop, { percentStacking: "multiply" });
    expect(await getSettings(newShop())).toEqual({ percentStacking: "add_up" });
  });
});
