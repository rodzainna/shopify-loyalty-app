import { MAX_LEVELS } from "../../shared/loyalty/limits";
import { MEASURES } from "../../shared/loyalty/types";
import { THRESHOLD_MESSAGE } from "../../shared/loyalty/validation";
import type {
  Campaign,
  CampaignInput,
  Measure,
  Reward,
} from "../../shared/loyalty/types";

// The reward kinds the form can edit. Product rewards come with the product picker.
export const REWARD_KINDS = [
  "order_percent",
  "order_amount",
  "free_shipping",
] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

// What the merchant has typed. Everything is text, so a half-typed number is not
// lost; the server turns it into numbers and checks it.
export interface LevelDraft {
  threshold: string;
  // "" until a reward is chosen
  kind: RewardKind | "";
  // Percent or money, as typed; unused for free shipping
  value: string;
}

export interface CampaignDraft {
  name: string;
  measure: Measure;
  startDate: string;
  endDate: string;
  stackRewards: boolean;
  shareProgress: boolean;
  levels: LevelDraft[];
}

export const PERCENT_PLACES = 2;

// A campaign has a reward the form cannot show yet, so it must not be saved from it.
export class UnsupportedRewardError extends Error {
  override name = "UnsupportedRewardError";
}

export function emptyLevel(): LevelDraft {
  return { threshold: "", kind: "", value: "" };
}

// A different reward starts with an empty value: a percent typed for one kind is
// not an amount for another.
export function withRewardKind(
  level: LevelDraft,
  kind: LevelDraft["kind"],
): LevelDraft {
  return kind === level.kind ? level : { ...level, kind, value: "" };
}

// Money thresholds and count thresholds are typed differently, so a number typed for
// one is not carried over to the other.
export function withMeasure(
  draft: CampaignDraft,
  measure: Measure,
): CampaignDraft {
  if ((draft.measure === "spend") === (measure === "spend")) {
    return { ...draft, measure };
  }
  return {
    ...draft,
    measure,
    levels: draft.levels.map((level) => ({ ...level, threshold: "" })),
  };
}

// The shared message says "whole number", which is wrong for an amount of money.
export function thresholdMessage(
  message: string | undefined,
  measure: Measure,
  currencyDigits: number,
): string | undefined {
  if (message !== THRESHOLD_MESSAGE || measure !== "spend") return message;
  return currencyDigits === 0
    ? "Enter a whole amount above 0"
    : `Enter an amount above 0, such as 12.${"5".padEnd(currencyDigits, "0")}`;
}

export function emptyDraft(today: string): CampaignDraft {
  return {
    name: "",
    measure: "spend",
    startDate: today,
    endDate: "",
    stackRewards: true,
    shareProgress: true,
    levels: [emptyLevel()],
  };
}

// 1250 with 2 places is "12.50"; with `trim`, trailing zeros go ("750" is "7.5").
export function formatDecimal(
  value: number,
  places: number,
  trim = false,
): string {
  if (places === 0) return String(value);
  const digits = String(value).padStart(places + 1, "0");
  const whole = digits.slice(0, -places);
  let fraction = digits.slice(-places);
  if (trim) fraction = fraction.replace(/0+$/, "");
  return fraction === "" ? whole : `${whole}.${fraction}`;
}

// Typed text to whole units of the smallest step, read as text so that no float can
// round it: "12.35" with 2 places is 1235. NaN when the text is not a number that
// fits, which the validation then reports. A comma is accepted as the point.
export function parseDecimal(text: string, places: number): number {
  const match = /^(\d+)(?:[.,](\d+))?$/.exec(text.trim());
  if (!match) return NaN;
  const [, whole = "", fraction = ""] = match;
  if (fraction.length > places) return NaN;
  const value = Number(whole + fraction.padEnd(places, "0"));
  return Number.isSafeInteger(value) ? value : NaN;
}

function parseCount(text: string): number {
  return parseDecimal(text, 0);
}

// Stands for "no reward chosen yet": the validation answers "Choose a reward" to it
const NO_REWARD = { kind: "none" } as unknown as Reward;

function rewardFromDraft(
  kind: LevelDraft["kind"],
  value: string,
  currencyDigits: number,
): Reward {
  switch (kind) {
    case "order_percent":
      return { kind, percent: parseDecimal(value, PERCENT_PLACES) };
    case "order_amount":
      return { kind, amountMinor: parseDecimal(value, currencyDigits) };
    case "free_shipping":
      return { kind };
    default:
      return NO_REWARD;
  }
}

