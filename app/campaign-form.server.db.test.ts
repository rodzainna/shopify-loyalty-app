import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_ACTIVE_CAMPAIGNS } from "@/shared/loyalty/limits";
import { saveCampaignFromRequest } from "./campaign-form.server";
import type { FormResult } from "./campaign-form.server";
import db from "./db.server";
import { getCampaign, listCampaigns } from "./models/campaigns.server";
import { publishCampaigns } from "./publish.server";
import { authenticate } from "./shopify.server";
import { getShopInfo } from "./shop.server";
import { emptyDraft } from "./utils/campaign-form";
import type { CampaignDraft } from "./utils/campaign-form";

// The save path from a posted form to the database (pnpm run test:db). Only the
// Shopify calls are replaced.
vi.mock("./shopify.server", () => ({ authenticate: { admin: vi.fn() } }));
vi.mock("./shop.server", () => ({ getShopInfo: vi.fn() }));
vi.mock("./publish.server", () => ({ publishCampaigns: vi.fn() }));

const shop = `form-${process.pid}.myshopify.com`;

beforeEach(() => {
  vi.mocked(publishCampaigns).mockReset();
  vi.mocked(publishCampaigns).mockResolvedValue({ ok: true });
  vi.mocked(authenticate.admin).mockResolvedValue({
    admin: { graphql: vi.fn() },
    session: { shop },
    redirect: vi.fn(),
  } as unknown as Awaited<ReturnType<typeof authenticate.admin>>);
  vi.mocked(getShopInfo).mockResolvedValue({
    timeZone: "UTC",
    currencyCode: "USD",
  });
});

afterEach(async () => {
  await db.campaign.deleteMany({ where: { shop } });
});

function draft(overrides: Partial<CampaignDraft> = {}): CampaignDraft {
  return {
    ...emptyDraft("2026-12-10"),
    name: "Winter",
    endDate: "2026-12-31",
    levels: [
      { threshold: "50", kind: "order_percent", value: "7.5", products: [] },
      { threshold: "100", kind: "order_amount", value: "12.50", products: [] },
      { threshold: "200", kind: "free_shipping", value: "", products: [] },
    ],
    ...overrides,
  };
}

function post(body: unknown) {
  return new Request("http://localhost/app/campaigns/new", {
    method: "POST",
    body: new URLSearchParams({
      draft: typeof body === "string" ? body : JSON.stringify(body),
    }),
  });
}

// The action answers with data(): a status and a body
async function run(request: Request, id: string | null = null) {
  const response = (await saveCampaignFromRequest(request, id)) as unknown as {
    data: FormResult;
    init: { status?: number } | null;
  };
  // A plain result (success) has no wrapper
  return "data" in response
    ? { body: response.data, status: response.init?.status ?? 200 }
    : { body: response as unknown as FormResult, status: 200 };
}

async function onlyCampaign() {
  const { campaigns } = await listCampaigns(shop);
  expect(campaigns).toHaveLength(1);
  return campaigns[0]!;
}

