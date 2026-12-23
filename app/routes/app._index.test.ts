import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Campaign } from "@/shared/loyalty/types";
import { resetBrokenReport } from "../models/broken-report.server";
import {
  archiveCampaign,
  getSettings,
  listCampaigns,
  saveSettings,
} from "../models/campaigns.server";
import {
  discountCopies,
  discountStatus,
  isPublishPending,
  publishCampaigns,
} from "../publish.server";
import { authenticate } from "../shopify.server";
import { getShopInfo } from "../shop.server";
import { action, loader, shouldRevalidate } from "./app._index";

vi.mock("../shopify.server", () => ({
  authenticate: { admin: vi.fn() },
}));
vi.mock("../shop.server", () => ({ getShopInfo: vi.fn() }));
vi.mock("../publish.server", () => ({
  discountCopies: vi.fn(),
  discountStatus: vi.fn(),
  isPublishPending: vi.fn(),
  publishCampaigns: vi.fn(),
}));
vi.mock("../models/campaigns.server", () => ({
  listCampaigns: vi.fn(),
  getSettings: vi.fn(),
  saveSettings: vi.fn(),
  archiveCampaign: vi.fn(),
}));

const shop = "route-test.myshopify.com";

function campaign(overrides: Partial<Campaign> = {}): Campaign {
  return {
    id: "c1",
    name: "Winter",
    measure: "spend",
    startDate: "2026-12-10",
    endDate: "2026-12-31",
    stackRewards: true,
    shareProgress: true,
    revision: 1,
    createdAt: "2026-12-01T00:00:00.000Z",
    levels: [{ threshold: 5_000, reward: { kind: "free_shipping" } }],
    ...overrides,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  resetBrokenReport();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
  vi.mocked(authenticate.admin).mockResolvedValue({
    admin: { graphql: vi.fn() },
    session: { shop },
  } as unknown as Awaited<ReturnType<typeof authenticate.admin>>);
  vi.mocked(getShopInfo).mockResolvedValue({
    timeZone: "UTC",
    currencyCode: "USD",
  });
  vi.mocked(listCampaigns).mockResolvedValue({ campaigns: [], broken: [] });
  vi.mocked(getSettings).mockResolvedValue({ percentStacking: "add_up" });
  vi.mocked(isPublishPending).mockResolvedValue(false);
  vi.mocked(discountStatus).mockResolvedValue("active");
  vi.mocked(discountCopies).mockResolvedValue(1);
  vi.mocked(publishCampaigns).mockResolvedValue({ ok: true });
});

afterEach(() => {
  vi.useRealTimers();
});

function call<T extends (args: never) => unknown>(
  fn: T,
  request: Request,
): ReturnType<T> {
  return fn({ request } as never) as ReturnType<T>;
}

const get = () => new Request("http://localhost/app");

function post(fields: Record<string, string>) {
  return new Request("http://localhost/app", {
    method: "POST",
    body: new URLSearchParams(fields),
  });
}