// The campaign to save. Text that is not a number becomes NaN, so the shared
// validation, not this code, decides what to tell the merchant.
export function inputFromDraft(
  draft: CampaignDraft,
  currencyDigits: number,
): CampaignInput {
  return {
    name: draft.name,
    measure: draft.measure,
    startDate: draft.startDate,
    endDate: draft.endDate,
    stackRewards: draft.stackRewards,
    // The live measure has no order history to share
    shareProgress: draft.measure === "cart_items" ? false : draft.shareProgress,
    levels: draft.levels.map((level) => ({
      threshold:
        draft.measure === "spend"
          ? parseDecimal(level.threshold, currencyDigits)
          : parseCount(level.threshold),
      reward: rewardFromDraft(level.kind, level.value, currencyDigits),
    })),
  };
}

function levelDraft(
  level: Campaign["levels"][number],
  measure: Measure,
  currencyDigits: number,
): LevelDraft {
  const threshold = formatDecimal(
    level.threshold,
    measure === "spend" ? currencyDigits : 0,
  );
  const { reward } = level;
  switch (reward.kind) {
    case "order_percent":
      return {
        threshold,
        kind: reward.kind,
        value: formatDecimal(reward.percent, PERCENT_PLACES, true),
      };
    case "order_amount":
      return {
        threshold,
        kind: reward.kind,
        value: formatDecimal(reward.amountMinor, currencyDigits),
      };
    case "free_shipping":
      return { threshold, kind: reward.kind, value: "" };
    default:
      // Product rewards are saved by the product picker, which comes later
      throw new UnsupportedRewardError(
        `The form cannot edit a ${reward.kind} reward yet`,
      );
  }
}

export function draftFromCampaign(
  campaign: Campaign,
  currencyDigits: number,
): CampaignDraft {
  return {
    name: campaign.name,
    measure: campaign.measure,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    stackRewards: campaign.stackRewards,
    shareProgress: campaign.shareProgress,
    levels: campaign.levels.map((level) =>
      levelDraft(level, campaign.measure, currencyDigits),
    ),
  };
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

// The draft arrives as text from the browser, so it is checked before it is used.
// Null for anything that is not a draft; a draft with wrong values is still a draft,
// and the validation answers it.
export function readDraft(text: unknown): CampaignDraft | null {
  if (!isText(text)) return null;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== "object" || value === null) return null;
  const draft = value as Record<string, unknown>;
  const { levels } = draft;
  // One more than the limit is enough for the validation to say "at most"
  if (!Array.isArray(levels) || levels.length > MAX_LEVELS + 1) return null;

  const readLevels: LevelDraft[] = [];
  for (const level of levels as unknown[]) {
    if (typeof level !== "object" || level === null) return null;
    const { threshold, kind, value: amount } = level as Record<string, unknown>;
    if (!isText(threshold) || !isText(amount)) return null;
    readLevels.push({
      threshold,
      kind: (REWARD_KINDS as readonly unknown[]).includes(kind)
        ? (kind as RewardKind)
        : "",
      value: amount,
    });
  }

  const { name, measure, startDate, endDate } = draft;
  if (!isText(name) || !isText(startDate) || !isText(endDate)) return null;
  if (!(MEASURES as readonly unknown[]).includes(measure)) return null;
  if (
    typeof draft.stackRewards !== "boolean" ||
    typeof draft.shareProgress !== "boolean"
  ) {
    return null;
  }
  return {
    name,
    measure: measure as Measure,
    startDate,
    endDate,
    stackRewards: draft.stackRewards,
    shareProgress: draft.shareProgress,
    levels: readLevels,
  };
}

// Saving a campaign that has started recalculates every customer's progress when its
// days or its measure change (the data layer bumps the revision for exactly these).
export function recalculatesProgress(
  saved: Pick<Campaign, "measure" | "startDate" | "endDate"> | null,
  draft: Pick<CampaignDraft, "measure" | "startDate" | "endDate">,
  today: string,
): boolean {
  return (
    saved !== null &&
    saved.startDate <= today &&
    (saved.measure !== draft.measure ||
      saved.startDate !== draft.startDate ||
      saved.endDate !== draft.endDate)
  );
}
