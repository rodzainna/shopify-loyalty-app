import type {
  Campaign as CampaignRow,
  Level as LevelRow,
  ShopSettings as ShopSettingsRow,
} from "@prisma/client";
import {
  MEASURES,
  PERCENT_STACKINGS,
  type Campaign,
  type Level,
  type Reward,
  type ShopSettings,
} from "../../shared/loyalty/types";
import { validateReward } from "../../shared/loyalty/validation";

// The only place database rows turn into the shared types and back. Rows come out
// strictly: a stored value that breaks the rules throws, naming the campaign, so a
// bad row is noticed instead of quietly changing what a customer earns.

// A stored value that breaks the rules. Callers that can carry on without the row
// (the list) catch this and nothing else, so a bug in the mapper is never mistaken
// for bad data.
export class StoredDataError extends Error {
  override name = "StoredDataError";
}

export type CampaignWithLevels = CampaignRow & { levels: LevelRow[] };

// Prisma returns 64-bit columns as bigint; the shared types use number.
function safeNumber(value: bigint, where: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number) || BigInt(number) !== value) {
    throw new StoredDataError(`${where} is too large to use as a number`);
  }
  return number;
}

// A copy with only the fields its kind uses. Validation checks those fields but does
// not reject others, so without this a stray key would be stored and published.
function cleanReward(reward: Reward): Reward {
  switch (reward.kind) {
    case "order_percent":
      return { kind: reward.kind, percent: reward.percent };
    case "order_amount":
      return { kind: reward.kind, amountMinor: reward.amountMinor };
    case "product_percent":
      return {
        kind: reward.kind,
        percent: reward.percent,
        productIds: [...reward.productIds],
      };
    case "product_amount":
      return {
        kind: reward.kind,
        amountMinor: reward.amountMinor,
        productIds: [...reward.productIds],
      };
    case "free_shipping":
      return { kind: reward.kind };
  }
}

function toLevel(campaignId: string, row: LevelRow): Level {
  const where = `Campaign ${campaignId} level ${row.position}`;
  // The database only guarantees a JSON object; validateReward checks the rest.
  const reward = row.reward as Reward;
  const problem = validateReward(reward);
  if (problem) {
    throw new StoredDataError(`${where} has an invalid reward: ${problem}`);
  }
  return {
    threshold: safeNumber(row.threshold, `${where} threshold`),
    reward: cleanReward(reward),
  };
}

export function toCampaign(row: CampaignWithLevels): Campaign {
  const measure = MEASURES.find((known) => known === row.measure);
  if (!measure) {
    throw new StoredDataError(
      `Campaign ${row.id} has an unknown measure: ${row.measure}`,
    );
  }
  return {
    id: row.id,
    name: row.name,
    measure,
    startDate: row.startDate,
    endDate: row.endDate,
    stackRewards: row.stackRewards,
    shareProgress: row.shareProgress,
    revision: row.revision,
    createdAt: row.createdAt.toISOString(),
    levels: [...row.levels]
      .sort((a, b) => a.position - b.position)
      .map((level) => toLevel(row.id, level)),
  };
}

// Position is the level's place in the list, from 0, so the order is stored.
export function toLevelRows(
  levels: Level[],
): { position: number; threshold: bigint; reward: Reward }[] {
  return levels.map((level, position) => ({
    position,
    threshold: BigInt(level.threshold),
    reward: cleanReward(level.reward),
  }));
}

// A shop that has never saved its settings has no row, and gets the default.
export function toSettings(
  row: Pick<ShopSettingsRow, "percentStacking"> | null,
): ShopSettings {
  if (!row) return { percentStacking: "add_up" };
  const percentStacking = PERCENT_STACKINGS.find(
    (known) => known === row.percentStacking,
  );
  if (!percentStacking) {
    throw new StoredDataError(
      `Unknown percent stacking mode: ${row.percentStacking}`,
    );
  }
  return { percentStacking };
}