describe("loader", () => {
  it("reads the campaigns and settings of the signed-in shop only", async () => {
    await call(loader, get());
    expect(listCampaigns).toHaveBeenCalledWith(shop);
    expect(getSettings).toHaveBeenCalledWith(shop);
  });

  it("asks for the shop's info by shop, so it can be remembered", async () => {
    await call(loader, get());
    expect(getShopInfo).toHaveBeenCalledWith(shop, expect.anything());
  });

  it("writes dates and money in the admin's locale", async () => {
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [campaign()],
      broken: [],
    });
    const result = await call(
      loader,
      new Request("http://localhost/app?locale=de-DE"),
    );
    expect(result.rows[0]?.window).toContain("Dez");
  });

  it("writes money the way the admin's locale does", async () => {
    vi.mocked(getShopInfo).mockResolvedValue({
      timeZone: "UTC",
      currencyCode: "EUR",
    });
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [
        campaign({
          levels: [
            {
              threshold: 1,
              reward: { kind: "order_amount", amountMinor: 1_250 },
            },
          ],
        }),
      ],
      broken: [],
    });
    const german = await call(
      loader,
      new Request("http://localhost/app?locale=de-DE"),
    );
    expect(german.rows[0]?.levels).toContain("12,50\u00a0€");
    const american = await call(loader, get());
    expect(american.rows[0]?.levels).toContain("€12.50");
  });

  it.each(["xx", "not a locale!", ""])(
    "uses en-US when the locale is %j",
    async (locale) => {
      vi.mocked(listCampaigns).mockResolvedValue({
        campaigns: [campaign()],
        broken: [],
      });
      const result = await call(
        loader,
        new Request(
          `http://localhost/app?locale=${encodeURIComponent(locale)}`,
        ),
      );
      expect(result.rows[0]?.window).toContain("Dec");
    },
  );

  it("returns an empty page for a shop with no campaigns", async () => {
    expect(await call(loader, get())).toEqual({
      rows: [],
      broken: [],
      settings: { percentStacking: "add_up" },
      publishPending: false,
      discountProblem: null,
      appDiscountCount: null,
    });
  });

  it.each(["missing", "off", "scheduled"] as const)(
    "says when the merchant has left the discount %s",
    async (status) => {
      vi.mocked(discountStatus).mockResolvedValue(status);
      expect((await call(loader, get())).discountProblem).toBe(status);
      expect(discountStatus).toHaveBeenCalledWith(shop, expect.anything());
    },
  );

  it.each([["active"], [null]] as const)(
    "has no discount problem when the status is %s",
    async (status) => {
      vi.mocked(discountStatus).mockResolvedValue(status);
      expect((await call(loader, get())).discountProblem).toBeNull();
    },
  );

  it.each([2, 3])(
    "says how many discounts of this app there are when there are %i",
    async (count) => {
      vi.mocked(discountCopies).mockResolvedValue(count);
      expect((await call(loader, get())).appDiscountCount).toBe(count);
      expect(discountCopies).toHaveBeenCalledWith(shop, expect.anything());
    },
  );

  it.each([0, 1])("has no copies warning when there are %i", async (count) => {
    vi.mocked(discountCopies).mockResolvedValue(count);
    expect((await call(loader, get())).appDiscountCount).toBeNull();
  });

  it("says when a change has not reached checkout yet", async () => {
    vi.mocked(isPublishPending).mockResolvedValue(true);
    expect((await call(loader, get())).publishPending).toBe(true);
    expect(isPublishPending).toHaveBeenCalledWith(shop);
  });

  it("returns the rows the table shows", async () => {
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [campaign()],
      broken: [],
    });
    const result = await call(loader, get());
    expect(result.rows).toEqual([
      {
        id: "c1",
        name: "Winter",
        measure: "Amount spent",
        window: "Dec 10, 2026 – Dec 31, 2026",
        status: "running",
        levels: "1 level · top reward: Free shipping",
      },
    ]);
  });

  it("decides the status by the shop's day, not the server's", async () => {
    // 23:30 UTC on 31 Dec is already 1 Jan in Auckland, so the campaign has ended
    vi.setSystemTime(new Date("2026-12-31T23:30:00Z"));
    vi.mocked(getShopInfo).mockResolvedValue({
      timeZone: "Pacific/Auckland",
      currencyCode: "NZD",
    });
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [campaign()],
      broken: [],
    });
    expect((await call(loader, get())).rows[0]?.status).toBe("ended");
  });

  it("shows money in the shop's currency", async () => {
    vi.mocked(getShopInfo).mockResolvedValue({
      timeZone: "UTC",
      currencyCode: "JPY",
    });
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [
        campaign({
          levels: [
            {
              threshold: 1,
              reward: { kind: "order_amount", amountMinor: 500 },
            },
          ],
        }),
      ],
      broken: [],
    });
    expect((await call(loader, get())).rows[0]?.levels).toContain("¥500");
  });

  it("returns a broken campaign by name only, and logs why", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [],
      broken: [
        { id: "b1", name: "Old", problem: "Campaign b1 has a bad reward" },
      ],
    });
    const result = await call(loader, get());
    expect(result.broken).toEqual([{ id: "b1", name: "Old" }]);
    expect(error).toHaveBeenCalledWith(expect.stringContaining("b1"));
    expect(error).toHaveBeenCalledWith(expect.stringContaining(shop));
    error.mockRestore();
  });

  it("logs a broken campaign once, however often the page loads", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    vi.mocked(listCampaigns).mockResolvedValue({
      campaigns: [],
      broken: [{ id: "b1", name: "Old", problem: "Campaign b1 is bad" }],
    });
    await call(loader, get());
    await call(loader, get());
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("returns the saved percent stacking mode", async () => {
    vi.mocked(getSettings).mockResolvedValue({ percentStacking: "multiply" });
    expect((await call(loader, get())).settings).toEqual({
      percentStacking: "multiply",
    });
  });
});

