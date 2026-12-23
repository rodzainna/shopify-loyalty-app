import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConfig, readConfig } from "@/shared/loyalty/config";
import {
  DISCOUNT_TITLE,
  findOwnDiscounts,
  getDiscountStatus,
  publishToShopify,
  switchOnDiscount,
} from "./checkout-discount.server";

const KNOWN = "gid://shopify/DiscountAutomaticNode/1";
const CREATED = "gid://shopify/DiscountAutomaticNode/2";

const config = buildConfig({
  percentStacking: "add_up",
  currencyCode: "USD",
  campaigns: [
    {
      id: "campaign-1",
      measure: "spend",
      startDate: "2026-12-01",
      endDate: "2026-12-31",
      stackRewards: true,
      levels: [
        { threshold: 5000, reward: { kind: "order_percent", percent: 1000 } },
      ],
    },
  ],
});

type Options = { variables?: Record<string, unknown> };

const APP_KEY = "our-app-key";

type Answers = Partial<
  Record<
    "exists" | "find" | "status" | "activate" | "create" | "save" | "delete",
    unknown
  >
> & { pages?: unknown[] };

// A shop that answers each request by its name. With no `find` given it has no app
// discounts at all; `pages` answers the lookup page by page.
function shopify(answers: Answers) {
  let page = 0;
  const graphql = vi.fn(async (query: string, _options?: Options) => {
    if (query.includes("FindLoyaltyDiscounts") && answers.pages) {
      return { json: async () => answers.pages![page++] };
    }
    const key = query.includes("LoyaltyDiscountExists")
      ? "exists"
      : query.includes("LoyaltyDiscountStatus")
        ? "status"
        : query.includes("ActivateLoyaltyDiscount")
          ? "activate"
          : query.includes("FindLoyaltyDiscounts")
            ? "find"
            : query.includes("CreateLoyaltyDiscount")
              ? "create"
              : query.includes("DeleteLoyaltyDiscount")
                ? "delete"
                : "save";
    return {
      json: async () =>
        key === "find" ? (answers.find ?? none) : answers[key],
    };
  });
  return { graphql };
}

// One page of the shop's app discounts: [id, app key] pairs
function listing(
  items: [string, string][],
  next: string | null = null,
): unknown {
  return {
    data: {
      discountNodes: {
        nodes: items.map(([id, appKey]) => ({
          id,
          discount: {
            __typename: "DiscountAutomaticApp",
            appDiscountType: { appKey },
          },
        })),
        pageInfo: { hasNextPage: next !== null, endCursor: next },
      },
    },
  };
}
const none = listing([]);

const found = { data: { discountNode: { id: KNOWN } } };
const gone = { data: { discountNode: null } };
const created = {
  data: {
    discountAutomaticAppCreate: {
      automaticAppDiscount: { discountId: CREATED },
      userErrors: [],
    },
  },
};
const saved = { data: { metafieldsSet: { userErrors: [] } } };

function sent(admin: ReturnType<typeof shopify>, name: string) {
  return admin.graphql.mock.calls.filter(([query]) => query.includes(name));
}

beforeEach(() => {
  vi.stubEnv("SHOPIFY_API_KEY", APP_KEY);
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T01:02:03.000Z"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe("publishToShopify with no discount yet", () => {
  it("creates the discount with the config in it and answers its id", async () => {
    const admin = shopify({ create: created });

    expect(await publishToShopify(admin, null, config)).toBe(CREATED);

    // It looked for a discount of its own first, then made one
    expect(admin.graphql).toHaveBeenCalledTimes(2);
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(1);
    const [, options] = sent(admin, "CreateLoyaltyDiscount")[0]!;
    const discount = options!.variables!.discount as Record<string, unknown>;
    expect(discount).toMatchObject({
      title: DISCOUNT_TITLE,
      functionHandle: "loyalty-discount",
      discountClasses: ["ORDER", "PRODUCT", "SHIPPING"],
      startsAt: "2026-12-22T01:02:03.000Z",
      combinesWith: {
        orderDiscounts: true,
        productDiscounts: true,
        shippingDiscounts: true,
      },
    });
    // No end date: the campaigns carry their own
    expect(discount).not.toHaveProperty("endsAt");
  });

  it("writes the config where the Function reads it, in a form it accepts", async () => {
    const admin = shopify({ create: created });
    await publishToShopify(admin, null, config);

    const [, options] = sent(admin, "CreateLoyaltyDiscount")[0]!;
    const { metafields } = options!.variables!.discount as {
      metafields: {
        namespace: string;
        key: string;
        type: string;
        value: string;
      }[];
    };
    expect(metafields).toHaveLength(1);
    const [metafield] = metafields;
    expect(metafield).toMatchObject({
      namespace: "$app",
      key: "config",
      type: "json",
    });
    expect(readConfig(JSON.parse(metafield!.value))).toEqual(
      readConfig(config),
    );
  });
});

