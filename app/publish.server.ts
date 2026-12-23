import type { Prisma } from "@prisma/client";
import { buildConfig } from "@/shared/loyalty/config";
import { checkConfigSize } from "@/shared/loyalty/validation";
import { isAccessLost } from "./access-lost.server";
import {
  findOwnDiscounts,
  getDiscountStatus,
  publishToShopify,
  switchOnDiscount,
} from "./checkout-discount.server";
import type { DiscountStatus, GraphqlAdmin } from "./checkout-discount.server";
import db from "./db.server";
import { toSettings } from "./models/campaign-mapper";
import {
  lockShop,
  PUBLISH_LOCK,
  readCampaigns,
} from "./models/campaigns.server";
import { getShopInfo } from "./shop.server";

// Brings the checkout discount up to date with the campaigns in the database. A save
// counts a change (changeSeq) and a publish records the count it carried
// (publishedSeq), so a failed publish leaves the two apart and the app can say so.

export type PublishResult = { ok: true } | { ok: false };

// The call to Shopify happens inside the transaction, which is what keeps the lock;
// its allowance has to cover that call.
const PUBLISH_TRANSACTION = { maxWait: 10_000, timeout: 10_000 } as const;

// A discount Shopify has made is kept at once, in a write of its own. The publish's
// transaction can still fail or time out after that, and would take this with it.
async function rememberDiscount(shop: string, discountId: string) {
  await db.shopSettings.upsert({
    where: { shop },
    create: { shop, discountId },
    update: { discountId },
  });
}

// True when a save has not reached checkout yet.
export async function isPublishPending(shop: string): Promise<boolean> {
  const row = await db.shopSettings.findUnique({
    where: { shop },
    select: { changeSeq: true, publishedSeq: true },
  });
  return row !== null && row.changeSeq !== row.publishedSeq;
}

// What the merchant has done to the checkout discount since the last publish, or null
// when there is none yet or Shopify cannot say. A failed look is no reason to break
// the page: the next load looks again.
export async function discountStatus(
  shop: string,
  admin: GraphqlAdmin,
): Promise<DiscountStatus | null> {
  const row = await db.shopSettings.findUnique({
    where: { shop },
    select: { discountId: true },
  });
  if (!row?.discountId) return null;
  try {
    return await getDiscountStatus(admin, row.discountId);
  } catch (error) {
    if (isAccessLost(error)) throw error;
    console.error(`Could not read the checkout discount of ${shop}:`, error);
    return null;
  }
}

// How many checkout discounts of this app are among the shop's first 50 app discounts,
// 0 when none has been published yet or Shopify cannot say. One page only, because this
// runs on every page load. More than one means rewards can be given twice, because a
// publish only updates one of them.
export async function discountCopies(
  shop: string,
  admin: GraphqlAdmin,
): Promise<number> {
  const row = await db.shopSettings.findUnique({
    where: { shop },
    select: { discountId: true },
  });
  if (!row?.discountId) return 0;
  try {
    return (await findOwnDiscounts(admin, 1)).ids.length;
  } catch (error) {
    if (isAccessLost(error)) throw error;
    console.error(`Could not count the checkout discounts of ${shop}:`, error);
    return 0;
  }
}

async function publishLocked(
  tx: Prisma.TransactionClient,
  shop: string,
  admin: GraphqlAdmin,
  currencyCode: string,
  repair: boolean,
): Promise<void> {
  // One publish at a time per shop. The next one waits, then reads the database
  // afresh, so the last publish always carries the newest state.
  await lockShop(tx, shop, PUBLISH_LOCK);

  // The count is read before the campaigns. A save that lands in between is then in
  // the campaigns but not in the count, so it still shows as unpublished until its
  // own publish runs. The other order could mark a save as published that was not.
  const settings = await tx.shopSettings.findUnique({ where: { shop } });
  const { campaigns } = await readCampaigns(tx, shop);
  const config = buildConfig({
    campaigns,
    percentStacking: toSettings(settings).percentStacking,
    currencyCode,
  });
  // Saves refuse a set that is too big, so this is a second line of defence
  const size = checkConfigSize(config);
  if (!size.ok) throw new Error(size.error);

  // Only when the merchant asked: a save leaves a discount they switched off alone
  if (repair && settings?.discountId) {
    await switchOnDiscount(admin, settings.discountId);
  }
  const discountId = await publishToShopify(
    admin,
    settings?.discountId ?? null,
    config,
    (id) => rememberDiscount(shop, id),
  );
  const publishedSeq = settings?.changeSeq ?? 0;
  await tx.shopSettings.upsert({
    where: { shop },
    // Postgres checks the new row against the constraint before it sees that the row
    // exists, so the create side must stand on its own: no changes counted yet
    create: { shop, discountId },
    update: { discountId, publishedSeq },
  });
}

// A refusal or an outage at Shopify is not an error for the caller: the campaigns are
// saved, and the count that stays behind is what tells the merchant to try again.
// A lost access is passed on, because every other call will fail too.
//
// With `repair`, a discount the merchant has switched off, let end or set to start
// later is switched on again. That is for the merchant's own "Publish again" only.
export async function publishCampaigns(
  shop: string,
  admin: GraphqlAdmin,
  { repair = false }: { repair?: boolean } = {},
): Promise<PublishResult> {
  try {
    // Before the transaction, so no lock is held while this waits
    const { currencyCode } = await getShopInfo(shop, admin);
    await db.$transaction(
      (tx) => publishLocked(tx, shop, admin, currencyCode, repair),
      PUBLISH_TRANSACTION,
    );
    return { ok: true };
  } catch (error) {
    if (isAccessLost(error)) throw error;
    // The error itself, not its message, so a timeout of the transaction can be told
    // from a refusal by Shopify
    console.error(`Could not publish the campaigns of ${shop}:`, error);
    return { ok: false };
  }
}