describe("action: archive", () => {
  it("archives the campaign for the signed-in shop", async () => {
    vi.mocked(archiveCampaign).mockResolvedValue(true);
    const result = await call(action, post({ intent: "archive", id: "c1" }));
    expect(archiveCampaign).toHaveBeenCalledWith(shop, "c1");
    expect(result).toEqual({ intent: "archive", ok: true });
  });

  it("then tells checkout, for the same shop", async () => {
    vi.mocked(archiveCampaign).mockResolvedValue(true);
    await call(action, post({ intent: "archive", id: "c1" }));
    expect(publishCampaigns).toHaveBeenCalledWith(shop, expect.anything());
    expect(
      vi.mocked(publishCampaigns).mock.invocationCallOrder[0],
    ).toBeGreaterThan(vi.mocked(archiveCampaign).mock.invocationCallOrder[0]!);
  });

  it("still archives when checkout cannot be told", async () => {
    vi.mocked(archiveCampaign).mockResolvedValue(true);
    vi.mocked(publishCampaigns).mockResolvedValue({ ok: false });
    const result = await call(action, post({ intent: "archive", id: "c1" }));
    expect(result).toEqual({ intent: "archive", ok: true });
  });

  it("says so when the campaign is not there, with a 404", async () => {
    vi.mocked(archiveCampaign).mockResolvedValue(false);
    const result = (await call(
      action,
      post({ intent: "archive", id: "nope" }),
    )) as { data: unknown; init: { status: number } };
    expect(result.init.status).toBe(404);
    expect(result.data).toMatchObject({
      intent: "archive",
      ok: false,
      errors: { form: expect.any(String) },
    });
    expect(publishCampaigns).not.toHaveBeenCalled();
  });

  it.each<Record<string, string>>([{}, { id: "" }])(
    "refuses a missing id %j with a 400",
    async (extra) => {
      const result = (await call(
        action,
        post({ intent: "archive", ...extra }),
      )) as { init: { status: number } };
      expect(result.init.status).toBe(400);
      expect(archiveCampaign).not.toHaveBeenCalled();
    },
  );
});

describe("action: settings", () => {
  it("saves the mode for the signed-in shop", async () => {
    vi.mocked(saveSettings).mockResolvedValue({
      ok: true,
      settings: { percentStacking: "multiply" },
    });
    const result = await call(
      action,
      post({ intent: "settings", percentStacking: "multiply" }),
    );
    expect(saveSettings).toHaveBeenCalledWith(shop, {
      percentStacking: "multiply",
    });
    expect(result).toEqual({ intent: "settings", ok: true });
    expect(publishCampaigns).toHaveBeenCalledWith(shop, expect.anything());
  });

  it("returns the errors with a 400 when the mode is refused", async () => {
    vi.mocked(saveSettings).mockResolvedValue({
      ok: false,
      errors: { percentStacking: "Choose add up or multiply" },
    });
    const result = (await call(
      action,
      post({ intent: "settings", percentStacking: "max" }),
    )) as { data: unknown; init: { status: number } };
    expect(result.init.status).toBe(400);
    expect(result.data).toEqual({
      intent: "settings",
      ok: false,
      errors: { percentStacking: "Choose add up or multiply" },
    });
    expect(publishCampaigns).not.toHaveBeenCalled();
  });

  it("passes an empty mode on when the field is missing", async () => {
    vi.mocked(saveSettings).mockResolvedValue({ ok: false, errors: {} });
    await call(action, post({ intent: "settings" }));
    expect(saveSettings).toHaveBeenCalledWith(shop, { percentStacking: "" });
  });
});

describe("action: publish", () => {
  it("tells checkout again, for the signed-in shop, and switches the discount on", async () => {
    const result = await call(
      action,
      post({ intent: "publish", repair: "yes" }),
    );
    expect(publishCampaigns).toHaveBeenCalledWith(shop, expect.anything(), {
      repair: true,
    });
    expect(result).toEqual({ intent: "publish", ok: true });
  });

  it("leaves a discount that is switched off alone when repair is not asked for", async () => {
    await call(action, post({ intent: "publish" }));
    expect(publishCampaigns).toHaveBeenCalledWith(shop, expect.anything(), {
      repair: false,
    });
  });

  it("answers 502 when checkout still cannot be told", async () => {
    vi.mocked(publishCampaigns).mockResolvedValue({ ok: false });
    const result = (await call(action, post({ intent: "publish" }))) as {
      data: unknown;
      init: { status: number };
    };
    expect(result.init.status).toBe(502);
    expect(result.data).toMatchObject({
      intent: "publish",
      ok: false,
      errors: { form: expect.any(String) },
    });
  });
});

describe("shouldRevalidate", () => {
  // React Router skips reloading after a 4xx answer, which would leave a campaign
  // that was archived in another tab on screen after the "not found" message
  it.each([200, 400, 404])(
    "reloads the list after a %i answer",
    (actionStatus) => {
      expect(
        shouldRevalidate({
          actionStatus,
          defaultShouldRevalidate: false,
        } as never),
      ).toBe(true);
    },
  );
});

describe("action: anything else", () => {
  it("does not echo text it was sent back in the answer", async () => {
    const result = (await call(
      action,
      post({ intent: "<script>alert(1)</script>" }),
    )) as { data: { intent: string } };
    expect(result.data.intent).toBe("unknown");
  });

  it.each<Record<string, string>>([{ intent: "delete" }, {}])(
    "refuses %j with a 400",
    async (fields) => {
      const result = (await call(action, post(fields))) as {
        init: { status: number };
      };
      expect(result.init.status).toBe(400);
      expect(archiveCampaign).not.toHaveBeenCalled();
      expect(saveSettings).not.toHaveBeenCalled();
    },
  );
});