const OURS = "gid://shopify/DiscountAutomaticNode/10";
const OURS_TOO = "gid://shopify/DiscountAutomaticNode/11";
const THEIRS = "gid://shopify/DiscountAutomaticNode/12";

describe("publishToShopify looking for its own discount", () => {
  it("uses the discount of this app instead of creating a second one", async () => {
    const admin = shopify({
      find: listing([
        [THEIRS, "other-app"],
        [OURS, APP_KEY],
      ]),
      save: saved,
    });

    expect(await publishToShopify(admin, null, config)).toBe(OURS);

    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
    expect(sent(admin, "LoyaltyDiscountExists")).toHaveLength(0);
    const [, options] = sent(admin, "SaveLoyaltyConfig")[0]!;
    expect(options!.variables!.metafields).toEqual([
      expect.objectContaining({ ownerId: OURS, value: JSON.stringify(config) }),
    ]);
  });

  it("also looks when the known discount has been deleted", async () => {
    const admin = shopify({
      exists: gone,
      find: listing([[OURS, APP_KEY]]),
      save: saved,
    });
    expect(await publishToShopify(admin, KNOWN, config)).toBe(OURS);
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
  });

  it("does not look when the known discount is there", async () => {
    const admin = shopify({ exists: found, save: saved });
    await publishToShopify(admin, KNOWN, config);
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(0);
  });

  it("asks for app discounts only, from the start", async () => {
    const admin = shopify({ create: created });
    await publishToShopify(admin, null, config);
    const [query, options] = sent(admin, "FindLoyaltyDiscounts")[0]!;
    expect(query).toContain('query: "type:app"');
    expect(options!.variables).toEqual({ after: null });
  });

  it("does not tell the caller about it, and never deletes it", async () => {
    const onCreated = vi.fn(async () => {});
    const admin = shopify({ find: listing([[OURS, APP_KEY]]), save: saved });
    await publishToShopify(admin, null, config, onCreated);
    expect(onCreated).not.toHaveBeenCalled();
    expect(sent(admin, "DeleteLoyaltyDiscount")).toHaveLength(0);
  });

  it("does not touch a discount of another app, even with our title", async () => {
    const admin = shopify({
      find: listing([[THEIRS, "other-app"]]),
      create: created,
    });
    expect(await publishToShopify(admin, null, config)).toBe(CREATED);
    expect(sent(admin, "SaveLoyaltyConfig")).toHaveLength(0);
  });

  it("does not take a discount that is not an app discount", async () => {
    const plain = {
      data: {
        discountNodes: {
          nodes: [{ id: THEIRS, discount: { __typename: "DiscountCodeApp" } }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    };
    const admin = shopify({ find: plain, create: created });
    expect(await publishToShopify(admin, null, config)).toBe(CREATED);
  });

  it("finds it on a later page", async () => {
    const admin = shopify({
      pages: [
        listing([[THEIRS, "other-app"]], "cursor-1"),
        listing([[OURS, APP_KEY]]),
      ],
      save: saved,
    });
    expect(await publishToShopify(admin, null, config)).toBe(OURS);
    const calls = sent(admin, "FindLoyaltyDiscounts");
    expect(calls.map(([, o]) => o!.variables)).toEqual([
      { after: null },
      { after: "cursor-1" },
    ]);
  });

  it("stops reading pages once one has it", async () => {
    const admin = shopify({
      pages: [
        listing([[OURS, APP_KEY]], "cursor-1"),
        listing([[OURS_TOO, APP_KEY]]),
      ],
      save: saved,
    });
    expect(await publishToShopify(admin, null, config)).toBe(OURS);
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(1);
  });

  it("uses the first when there are several, and says so", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const admin = shopify({
      find: listing([
        [OURS, APP_KEY],
        [OURS_TOO, APP_KEY],
      ]),
      save: saved,
    });
    expect(await publishToShopify(admin, null, config)).toBe(OURS);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining(OURS));
    expect(sent(admin, "DeleteLoyaltyDiscount")).toHaveLength(0);
    warn.mockRestore();
  });

  it("fails after five pages without finding it, rather than create one", async () => {
    const page = (n: number) => listing([[THEIRS, "other-app"]], `cursor-${n}`);
    const admin = shopify({ pages: [1, 2, 3, 4, 5, 6].map(page) });
    await expect(publishToShopify(admin, null, config)).rejects.toThrow(
      "first 5 pages",
    );
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(5);
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
  });

  it("still uses it when it is on the fifth page", async () => {
    const page = (n: number) => listing([[THEIRS, "other-app"]], `cursor-${n}`);
    const admin = shopify({
      pages: [...[1, 2, 3, 4].map(page), listing([[OURS, APP_KEY]], "more")],
      save: saved,
    });
    expect(await publishToShopify(admin, null, config)).toBe(OURS);
  });

  it("ignores a node with no discount in it", async () => {
    const empty = {
      data: {
        discountNodes: {
          nodes: [{ id: THEIRS, discount: null }],
          pageInfo: { hasNextPage: false, endCursor: null },
        },
      },
    };
    const admin = shopify({ find: empty, create: created });
    expect(await publishToShopify(admin, null, config)).toBe(CREATED);
  });

  it("does not create one when the lookup fails", async () => {
    const admin = shopify({ find: { errors: [{ message: "Throttled" }] } });
    await expect(publishToShopify(admin, null, config)).rejects.toThrow(
      "Throttled",
    );
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
  });

  it("does not create one when this app's key is unknown", async () => {
    vi.stubEnv("SHOPIFY_API_KEY", "");
    const admin = shopify({ create: created });
    await expect(publishToShopify(admin, null, config)).rejects.toThrow(
      "SHOPIFY_API_KEY",
    );
    expect(admin.graphql).not.toHaveBeenCalled();
  });
});

describe("publishToShopify telling the caller about a new discount", () => {
  it("does so with the new id, before it answers", async () => {
    const onCreated = vi.fn(async () => {});
    const admin = shopify({ create: created });

    await publishToShopify(admin, null, config, onCreated);

    expect(onCreated).toHaveBeenCalledExactlyOnceWith(CREATED);
  });

  it("does so again for a discount that had to be created again", async () => {
    const onCreated = vi.fn(async () => {});
    await publishToShopify(
      shopify({ exists: gone, create: created }),
      KNOWN,
      config,
      onCreated,
    );
    expect(onCreated).toHaveBeenCalledExactlyOnceWith(CREATED);
  });

  it("does not when the discount was already there", async () => {
    const onCreated = vi.fn(async () => {});
    await publishToShopify(
      shopify({ exists: found, save: saved }),
      KNOWN,
      config,
      onCreated,
    );
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("does not when Shopify refused to create one", async () => {
    const onCreated = vi.fn(async () => {});
    await expect(
      publishToShopify(
        shopify({ create: { errors: [{ message: "No" }] } }),
        null,
        config,
        onCreated,
      ),
    ).rejects.toThrow();
    expect(onCreated).not.toHaveBeenCalled();
  });

  it("deletes the new discount when the caller cannot keep the id", async () => {
    const onCreated = vi.fn().mockRejectedValue(new Error("Database is down"));
    const admin = shopify({
      create: created,
      delete: {
        data: {
          discountAutomaticDelete: {
            deletedAutomaticDiscountId: CREATED,
            userErrors: [],
          },
        },
      },
    });

    await expect(
      publishToShopify(admin, null, config, onCreated),
    ).rejects.toThrow("Database is down");

    expect(sent(admin, "DeleteLoyaltyDiscount")).toHaveLength(1);
    expect(sent(admin, "DeleteLoyaltyDiscount")[0]![1]!.variables).toEqual({
      id: CREATED,
    });
  });

  it("still throws the first error when the clean-up fails as well", async () => {
    const onCreated = vi.fn().mockRejectedValue(new Error("Database is down"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const admin = shopify({
      create: created,
      delete: { errors: [{ message: "Shopify is down too" }] },
    });

    await expect(
      publishToShopify(admin, null, config, onCreated),
    ).rejects.toThrow("Database is down");

    expect(error).toHaveBeenCalledWith(expect.stringContaining(CREATED));
    error.mockRestore();
  });

  it("does not delete anything when the id was kept", async () => {
    const admin = shopify({ create: created });
    await publishToShopify(admin, null, config, async () => {});
    expect(sent(admin, "DeleteLoyaltyDiscount")).toHaveLength(0);
  });
});

describe("publishToShopify with a known discount", () => {
  it("only writes the config when the discount is still there", async () => {
    const admin = shopify({ exists: found, save: saved });

    expect(await publishToShopify(admin, KNOWN, config)).toBe(KNOWN);

    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
    expect(sent(admin, "LoyaltyDiscountExists")[0]![1]!.variables).toEqual({
      id: KNOWN,
    });
    const [, options] = sent(admin, "SaveLoyaltyConfig")[0]!;
    expect(options!.variables!.metafields).toEqual([
      {
        ownerId: KNOWN,
        namespace: "$app",
        key: "config",
        type: "json",
        value: JSON.stringify(config),
      },
    ]);
  });

  it("creates a new discount when the merchant has deleted it", async () => {
    const admin = shopify({ exists: gone, create: created });

    expect(await publishToShopify(admin, KNOWN, config)).toBe(CREATED);

    expect(sent(admin, "SaveLoyaltyConfig")).toHaveLength(0);
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(1);
  });
});

describe("publishToShopify when Shopify says no", () => {
  it.each([
    ["look up", { exists: { errors: [{ message: "Throttled" }] } }, KNOWN],
    ["create", { create: { errors: [{ message: "Throttled" }] } }, null],
    [
      "save",
      { exists: found, save: { errors: [{ message: "Throttled" }] } },
      KNOWN,
    ],
  ] as const)("throws on a failed request to %s", async (_, answers, id) => {
    await expect(
      publishToShopify(shopify(answers), id, config),
    ).rejects.toThrow("Throttled");
  });

  it("throws the reasons Shopify gives for refusing to create", async () => {
    const admin = shopify({
      create: {
        data: {
          discountAutomaticAppCreate: {
            automaticAppDiscount: null,
            userErrors: [
              { field: ["x"], message: "Function not found" },
              { field: null, message: "Title taken" },
            ],
          },
        },
      },
    });
    await expect(publishToShopify(admin, null, config)).rejects.toThrow(
      "Function not found; Title taken",
    );
  });

  it("throws the reasons Shopify gives for refusing to save", async () => {
    const admin = shopify({
      exists: found,
      save: {
        data: {
          metafieldsSet: { userErrors: [{ message: "Value is too big" }] },
        },
      },
    });
    await expect(publishToShopify(admin, KNOWN, config)).rejects.toThrow(
      "Value is too big",
    );
  });

  it("throws when a created discount has no id", async () => {
    const admin = shopify({
      create: {
        data: {
          discountAutomaticAppCreate: {
            automaticAppDiscount: null,
            userErrors: [],
          },
        },
      },
    });
    await expect(publishToShopify(admin, null, config)).rejects.toThrow(
      "no discount id",
    );
  });

  it("throws on an answer with no data", async () => {
    await expect(
      publishToShopify(shopify({ create: {} }), null, config),
    ).rejects.toThrow("no data");
  });

  it("does not create a second discount when the lookup fails", async () => {
    const admin = shopify({ exists: { errors: [{ message: "Down" }] } });
    await expect(publishToShopify(admin, KNOWN, config)).rejects.toThrow();
    expect(sent(admin, "CreateLoyaltyDiscount")).toHaveLength(0);
  });

  it("passes on a lost access exactly as it came", async () => {
    const refusal = new Response(null, { status: 401 });
    const admin = { graphql: vi.fn().mockRejectedValue(refusal) };
    await expect(publishToShopify(admin, KNOWN, config)).rejects.toBe(refusal);
  });
});

function statusOf(status: string) {
  return { data: { discountNode: { discount: { status } } } };
}
const activated = {
  data: { discountAutomaticActivate: { userErrors: [] } },
};

describe("getDiscountStatus", () => {
  it.each([
    ["ACTIVE", "active"],
    ["EXPIRED", "off"],
    ["SCHEDULED", "scheduled"],
  ] as const)("calls a %s discount %s", async (status, expected) => {
    const admin = shopify({ status: statusOf(status) });
    expect(await getDiscountStatus(admin, KNOWN)).toBe(expected);
    expect(sent(admin, "LoyaltyDiscountStatus")[0]![1]!.variables).toEqual({
      id: KNOWN,
    });
  });

  it("calls a discount that is not there missing", async () => {
    const admin = shopify({ status: { data: { discountNode: null } } });
    expect(await getDiscountStatus(admin, KNOWN)).toBe("missing");
  });

  it.each([
    ["a status it does not know", statusOf("SOMETHING_NEW")],
    ["a status named like an inherited property", statusOf("constructor")],
    ["no status", { data: { discountNode: { discount: {} } } }],
    ["no discount", { data: { discountNode: { discount: null } } }],
  ])("throws on %s", async (_, answer) => {
    await expect(
      getDiscountStatus(shopify({ status: answer }), KNOWN),
    ).rejects.toThrow("no status");
  });

  it("throws what Shopify says when it refuses", async () => {
    const admin = shopify({ status: { errors: [{ message: "Throttled" }] } });
    await expect(getDiscountStatus(admin, KNOWN)).rejects.toThrow("Throttled");
  });
});

describe("switchOnDiscount", () => {
  it.each(["EXPIRED", "SCHEDULED"])(
    "switches on a discount that is %s",
    async (status) => {
      const admin = shopify({ status: statusOf(status), activate: activated });
      await switchOnDiscount(admin, KNOWN);
      expect(sent(admin, "ActivateLoyaltyDiscount")).toHaveLength(1);
      expect(sent(admin, "ActivateLoyaltyDiscount")[0]![1]!.variables).toEqual({
        id: KNOWN,
      });
    },
  );

  it("leaves an active discount alone", async () => {
    const admin = shopify({ status: statusOf("ACTIVE") });
    await switchOnDiscount(admin, KNOWN);
    expect(sent(admin, "ActivateLoyaltyDiscount")).toHaveLength(0);
  });

  it("leaves a deleted discount to the publish that follows", async () => {
    const admin = shopify({ status: { data: { discountNode: null } } });
    await switchOnDiscount(admin, KNOWN);
    expect(admin.graphql).toHaveBeenCalledTimes(1);
  });

  it("throws the reasons Shopify gives for refusing", async () => {
    const admin = shopify({
      status: statusOf("EXPIRED"),
      activate: {
        data: {
          discountAutomaticActivate: {
            userErrors: [{ message: "Cannot activate" }],
          },
        },
      },
    });
    await expect(switchOnDiscount(admin, KNOWN)).rejects.toThrow(
      "Cannot activate",
    );
  });

  it("does not switch anything on when the status cannot be read", async () => {
    const admin = shopify({ status: { errors: [{ message: "Down" }] } });
    await expect(switchOnDiscount(admin, KNOWN)).rejects.toThrow("Down");
    expect(sent(admin, "ActivateLoyaltyDiscount")).toHaveLength(0);
  });
});

describe("findOwnDiscounts", () => {
  it("lists every discount of this app, in the order Shopify gives them", async () => {
    const admin = shopify({
      find: listing([
        [THEIRS, "other-app"],
        [OURS, APP_KEY],
        [OURS_TOO, APP_KEY],
      ]),
    });
    expect(await findOwnDiscounts(admin)).toEqual({
      ids: [OURS, OURS_TOO],
      more: false,
    });
  });

  it("answers an empty list when the shop has none", async () => {
    const admin = shopify({ find: listing([[THEIRS, "other-app"]]) });
    expect(await findOwnDiscounts(admin)).toEqual({ ids: [], more: false });
  });

  it("stops after the page where it found one", async () => {
    const admin = shopify({
      pages: [
        listing([[OURS, APP_KEY]], "more"),
        listing([[OURS_TOO, APP_KEY]]),
      ],
    });
    expect(await findOwnDiscounts(admin)).toEqual({ ids: [OURS], more: true });
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(1);
  });

  it("goes on to the next page while none is found", async () => {
    const admin = shopify({
      pages: [
        listing([[THEIRS, "other-app"]], "more"),
        listing([[OURS, APP_KEY]]),
      ],
    });
    expect(await findOwnDiscounts(admin)).toEqual({ ids: [OURS], more: false });
  });

  it("reads no more pages than it is allowed, and says some were left", async () => {
    const page = (n: number) => listing([[THEIRS, "other-app"]], `cursor-${n}`);
    const admin = shopify({ pages: [1, 2, 3].map(page) });
    expect(await findOwnDiscounts(admin, 1)).toEqual({ ids: [], more: true });
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(1);
  });

  it("refuses to read no pages, which would look like a shop with none", async () => {
    const admin = shopify({ find: listing([[OURS, APP_KEY]]) });
    await expect(findOwnDiscounts(admin, 0)).rejects.toThrow("no page to read");
    expect(sent(admin, "FindLoyaltyDiscounts")).toHaveLength(0);
  });

  it("throws what Shopify says when it refuses", async () => {
    const admin = shopify({ find: { errors: [{ message: "Throttled" }] } });
    await expect(findOwnDiscounts(admin)).rejects.toThrow("Throttled");
  });

  it("throws when this app's key is unknown", async () => {
    vi.stubEnv("SHOPIFY_API_KEY", "");
    await expect(findOwnDiscounts(shopify({}))).rejects.toThrow(
      "SHOPIFY_API_KEY",
    );
  });
});
