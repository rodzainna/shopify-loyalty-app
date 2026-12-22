import type { Prisma } from "@prisma/client";
import { buildConfig } from "@/shared/loyalty/config";
import { MAX_ACTIVE_CAMPAIGNS } from "@/shared/loyalty/limits";
import {
  PERCENT_STACKINGS,
  type Campaign,
  type CampaignInput,
  type ShopSettings,
} from "@/shared/loyalty/types";
import {
  checkConfigSize,
  hasErrors,
  validateCampaign,
  type CampaignErrors,
} from "@/shared/loyalty/validation";
import db from "../db.server";
import {
  StoredDataError,
  toCampaign,
  toLevelRows,
  toSettings,
  type CampaignWithLevels,
} from "./campaign-mapper";

// Everything a shop's campaigns and settings go through. Each function takes the
// shop and filters on it, so one shop can never read or change another's rows.
// "Campaigns" here means the ones not archived; an archived campaign is gone as far
// as the app is concerned, and is kept only so its history is not lost.

// A refusal carries messages keyed by field ("name", "levels.1.threshold", ...).
// The key "form" is for a problem with the campaign as a whole.
export type SaveResult =
  { ok: true; campaign: Campaign } | { ok: false; errors: CampaignErrors };

// A stored campaign that cannot be read (a reward or measure that breaks the rules).
// The list keeps it apart so one bad row does not hide the others, and it can still
// be archived.
export interface BrokenCampaign {
  id: string;
  name: string;
  problem: string;
}

export interface CampaignList {
  campaigns: Campaign[];
  broken: BrokenCampaign[];
}

export type SaveSettingsResult =
  { ok: true; settings: ShopSettings } | { ok: false; errors: CampaignErrors };

const withLevels = { levels: true } as const;

type Transaction = Prisma.TransactionClient;

// A save may queue behind another save of the same shop, and the wait counts against
// Prisma's default 5 seconds. A longer allowance keeps a burst from failing midway.
const SAVE_TRANSACTION = { maxWait: 10_000, timeout: 10_000 } as const;

// Advisory locks are shared by everything using this database, so ours has its own
// number to keep other locks on a shop's name from ever colliding with it.
const CAMPAIGN_LOCK = 1;
// Publishing has its own lock, so a slow call to Shopify never holds up a save.
export const PUBLISH_LOCK = 2;