describe("saving a campaign from the form", () => {
  it("creates a campaign, reading money in the shop's currency", async () => {
    const { body } = await run(post(draft()));
    expect(body).toEqual({ ok: true });

    expect(await onlyCampaign()).toMatchObject({
      name: "Winter",
      measure: "spend",
      startDate: "2026-12-10",
      endDate: "2026-12-31",
      levels: [
        { threshold: 5_000, reward: { kind: "order_percent", percent: 750 } },
        {
          threshold: 10_000,
          reward: { kind: "order_amount", amountMinor: 1_250 },
        },
        { threshold: 20_000, reward: { kind: "free_shipping" } },
      ],
    });
  });

  it("tells checkout after a save, for the shop that saved", async () => {
    await run(post(draft()));
    expect(publishCampaigns).toHaveBeenCalledTimes(1);
    expect(publishCampaigns).toHaveBeenCalledWith(shop, expect.anything());
  });

  it("tells checkout after an edit too", async () => {
    await run(post(draft()));
    const saved = await onlyCampaign();
    await run(post(draft({ name: "Spring" })), saved.id);
    expect(publishCampaigns).toHaveBeenCalledTimes(2);
  });

  it("keeps the campaign, and says ok, when checkout cannot be told", async () => {
    vi.mocked(publishCampaigns).mockResolvedValue({ ok: false });
    const { body, status } = await run(post(draft()));
    expect(status).toBe(200);
    expect(body).toEqual({ ok: true });
    expect(await onlyCampaign()).toMatchObject({ name: "Winter" });
  });

  it("does not tell checkout about a save that was refused", async () => {
    await run(post(draft({ name: "" })));
    await run(post("{nope"));
    await run(post(draft()), "00000000-0000-0000-0000-000000000000");
    expect(publishCampaigns).not.toHaveBeenCalled();
  });

  it("saves product rewards by id, and shows them again", async () => {
    const products = [
      { id: "gid://shopify/Product/11", title: "Blue mug" },
      { id: "gid://shopify/Product/12", title: "Red hat" },
    ];
    const { body } = await run(
      post(
        draft({
          levels: [
            { threshold: "50", kind: "product_percent", value: "15", products },
            {
              threshold: "100",
              kind: "product_amount",
              value: "2.50",
              products: [products[0]!],
            },
          ],
        }),
      ),
    );
    expect(body).toEqual({ ok: true });

    // Only the ids are stored; the titles are the browser's
    expect((await onlyCampaign()).levels).toEqual([
      {
        threshold: 5_000,
        reward: {
          kind: "product_percent",
          percent: 1_500,
          productIds: ["gid://shopify/Product/11", "gid://shopify/Product/12"],
        },
      },
      {
        threshold: 10_000,
        reward: {
          kind: "product_amount",
          amountMinor: 250,
          productIds: ["gid://shopify/Product/11"],
        },
      },
    ]);
  });

  it("answers 400 for a product reward with no products, or a bad id", async () => {
    const none = await run(
      post(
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
      ),
    );
    expect(none.status).toBe(400);
    expect(none.body).toEqual({
      ok: false,
      errors: { "levels.0.products": "Choose at least one product" },
    });

    const bad = await run(
      post(
        draft({
          levels: [
            {
              threshold: "50",
              kind: "product_percent",
              value: "15",
              products: [{ id: "gid://shopify/Order/5", title: "x" }],
            },
          ],
        }),
      ),
    );
    expect(bad.body).toEqual({
      ok: false,
      errors: { "levels.0.products": "A product is not valid" },
    });
    expect((await listCampaigns(shop)).campaigns).toHaveLength(0);
  });

  it("reads a currency without minor units as whole numbers", async () => {
    vi.mocked(getShopInfo).mockResolvedValue({
      timeZone: "UTC",
      currencyCode: "JPY",
    });
    await run(
      post(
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
      ),
    );
    expect((await onlyCampaign()).levels).toEqual([
      { threshold: 5_000, reward: { kind: "order_amount", amountMinor: 300 } },
    ]);
  });

  it("answers 400 with a message per field and saves nothing", async () => {
    const { body, status } = await run(
      post(
        draft({
          name: "",
          levels: [{ threshold: "x", kind: "", value: "", products: [] }],
        }),
      ),
    );
    expect(status).toBe(400);
    expect(body).toEqual({
      ok: false,
      errors: {
        name: "Enter a name",
        "levels.0.threshold": "Enter a whole number above 0",
        "levels.0.reward": "Choose a reward",
      },
    });
    expect((await listCampaigns(shop)).campaigns).toHaveLength(0);
  });

  it("answers 400 to a form it cannot read", async () => {
    const { body, status } = await run(post("{nope"));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      ok: false,
      errors: { form: expect.any(String) },
    });
    expect((await listCampaigns(shop)).campaigns).toHaveLength(0);
  });

  it("answers 400 with the limit message when the shop is full", async () => {
    for (let i = 0; i < MAX_ACTIVE_CAMPAIGNS; i++) {
      await run(post(draft({ name: `Campaign ${i}` })));
    }
    const { body, status } = await run(post(draft({ name: "One too many" })));
    expect(status).toBe(400);
    expect(body).toMatchObject({
      ok: false,
      errors: { form: expect.stringContaining("at most 10") },
    });
  });

  it("edits a campaign and shows the saved values again", async () => {
    await run(post(draft()));
    const created = await onlyCampaign();

    const { body } = await run(
      post(
        draft({
          name: "Winter sale",
          levels: [
            {
              threshold: "75.50",
              kind: "order_percent",
              value: "10",
              products: [],
            },
          ],
        }),
      ),
      created.id,
    );
    expect(body).toEqual({ ok: true });

    const edited = await getCampaign(shop, created.id);
    expect(edited).toMatchObject({
      name: "Winter sale",
      // the days and measure did not change
      revision: created.revision,
      levels: [
        { threshold: 7_550, reward: { kind: "order_percent", percent: 1_000 } },
      ],
    });
  });

  it("answers 404 for a campaign that is gone, and creates nothing", async () => {
    const { body, status } = await run(
      post(draft()),
      "00000000-0000-0000-0000-000000000000",
    );
    expect(status).toBe(404);
    expect(body).toMatchObject({
      ok: false,
      errors: { form: expect.any(String) },
    });
    expect((await listCampaigns(shop)).campaigns).toHaveLength(0);
  });

  it("does not touch another shop's campaign", async () => {
    await run(post(draft()));
    const mine = await onlyCampaign();

    vi.mocked(authenticate.admin).mockResolvedValue({
      admin: { graphql: vi.fn() },
      session: { shop: "someone-else.myshopify.com" },
      redirect: vi.fn(),
    } as unknown as Awaited<ReturnType<typeof authenticate.admin>>);
    const { status } = await run(post(draft({ name: "Hijacked" })), mine.id);

    expect(status).toBe(404);
    expect((await getCampaign(shop, mine.id))?.name).toBe("Winter");
  });
});
