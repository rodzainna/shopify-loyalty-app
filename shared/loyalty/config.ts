import { isCalendarDate } from "./dates";
import { MAX_ACTIVE_CAMPAIGNS, MAX_LEVELS, MAX_THRESHOLD } from "./limits";
import { MEASURES, PERCENT_STACKINGS } from "./types";
import type { Campaign, Level, ShopSettings } from "./types";
import { validateReward } from "./validation";

// Goes up when the shape of the config changes, so the Function can tell a config
// it does not know from one it does.
export const CONFIG_VERSION = 1;

export type ConfigCampaign = Pick<
  Campaign,
  "id" | "measure" | "startDate" | "endDate" | "stackRewards" | "levels"
>;

// What the app publishes for the checkout Function: the campaigns that are not
// archived (the Function checks the dates itself) and the shop's settings, kept small
// because a metafield over 10,000 bytes is dropped. The Function needs no name, no
// sharing switch and no revision.
export interface CheckoutConfig {
  percentStacking: ShopSettings["percentStacking"];
  // The currency that fixed amounts in the campaigns are written in
  currencyCode: string;
  campaigns: ConfigCampaign[];
}

export interface PublishedConfig extends CheckoutConfig {
  version: typeof CONFIG_VERSION;
}

// The config as the app writes it, the other half of readConfig. Each campaign is
// copied field by field, so a field added to Campaign later is not published by
// accident.
export function buildConfig(input: {
  campaigns: readonly ConfigCampaign[];
  percentStacking: ShopSettings["percentStacking"];
  currencyCode: string;
}): PublishedConfig {
  return {
    version: CONFIG_VERSION,
    percentStacking: input.percentStacking,
    currencyCode: input.currencyCode,
    campaigns: input.campaigns.map((campaign) => ({
      id: campaign.id,
      measure: campaign.measure,
      startDate: campaign.startDate,
      endDate: campaign.endDate,
      stackRewards: campaign.stackRewards,
      levels: campaign.levels,
    })),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readLevel(value: unknown): Level | null {
  if (!isRecord(value)) return null;
  const { threshold, reward } = value;
  if (
    typeof threshold !== "number" ||
    !Number.isInteger(threshold) ||
    threshold < 1 ||
    threshold > MAX_THRESHOLD
  ) {
    return null;
  }
  const problem = validateReward(reward as Level["reward"]);
  return problem === undefined
    ? { threshold, reward: reward as Level["reward"] }
    : null;
}

function readCampaign(value: unknown): ConfigCampaign | null {
  if (!isRecord(value)) return null;
  const { id, measure, startDate, endDate, stackRewards, levels } = value;
  if (typeof id !== "string" || id === "") return null;
  if (!(MEASURES as readonly unknown[]).includes(measure)) return null;
  if (!isCalendarDate(startDate) || !isCalendarDate(endDate)) return null;
  if (endDate < startDate) return null;
  if (typeof stackRewards !== "boolean") return null;
  if (
    !Array.isArray(levels) ||
    levels.length < 1 ||
    levels.length > MAX_LEVELS
  ) {
    return null;
  }
  const readLevels = levels.map(readLevel);
  if (readLevels.some((level) => level === null)) return null;
  return {
    id,
    measure: measure as ConfigCampaign["measure"],
    startDate,
    endDate,
    stackRewards,
    levels: readLevels as Level[],
  };
}

// The Function must never fail a checkout, so the metafield is read with no trust:
// null for a config that is not usable as a whole (no config, another version, no
// settings), while one campaign that does not read is left out and the others still
// apply. More campaigns than the app ever publishes is not a config it wrote. What the
// app's own validation already guarantees (unique ids, rising thresholds) is not
// checked again: a config that breaks it still gives one fixed answer.
export function readConfig(value: unknown): CheckoutConfig | null {
  if (!isRecord(value) || value.version !== CONFIG_VERSION) return null;
  const { percentStacking, currencyCode, campaigns } = value;
  if (!(PERCENT_STACKINGS as readonly unknown[]).includes(percentStacking)) {
    return null;
  }
  if (typeof currencyCode !== "string" || !/^[A-Z]{3}$/.test(currencyCode)) {
    return null;
  }
  if (!Array.isArray(campaigns) || campaigns.length > MAX_ACTIVE_CAMPAIGNS) {
    return null;
  }
  return {
    percentStacking: percentStacking as CheckoutConfig["percentStacking"],
    currencyCode,
    campaigns: campaigns.flatMap((campaign) => readCampaign(campaign) ?? []),
  };
}
