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

const DISCOUNT_STATUS = `#graphql
  query LoyaltyDiscountStatus($id: ID!) {
    discountNode(id: $id) {
      discount {
        __typename
        ... on DiscountAutomaticApp {
          status
        }
      }
    }
  }`;

const ACTIVATE_DISCOUNT = `#graphql
  mutation ActivateLoyaltyDiscount($id: ID!) {
    discountAutomaticActivate(id: $id) {
      userErrors {
        field
        message
      }
    }
  }`;

// The shop's app discounts, oldest first. Only the app's own key marks one as ours:
// the merchant may rename the discount, and another app may use the same title.
const FIND_DISCOUNTS = `#graphql
  query FindLoyaltyDiscounts($after: String) {
    discountNodes(first: 50, after: $after, query: "type:app", sortKey: ID) {
      nodes {
        id
        discount {
          __typename
          ... on DiscountAutomaticApp {
            appDiscountType {
              appKey
            }
          }
        }
      }
      pageInfo {
        hasNextPage
        endCursor
      }
    }
  }`;

// A shop with more app discounts than this is far from normal. Past it we fail
// rather than create: not having found ours is not the same as it not being there.
const MAX_LOOKUP_PAGES = 5;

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

// What the merchant has done to the discount: nothing, deleted it, switched it off or
// let it end (Shopify calls both "expired"), or set it to start later.
export type DiscountStatus = "active" | "missing" | "off" | "scheduled";

const STATUS_NAMES: Record<string, DiscountStatus> = {
  ACTIVE: "active",
  EXPIRED: "off",
  SCHEDULED: "scheduled",
};

export async function getDiscountStatus(
  admin: GraphqlAdmin,
  id: string,
): Promise<DiscountStatus> {
  const what = "read the status of the checkout discount";
  const data = await ask<{
    discountNode: { discount: { status?: string } | null } | null;
  }>(admin, what, DISCOUNT_STATUS, { id });
  if (data.discountNode === null) return "missing";
  const name = data.discountNode.discount?.status ?? "";
  // Own keys only: a status such as "constructor" must not find an inherited function
  const status = Object.hasOwn(STATUS_NAMES, name)
    ? STATUS_NAMES[name]
    : undefined;
  if (!status) throw new Error(`Could not ${what}: no status in the answer`);
  return status;
}

// Switches the discount back on when the merchant has switched it off, let it end, or
// set it to start later. One that is active, or gone, is left as it is.
export async function switchOnDiscount(
  admin: GraphqlAdmin,
  id: string,
): Promise<void> {
  const status = await getDiscountStatus(admin, id);
  if (status !== "off" && status !== "scheduled") return;
  const what = "switch on the checkout discount";
  const data = await ask<{
    discountAutomaticActivate: { userErrors: UserError[] };
  }>(admin, what, ACTIVATE_DISCOUNT, { id });
  refuse(what, data.discountAutomaticActivate.userErrors);
}

interface FoundNode {
  id: string;
  discount: { appDiscountType?: { appKey: string } | null } | null;
}

// The automatic discounts of this app on the page where the first one turns up, oldest
// first, reading at most `maxPages` pages. `more` says that pages were left unread. Several
// can exist after a duplicate made by an older version; the merchant removes the extras.
export async function findOwnDiscounts(
  admin: GraphqlAdmin,
  maxPages = MAX_LOOKUP_PAGES,
): Promise<{ ids: string[]; more: boolean }> {
  const what = "look for the checkout discount";
  const appKey = process.env.SHOPIFY_API_KEY;
  if (!appKey) throw new Error(`Could not ${what}: SHOPIFY_API_KEY is not set`);
  // No page read would look like a shop with no discount, and so make a second one
  if (maxPages < 1) throw new Error(`Could not ${what}: no page to read`);
  const ids: string[] = [];
  let after: string | null = null;
  let more = false;
  for (let page = 1; page <= maxPages; page++) {
    const data: {
      discountNodes: {
        nodes: FoundNode[];
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    } = await ask(admin, what, FIND_DISCOUNTS, { after });
    const { nodes, pageInfo } = data.discountNodes;
    for (const node of nodes) {
      if (node.discount?.appDiscountType?.appKey === appKey) ids.push(node.id);
    }
    more = pageInfo.hasNextPage;
    // Ours is on this page, so the later pages are not worth the time
    if (!more || ids.length > 0) break;
    after = pageInfo.endCursor;
  }
  return { ids, more };
}

// The oldest one, or null when there is none. Not finding it in the pages read is an
// error, not "none": a second discount must not be made while the first may be unseen.
async function findOwnDiscount(admin: GraphqlAdmin): Promise<string | null> {
  const { ids, more } = await findOwnDiscounts(admin);
  if (ids.length === 0 && more) {
    throw new Error(
      `Could not look for the checkout discount: not found in the first ${MAX_LOOKUP_PAGES} pages of app discounts`,
    );
  }
  if (ids.length > 1) {
    console.warn(`Found ${ids.length} checkout discounts; using ${ids[0]}`);
  }
  return ids[0] ?? null;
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
// Only the config is written to a discount that is there, so a merchant's own change
// to it (its dates, say) is left alone. With no known discount, or one the merchant
// has deleted, the shop is searched for this app's discount, in case its id was lost;
// only when there is none is a new one created with the config in it. Throws when
// Shopify refuses or cannot be reached; a lost access arrives as a thrown Response
// (see access-lost.server.ts) and is for the caller to pass on.
//
// `onCreated` hears of a new discount's id the moment Shopify has made it, and must
// keep the id. If it fails, the new discount is deleted again so that none is left
// behind, and its error is the one thrown. A discount that was found is never deleted
// and not reported: the caller records the returned id, and a failure to do so only
// means it is found again.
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
  const adopted = await findOwnDiscount(admin);
  if (adopted !== null) {
    await saveConfig(admin, adopted, config);
    return adopted;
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
