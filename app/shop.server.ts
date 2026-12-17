import { isValidTimeZone } from "../shared/loyalty/dates";

// What the app needs to know about the store: campaign days follow its time zone,
// and money is shown in its currency.
export interface ShopInfo {
  timeZone: string;
  currencyCode: string;
}

interface GraphqlAdmin {
  graphql: (query: string) => Promise<{ json: () => Promise<unknown> }>;
}

const SHOP_INFO_QUERY = `#graphql
  query ShopInfo {
    shop {
      ianaTimezone
      currencyCode
    }
  }`;

// Throws rather than guessing: a wrong time zone would put a campaign on the wrong day.
async function fetchShopInfo(admin: GraphqlAdmin): Promise<ShopInfo> {
  const response = (await (await admin.graphql(SHOP_INFO_QUERY)).json()) as {
    data?: { shop?: { ianaTimezone?: unknown; currencyCode?: unknown } };
    errors?: { message?: string }[];
  };
  if (response.errors?.length) {
    throw new Error(
      `Could not read the shop: ${response.errors.map((e) => e.message).join("; ")}`,
    );
  }
  const shop = response.data?.shop;
  if (!shop) throw new Error("Could not read the shop: no shop in the answer");

  const { ianaTimezone: timeZone, currencyCode } = shop;
  if (typeof timeZone !== "string" || !isValidTimeZone(timeZone)) {
    throw new Error(`The shop's time zone is not usable: ${String(timeZone)}`);
  }
  if (typeof currencyCode !== "string" || currencyCode === "") {
    throw new Error(
      `The shop's currency is not usable: ${String(currencyCode)}`,
    );
  }
  return { timeZone, currencyCode };
}

// A store's time zone and currency almost never change, and the page reads them on
// every load, so each shop's answer is kept for a while.
const REMEMBER_MS = 10 * 60_000;
const MAX_SHOPS = 1_000;
const remembered = new Map<string, { info: ShopInfo; until: number }>();

export function clearShopInfoCache(): void {
  remembered.clear();
}

// If Shopify cannot be reached, the last answer is better than an error page. With
// no earlier answer there is nothing safe to use, so it throws.
export async function getShopInfo(
  shop: string,
  admin: GraphqlAdmin,
): Promise<ShopInfo> {
  const earlier = remembered.get(shop);
  if (earlier && earlier.until > Date.now()) return earlier.info;

  try {
    const info = await fetchShopInfo(admin);
    remembered.delete(shop);
    remembered.set(shop, { info, until: Date.now() + REMEMBER_MS });
    if (remembered.size > MAX_SHOPS) {
      // Maps keep insertion order, so the first key is the oldest
      remembered.delete(remembered.keys().next().value as string);
    }
    return info;
  } catch (error) {
    // A thrown Response means Shopify refused the request (a revoked token, say),
    // which the last answer must not hide
    if (!earlier || error instanceof Response) throw error;
    console.warn(
      `Using the last known shop info for ${shop}: ${error instanceof Error ? error.message : String(error)}`,
    );
    return earlier.info;
  }
}
