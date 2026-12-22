import { isCalendarDate } from "./dates";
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
import { MEASURES } from "./types";
import type { CampaignInput, Level, Reward } from "./types";

// No leading zeros, so "1" and "01" cannot pass as two products
const PRODUCT_ID = /^gid:\/\/shopify\/Product\/[1-9]\d*$/;

export const THRESHOLD_MESSAGE = "Enter a whole number above 0";
const PERCENT_MESSAGE = "Percent must be from 0.01 to 100";
const AMOUNT_MESSAGE = "Amount must be more than 0";
const CHOOSE_REWARD_MESSAGE = "Choose a reward";
const ON_OFF_MESSAGE = "Choose on or off";

// Keyed by field: "name", "endDate", "levels", "levels.1.threshold", "levels.1.reward",
// "levels.1.products".
// An empty object means the campaign is valid. Input from a form or the database
// is not trusted to match the types, so nothing here throws on a bad shape.
export type CampaignErrors = Record<string, string>;

export function hasErrors(errors: CampaignErrors): boolean {
  return Object.keys(errors).length > 0;
}

function isPercent(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_PERCENT;
}

function isAmount(value: number): boolean {
  return Number.isInteger(value) && value >= 1 && value <= MAX_AMOUNT_MINOR;
}

function isThreshold(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= 1 &&
    value <= MAX_THRESHOLD
  );
}

function validateProducts(productIds: unknown): string | undefined {
  if (!Array.isArray(productIds) || productIds.length < 1) {
    return "Choose at least one product";
  }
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

// What is wrong with a reward, split by where the merchant fixes it: the percent or
// amount (or the choice of reward), and the chosen products. A product reward can
// have both problems at once.
function rewardProblems(reward: Reward | null | undefined): {
  value?: string;
  products?: string;
} {
  if (!reward || typeof reward !== "object") {
    return { value: CHOOSE_REWARD_MESSAGE };
  }
  switch (reward.kind) {
    case "free_shipping":
      return {};
    case "order_percent":
      return isPercent(reward.percent) ? {} : { value: PERCENT_MESSAGE };
    case "order_amount":
      return isAmount(reward.amountMinor) ? {} : { value: AMOUNT_MESSAGE };
    case "product_percent":
      return {
        value: isPercent(reward.percent) ? undefined : PERCENT_MESSAGE,
        products: validateProducts(reward.productIds),
      };
    case "product_amount":
      return {
        value: isAmount(reward.amountMinor) ? undefined : AMOUNT_MESSAGE,
        products: validateProducts(reward.productIds),
      };
    default:
      // Data from a form or the database is not trusted to match the type
      return { value: CHOOSE_REWARD_MESSAGE };
  }
}

// Returns a message, or nothing when the reward is fine
export function validateReward(
  reward: Reward | null | undefined,
): string | undefined {
  const { value, products } = rewardProblems(reward);
  return value ?? products;
}

// Checked trimmed: the caller saves the trimmed name too
function validateName(value: unknown): string | undefined {
  const name = typeof value === "string" ? value.trim() : "";
  if (name === "") return "Enter a name";
  if (name.length > MAX_NAME_LENGTH) {
    return `Use at most ${MAX_NAME_LENGTH} characters`;
  }
  return undefined;
}

function validateWindow(startDate: unknown, endDate: unknown): CampaignErrors {
  const errors: CampaignErrors = {};
  const startOk = isCalendarDate(startDate);

  if (!startDate) errors.startDate = "Enter a start date";
  else if (!startOk) errors.startDate = "Enter a valid date";

  if (!endDate) errors.endDate = "Enter an end date";
  else if (!isCalendarDate(endDate)) errors.endDate = "Enter a valid date";
  else if (startOk && endDate < startDate) {
    // YYYY-MM-DD sorts as text. The end day is included, so one day is fine.
    errors.endDate = "The end date can't be before the start date";
  }
  return errors;
}

function validateLevels(value: unknown): CampaignErrors {
  const errors: CampaignErrors = {};
  const levels: readonly (Level | null | undefined)[] = Array.isArray(value)
    ? value
    : [];

  if (levels.length < 1) errors.levels = "Add at least one level";
  else if (levels.length > MAX_LEVELS) {
    errors.levels = `Use at most ${MAX_LEVELS} levels`;
  }

  // The last threshold that was itself valid, so one bad level does not hide the next error
  let lastValid: number | undefined;
  for (const [index, level] of levels.entries()) {
    const threshold = level?.threshold;
    if (!isThreshold(threshold)) {
      errors[`levels.${index}.threshold`] = THRESHOLD_MESSAGE;
    } else if (lastValid !== undefined && threshold <= lastValid) {
      errors[`levels.${index}.threshold`] =
        "Must be higher than the level before";
    } else {
      lastValid = threshold;
    }

    // "reward" is the choice of reward or its percent or amount; "products" the list
    const { value, products } = rewardProblems(level?.reward);
    if (value) errors[`levels.${index}.reward`] = value;
    if (products) errors[`levels.${index}.products`] = products;
  }
  return errors;
}

export function validateCampaign(campaign: CampaignInput): CampaignErrors {
  // Added in the order the form shows the fields, so the first key is the first
  // field to focus.
  const errors: CampaignErrors = {};
  const nameError = validateName(campaign.name);
  if (nameError) errors.name = nameError;
  if (!MEASURES.includes(campaign.measure)) {
    errors.measure = "Choose what to measure";
  }
  if (typeof campaign.stackRewards !== "boolean") {
    errors.stackRewards = ON_OFF_MESSAGE;
  }
  if (typeof campaign.shareProgress !== "boolean") {
    errors.shareProgress = ON_OFF_MESSAGE;
  }
  Object.assign(
    errors,
    validateWindow(campaign.startDate, campaign.endDate),
    validateLevels(campaign.levels),
  );
  return errors;
}

// A refusal always carries its message, and a pass never does.
export type ConfigSizeResult =
  | { ok: true; bytes: number; error?: undefined }
  | { ok: false; bytes: number; error: string };

// The config goes into one metafield that the Function reads. The publish step
// checks it on every save, because a value over the platform limit is dropped
// without an error.
export function checkConfigSize(config: {
  campaigns: readonly unknown[];
}): ConfigSizeResult {
  if (!Array.isArray(config?.campaigns)) {
    return { ok: false, bytes: 0, error: "The campaigns list is missing" };
  }
  let bytes: number;
  try {
    bytes = new TextEncoder().encode(JSON.stringify(config)).length;
  } catch {
    // A circular reference or a BigInt cannot be written as JSON
    return { ok: false, bytes: 0, error: "The campaigns cannot be published" };
  }
  // The config holds every campaign that is not archived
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
