import type { PublishedConfig } from "@/shared/loyalty/config";

// The one automatic discount that carries the campaigns to checkout. It runs the
// Function (extensions/loyalty-discount) and holds the config in a metafield the
// Function reads. Everything here talks to Shopify; the database is not touched.

export interface GraphqlAdmin {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<{ json: () => Promise<unknown> }>;
}

// The handle in extensions/loyalty-discount/shopify.extension.toml
const FUNCTION_HANDLE = "loyalty-discount";

// What the merchant sees in the Discounts list
export const DISCOUNT_TITLE = "Loyalty rewards";

// The Function reads it as metafield(namespace: "$app", key: "config")
const CONFIG_METAFIELD = { namespace: "$app", key: "config", type: "json" };

const DISCOUNT_EXISTS = `#graphql
  query LoyaltyDiscountExists($id: ID!) {
    discountNode(id: $id) {
      id
    }
  }`;

const CREATE_DISCOUNT = `#graphql
  mutation CreateLoyaltyDiscount($discount: DiscountAutomaticAppInput!) {
    discountAutomaticAppCreate(automaticAppDiscount: $discount) {
      automaticAppDiscount {
        discountId
      }
      userErrors {
        field
        message
      }
    }
  }`;

const SAVE_CONFIG = `#graphql
  mutation SaveLoyaltyConfig($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      metafields {
        id
      }
      userErrors {
        field
        message
      }
    }
  }`;

const DELETE_DISCOUNT = `#graphql
  mutation DeleteLoyaltyDiscount($id: ID!) {
    discountAutomaticDelete(id: $id) {
      deletedAutomaticDiscountId
      userErrors {
        field
        message
      }
    }
  }`;

interface UserError {
  field?: string[] | null;
  message?: string;
}

// Shopify answers a refused change with HTTP 200 and `userErrors`, so both kinds of
// failure are turned into a thrown Error here.
async function ask<T>(
  admin: GraphqlAdmin,
  what: string,
  query: string,
  variables: Record<string, unknown>,
): Promise<T> {
  const response = (await (
    await admin.graphql(query, { variables })
  ).json()) as {
    data?: T;
    errors?: { message?: string }[];
  };
  if (response.errors?.length) {
    throw new Error(
      `Could not ${what}: ${response.errors.map((e) => e.message).join("; ")}`,
    );
  }
  if (!response.data)
    throw new Error(`Could not ${what}: no data in the answer`);
  return response.data;
}

function refuse(what: string, userErrors: UserError[] | undefined): void {
  if (userErrors?.length) {
    throw new Error(
      `Could not ${what}: ${userErrors.map((e) => e.message).join("; ")}`,
    );
  }
}

async function discountExists(
  admin: GraphqlAdmin,
  id: string,
): Promise<boolean> {
  const data = await ask<{ discountNode: { id: string } | null }>(
    admin,
    "look up the checkout discount",
    DISCOUNT_EXISTS,
    { id },
  );
  return data.discountNode !== null;
}

async function createDiscount(
  admin: GraphqlAdmin,
  config: PublishedConfig,
): Promise<string> {
  const what = "create the checkout discount";
  const data = await ask<{
    discountAutomaticAppCreate: {
      automaticAppDiscount: { discountId: string } | null;
      userErrors: UserError[];
    };
  }>(admin, what, CREATE_DISCOUNT, {
    discount: {
      title: DISCOUNT_TITLE,
      functionHandle: FUNCTION_HANDLE,
      discountClasses: ["ORDER", "PRODUCT", "SHIPPING"],
      // Open ended: the Function decides from each campaign's own dates
      startsAt: new Date().toISOString(),
      combinesWith: {
        orderDiscounts: true,
        productDiscounts: true,
        shippingDiscounts: true,
      },
      metafields: [{ ...CONFIG_METAFIELD, value: JSON.stringify(config) }],
    },
  });
  const { automaticAppDiscount, userErrors } = data.discountAutomaticAppCreate;
  refuse(what, userErrors);
  if (!automaticAppDiscount?.discountId) {
    throw new Error(`Could not ${what}: no discount id in the answer`);
  }
  return automaticAppDiscount.discountId;
}

async function deleteDiscount(admin: GraphqlAdmin, id: string): Promise<void> {
  const what = "delete the checkout discount";
  const data = await ask<{
    discountAutomaticDelete: { userErrors: UserError[] };
  }>(admin, what, DELETE_DISCOUNT, { id });
  refuse(what, data.discountAutomaticDelete.userErrors);
}

async function saveConfig(
  admin: GraphqlAdmin,
  discountId: string,
  config: PublishedConfig,
): Promise<void> {
  const what = "save the campaigns on the checkout discount";
  const data = await ask<{ metafieldsSet: { userErrors: UserError[] } }>(
    admin,
    what,
    SAVE_CONFIG,
    {
      metafields: [
        {
          ownerId: discountId,
          ...CONFIG_METAFIELD,
          value: JSON.stringify(config),
        },
      ],
    },
  );
  refuse(what, data.metafieldsSet.userErrors);
}

// Makes the checkout discount carry `config`, and answers the id of the discount.
// With no known discount, or one the merchant has deleted, a new one is created with
// the config in it. Otherwise only the config is written, so a merchant's own change
// to the discount (its dates, say) is left alone. Throws when Shopify refuses or
// cannot be reached; a lost access arrives as a thrown Response (see
// access-lost.server.ts) and is for the caller to pass on.
//
// `onCreated` hears of a new discount's id the moment Shopify has made it, and must
// keep the id: a retry that did not know the discount would make a second one, and
// the shop's customers would get every reward twice. If it fails, the new discount is
// deleted again so that none is left behind, and its error is the one thrown.
export async function publishToShopify(
  admin: GraphqlAdmin,
  knownId: string | null,
  config: PublishedConfig,
  onCreated: (id: string) => Promise<void> = async () => {},
): Promise<string> {
  if (knownId !== null && (await discountExists(admin, knownId))) {
    await saveConfig(admin, knownId, config);
    return knownId;
  }
  const id = await createDiscount(admin, config);
  try {
    await onCreated(id);
  } catch (error) {
    // Best effort: with Shopify out of reach too, there is nothing more to do here
    await deleteDiscount(admin, id).catch((cleanup) => {
      console.error(
        `Could not delete the unrecorded discount ${id}: ${cleanup instanceof Error ? cleanup.message : String(cleanup)}`,
      );
    });
    throw error;
  }
  return id;
}
