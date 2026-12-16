import {
  MAX_ACTIVE_CAMPAIGNS,
  MAX_AMOUNT_MINOR,
  MAX_CONFIG_BYTES,
  MAX_LEVELS,
  MAX_NAME_LENGTH,
  MAX_PERCENT,
  MAX_PRODUCTS_PER_REWARD,
  MAX_THRESHOLD,
} from "./limits";
import type { CampaignInput, Level, Measure, Reward } from "./types";

const MEASURES: readonly Measure[] = ["spend", "orders", "items", "cart_items"];
// No leading zeros, so "1" and "01" cannot pass as two products
const PRODUCT_ID = /^gid:\/\/shopify\/Product\/[1-9]\d*$/;

// Keyed by field: "name", "endDate", "levels", "levels.1.threshold", "levels.1.reward".
// An empty object means the campaign is valid. Input from a form or the database
// is not trusted to match the types, so nothing here throws on a bad shape.
export type CampaignErrors = Record<string, string>;

export function hasErrors(errors: CampaignErrors): boolean {
  return Object.keys(errors).length > 0;
}

// A real day, not just the right shape: 2026-02-30 is refused
function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isPercent(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_PERCENT;
}

function isAmount(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_AMOUNT_MINOR;
}

function validateProducts(productIds: unknown): string | undefined {
  if (!Array.isArray(productIds) || productIds.length < 1)
    return "Choose at least one product";
  if (productIds.length > MAX_PRODUCTS_PER_REWARD) {
    return `Choose at most ${MAX_PRODUCTS_PER_REWARD} products`;
  }
  if (productIds.some((id) => typeof id !== "string" || !PRODUCT_ID.test(id))) {
    return "A product is not valid";
  }
  if (new Set(productIds).size !== productIds.length) {
    return "A product is chosen twice";
  }
  return undefined;
}

// Returns a message, or nothing when the reward is fine
export function validateReward(
  reward: Reward | null | undefined,
): string | undefined {
  if (!reward || typeof reward !== "object") return "Choose a reward";
  switch (reward.kind) {
    case "free_shipping":
      return undefined;
    case "order_percent":
      return isPercent(reward.percent)
        ? undefined
        : "Percent must be from 0.01 to 100";
    case "order_amount":
      return isAmount(reward.amountMinor)
        ? undefined
        : "Amount must be more than 0";
    case "product_percent":
      if (!isPercent(reward.percent)) return "Percent must be from 0.01 to 100";
      return validateProducts(reward.productIds);
    case "product_amount":
      if (!isAmount(reward.amountMinor)) return "Amount must be more than 0";
      return validateProducts(reward.productIds);
    default:
      // Data from a form or the database is not trusted to match the type
      return "Choose a reward";
  }
}

export function validateCampaign(campaign: CampaignInput): CampaignErrors {
  const errors: CampaignErrors = {};

  // Checked trimmed: the caller saves the trimmed name too
  const name = typeof campaign.name === "string" ? campaign.name.trim() : "";
  if (name === "") {
    errors.name = "Enter a name";
  } else if (name.length > MAX_NAME_LENGTH) {
    errors.name = `Use at most ${MAX_NAME_LENGTH} characters`;
  }

  if (!MEASURES.includes(campaign.measure)) {
    errors.measure = "Choose what to measure";
  }

  if (typeof campaign.stackRewards !== "boolean") {
    errors.stackRewards = "Choose on or off";
  }
  if (typeof campaign.shareProgress !== "boolean") {
    errors.shareProgress = "Choose on or off";
  }

  const { startDate, endDate } = campaign;
  const startOk = isCalendarDate(startDate);
  const endOk = isCalendarDate(endDate);
  if (!startDate) {
    errors.startDate = "Enter a start date";
  } else if (!startOk) {
    errors.startDate = "Enter a valid date";
  }
  if (!endDate) {
    errors.endDate = "Enter an end date";
  } else if (!endOk) {
    errors.endDate = "Enter a valid date";
  } else if (startOk && endDate < startDate) {
    // YYYY-MM-DD sorts as text. The end day is included, so one day is fine.
    errors.endDate = "The end date can't be before the start date";
  }

  const levels: readonly (Level | null | undefined)[] = Array.isArray(
    campaign.levels,
  )
    ? campaign.levels
    : [];
  if (levels.length < 1) {
    errors.levels = "Add at least one level";
  } else if (levels.length > MAX_LEVELS) {
    errors.levels = `Use at most ${MAX_LEVELS} levels`;
  }

  // The last threshold that was itself valid, so one bad level does not hide the next error
  let lastValid: number | undefined;
  levels.forEach((level, index) => {
    const threshold = level?.threshold;
    if (
      typeof threshold !== "number" ||
      !Number.isInteger(threshold) ||
      threshold < 1 ||
      threshold > MAX_THRESHOLD
    ) {
      errors[`levels.${index}.threshold`] = "Enter a whole number above 0";
    } else if (lastValid !== undefined && threshold <= lastValid) {
      errors[`levels.${index}.threshold`] =
        "Must be higher than the level before";
    } else {
      lastValid = threshold;
    }

    const rewardError = validateReward(level?.reward);
    if (rewardError) errors[`levels.${index}.reward`] = rewardError;
  });

  return errors;
}

export interface ConfigSizeResult {
  ok: boolean;
  bytes: number;
  error?: string;
}

// The config goes into one metafield that the Function reads. Checked on every
// save, because a value over the platform limit is dropped without an error.
export function checkConfigSize(config: {
  campaigns: readonly unknown[];
}): ConfigSizeResult {
  const bytes = new TextEncoder().encode(JSON.stringify(config)).length;

  if (!Array.isArray(config?.campaigns)) {
    return { ok: false, bytes, error: "The campaigns list is missing" };
  }
  // The config holds only the campaigns that are running
  if (config.campaigns.length > MAX_ACTIVE_CAMPAIGNS) {
    return {
      ok: false,
      bytes,
      error: `Use at most ${MAX_ACTIVE_CAMPAIGNS} active campaigns`,
    };
  }
  if (bytes > MAX_CONFIG_BYTES) {
    return {
      ok: false,
      bytes,
      error: `The campaigns are too big to publish (${bytes} of ${MAX_CONFIG_BYTES} bytes). Remove a level, product or campaign.`,
    };
  }
  return { ok: true, bytes };
}
