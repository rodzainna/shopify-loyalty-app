import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildConfig, readConfig } from "@/shared/loyalty/config";
import { DISCOUNT_TITLE, publishToShopify } from "./checkout-discount.server";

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

type Answers = Partial<
  Record<"exists" | "create" | "save" | "delete", unknown>
>;

// A shop that answers each of the three requests by its name
function shopify(answers: Answers) {
  const graphql = vi.fn(async (query: string, _options?: Options) => {
    const key = query.includes("LoyaltyDiscountExists")
      ? "exists"
      : query.includes("CreateLoyaltyDiscount")
        ? "create"
        : query.includes("DeleteLoyaltyDiscount")
          ? "delete"
          : "save";
    return { json: async () => answers[key] };
  });
  return { graphql };
}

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
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-22T01:02:03.000Z"));
});
afterEach(() => {
  vi.useRealTimers();
});

describe("publishToShopify with no discount yet", () => {
  it("creates the discount with the config in it and answers its id", async () => {
    const admin = shopify({ create: created });

    expect(await publishToShopify(admin, null, config)).toBe(CREATED);

    expect(admin.graphql).toHaveBeenCalledTimes(1);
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