// Saves for one shop run one at a time. Without it, two saves arriving together
// could both pass the limit check, or both read the same revision. Released when
// the transaction ends. Exported for the tests and for publishing.
export async function lockShop(
  tx: Transaction,
  shop: string,
  lock: number = CAMPAIGN_LOCK,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${lock}::int, hashtext(${shop}))`;
}

// Counts a change that checkout should hear about. It is part of the change's own
// transaction, so the count and the change always stand or fall together.
async function markChanged(tx: Transaction, shop: string): Promise<void> {
  await tx.shopSettings.upsert({
    where: { shop },
    create: { shop, changeSeq: 1 },
    update: { changeSeq: { increment: 1 } },
  });
}

// Thrown inside a save to undo it: a transaction commits whatever was written before
// a plain return.
class SaveRefused extends Error {
  constructor(readonly errors: CampaignErrors) {
    super("The save was refused");
  }
}

// One save of a shop's campaigns or settings, as a transaction that turns a
// SaveRefused into the refusal the caller gets back.
async function inSave<T extends SaveResult | SaveSettingsResult | null>(
  save: (tx: Transaction) => Promise<T>,
): Promise<T | { ok: false; errors: CampaignErrors }> {
  try {
    return await db.$transaction(save, SAVE_TRANSACTION);
  } catch (error) {
    if (error instanceof SaveRefused) {
      return { ok: false, errors: error.errors };
    }
    throw error;
  }
}

// What checkout gets is one metafield, and a value over the platform limit is dropped
// without an error. So a save that would make the campaigns too big to publish is
// refused here, where there is still something to tell the merchant. The shop's
// currency is always three letters, so any code gives the true size.
async function refuseUnpublishable(tx: Transaction, shop: string) {
  const [{ campaigns }, settings] = await Promise.all([
    readCampaigns(tx, shop),
    tx.shopSettings.findUnique({ where: { shop } }),
  ]);
  const size = checkConfigSize(
    buildConfig({
      campaigns,
      percentStacking: toSettings(settings).percentStacking,
      currencyCode: "USD",
    }),
  );
  if (!size.ok) throw new SaveRefused({ form: size.error });
}

// The columns of a campaign that come from the form. The name is saved trimmed,
// because validation trims it before checking it.
function campaignColumns(input: CampaignInput) {
  return {
    name: input.name.trim(),
    measure: input.measure,
    startDate: input.startDate,
    endDate: input.endDate,
    stackRewards: input.stackRewards,
    shareProgress: input.shareProgress,
    levels: { create: toLevelRows(input.levels) },
  };
}

function findActive(
  tx: Transaction,
  shop: string,
  id: string,
): Promise<CampaignWithLevels | null> {
  return tx.campaign.findFirst({
    where: { id, shop, archivedAt: null },
    include: withLevels,
  });
}

// Oldest first. A row that cannot be read goes to `broken` instead of failing the
// list; getCampaign stays strict.
export async function listCampaigns(shop: string): Promise<CampaignList> {
  return readCampaigns(db, shop);
}

// Also what publishing reads, inside its own transaction.
export async function readCampaigns(
  tx: Transaction,
  shop: string,
): Promise<CampaignList> {
  const rows = await tx.campaign.findMany({
    where: { shop, archivedAt: null },
    include: withLevels,
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  const list: CampaignList = { campaigns: [], broken: [] };
  for (const row of rows) {
    try {
      list.campaigns.push(toCampaign(row));
    } catch (error) {
      // Only bad stored data counts as broken; anything else is a bug to surface
      if (!(error instanceof StoredDataError)) throw error;
      list.broken.push({ id: row.id, name: row.name, problem: error.message });
    }
  }
  return list;
}

export async function getCampaign(
  shop: string,
  id: string,
): Promise<Campaign | null> {
  const row = await findActive(db, shop, id);
  return row ? toCampaign(row) : null;
}

export async function createCampaign(
  shop: string,
  input: CampaignInput,
): Promise<SaveResult> {
  const errors = validateCampaign(input);
  if (hasErrors(errors)) return { ok: false, errors };

  return inSave<SaveResult>(async (tx) => {
    await lockShop(tx, shop);
    const count = await tx.campaign.count({
      where: { shop, archivedAt: null },
    });
    if (count >= MAX_ACTIVE_CAMPAIGNS) {
      return {
        ok: false,
        errors: {
          form: `You can have at most ${MAX_ACTIVE_CAMPAIGNS} campaigns. Archive one to add another.`,
        },
      };
    }
    const row = await tx.campaign.create({
      data: { shop, ...campaignColumns(input) },
      include: withLevels,
    });
    await refuseUnpublishable(tx, shop);
    await markChanged(tx, shop);
    return { ok: true, campaign: toCampaign(row) };
  });
}

// Null when the shop has no such campaign (or it is archived).
//
// The revision goes up only when the window or the measure changes, because those
// are what change how much each customer has earned. If two people save the same
// campaign together, the later save wins.
export async function updateCampaign(
  shop: string,
  id: string,
  input: CampaignInput,
): Promise<SaveResult | null> {
  const errors = validateCampaign(input);
  if (hasErrors(errors)) return { ok: false, errors };

  return inSave<SaveResult | null>(async (tx) => {
    await lockShop(tx, shop);
    const existing = await findActive(tx, shop, id);
    if (!existing) return null;

    const changesProgress =
      existing.measure !== input.measure ||
      existing.startDate !== input.startDate ||
      existing.endDate !== input.endDate;
    // The level key is (campaign, position), so the old levels go first
    await tx.level.deleteMany({ where: { campaignId: id } });
    const row = await tx.campaign.update({
      where: { id },
      data: {
        ...campaignColumns(input),
        revision: existing.revision + (changesProgress ? 1 : 0),
      },
      include: withLevels,
    });
    await refuseUnpublishable(tx, shop);
    await markChanged(tx, shop);
    return { ok: true, campaign: toCampaign(row) };
  });
}

// False when the shop has no such campaign, or it is already archived. It takes the
// shop's lock, so it cannot slip in between an update's read and its write.
export async function archiveCampaign(
  shop: string,
  id: string,
): Promise<boolean> {
  return db.$transaction(async (tx) => {
    await lockShop(tx, shop);
    const { count } = await tx.campaign.updateMany({
      where: { id, shop, archivedAt: null },
      data: { archivedAt: new Date() },
    });
    if (count === 1) await markChanged(tx, shop);
    return count === 1;
  }, SAVE_TRANSACTION);
}

export async function getSettings(shop: string): Promise<ShopSettings> {
  const row = await db.shopSettings.findUnique({ where: { shop } });
  return toSettings(row);
}

// The mode comes straight from a form, so it is checked here.
export async function saveSettings(
  shop: string,
  settings: { percentStacking: string },
): Promise<SaveSettingsResult> {
  const percentStacking = PERCENT_STACKINGS.find(
    (known) => known === settings.percentStacking,
  );
  if (!percentStacking) {
    return {
      ok: false,
      errors: { percentStacking: "Choose add up or multiply" },
    };
  }
  // The mode is part of what is published, and "multiply" is longer than "add_up", so
  // a set near the size limit can stop fitting. It takes the shop's lock like a save.
  return inSave<SaveSettingsResult>(async (tx) => {
    await lockShop(tx, shop);
    // Saving the mode a shop already has changes nothing, so checkout hears of nothing
    const existing = await tx.shopSettings.findUnique({ where: { shop } });
    if (existing?.percentStacking === percentStacking) {
      return { ok: true, settings: toSettings(existing) };
    }
    const row = await tx.shopSettings.upsert({
      where: { shop },
      create: { shop, percentStacking, changeSeq: 1 },
      update: { percentStacking, changeSeq: { increment: 1 } },
    });
    await refuseUnpublishable(tx, shop);
    return { ok: true, settings: toSettings(row) };
  });
}
