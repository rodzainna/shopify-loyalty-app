import { MAX_LEVELS, MAX_PRODUCTS_PER_REWARD } from "@/shared/loyalty/limits";
import { MEASURES } from "@/shared/loyalty/types";
import { THRESHOLD_MESSAGE } from "@/shared/loyalty/validation";
import type {
  Campaign,
  CampaignInput,
  Measure,
  Reward,
} from "@/shared/loyalty/types";

export const REWARD_KINDS = [
  "order_percent",
  "order_amount",
  "product_percent",
  "product_amount",
  "free_shipping",
] as const;
export type RewardKind = (typeof REWARD_KINDS)[number];

// A product's name by id. A string is its name; null means the shop no longer has it.
// An id missing from the record means the lookup could not tell.
export type ProductNames = Record<string, string | null>;

// A chosen product. Only the id is saved; the title is for the merchant to read.
export interface ProductDraft {
  id: string;
  title: string;
  // The shop no longer has this product; the form says so beside it
  deleted?: boolean;
}

// What the merchant has typed. Everything is text, so a half-typed number is not
// lost; the server turns it into numbers and checks it.
export interface LevelDraft {
  threshold: string;
  // "" until a reward is chosen
  kind: RewardKind | "";
  // Percent or money, as typed; unused for free shipping
  value: string;
  // Only for the product rewards
  products: ProductDraft[];
}

export function isPercentKind(kind: LevelDraft["kind"]): boolean {
  return kind === "order_percent" || kind === "product_percent";
}

export function isAmountKind(kind: LevelDraft["kind"]): boolean {
  return kind === "order_amount" || kind === "product_amount";
}

export function isProductKind(kind: LevelDraft["kind"]): boolean {
  return kind === "product_percent" || kind === "product_amount";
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

export function emptyLevel(): LevelDraft {
  return { threshold: "", kind: "", value: "", products: [] };
}

// A different reward starts with an empty value: a percent typed for one kind is
// not an amount for another. The chosen products stay between the two product
// rewards and go otherwise.
export function withRewardKind(
  level: LevelDraft,
  kind: LevelDraft["kind"],
): LevelDraft {
  if (kind === level.kind) return level;
  return {
    ...level,
    kind,
    value: "",
    products:
      isProductKind(kind) && isProductKind(level.kind) ? level.products : [],
  };
}

// What the picker answered becomes the level's products: it opens with the current
// ones selected, so its answer is the whole new list. The same product twice, or
// more than the limit, cannot get through.
export function withPickedProducts(
  level: LevelDraft,
  picked: readonly ProductDraft[],
): LevelDraft {
  const seen = new Set<string>();
  const products: ProductDraft[] = [];
  for (const { id, title } of picked) {
    if (seen.has(id) || products.length >= MAX_PRODUCTS_PER_REWARD) continue;
    seen.add(id);
    products.push({ id, title });
  }
  return { ...level, products };
}

export function withoutProduct(level: LevelDraft, id: string): LevelDraft {
  return { ...level, products: level.products.filter((p) => p.id !== id) };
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

// A queued change runs later, during render, when React has already cleared the event's
// target. So the chosen value is read here, before anything is queued.
export function changeMeasure(
  edit: (change: (current: CampaignDraft) => CampaignDraft) => void,
  event: { currentTarget: { value: string } },
): void {
  const measure = event.currentTarget.value as Measure;
  edit((current) => withMeasure(current, measure));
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
  { kind, value, products }: LevelDraft,
  currencyDigits: number,
): Reward {
  const productIds = products.map((product) => product.id);
  switch (kind) {
    case "order_percent":
      return { kind, percent: parseDecimal(value, PERCENT_PLACES) };
    case "order_amount":
      return { kind, amountMinor: parseDecimal(value, currencyDigits) };
    case "product_percent":
      return { kind, percent: parseDecimal(value, PERCENT_PLACES), productIds };
    case "product_amount":
      return {
        kind,
        amountMinor: parseDecimal(value, currencyDigits),
        productIds,
      };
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
      reward: rewardFromDraft(level, currencyDigits),
    })),
  };
}

// A product's name for the form: its title, or a stand-in when Shopify has no such
// product any more or the lookup did not answer.
function productDraft(id: string, names: ProductNames): ProductDraft {
  const name = names[id];
  // The number tells two deleted products apart
  const number = id.split("/").at(-1) ?? id;
  if (name === null) {
    return { id, title: `Deleted product ${number}`, deleted: true };
  }
  return { id, title: name ?? `Product ${number}` };
}

// A deleted product must go before the campaign is saved: a reward for a product that
// can never be in a cart would silently never apply.
export function deletedProductErrors(
  draft: CampaignDraft,
): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const [index, level] of draft.levels.entries()) {
    if (level.products.some((product) => product.deleted)) {
      errors[`levels.${index}.products`] =
        "Remove the deleted products to save this campaign";
    }
  }
  return errors;
}

function levelDraft(
  level: Campaign["levels"][number],
  measure: Measure,
  currencyDigits: number,
  names: ProductNames,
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
        products: [],
      };
    case "order_amount":
      return {
        threshold,
        kind: reward.kind,
        value: formatDecimal(reward.amountMinor, currencyDigits),
        products: [],
      };
    case "product_percent":
      return {
        threshold,
        kind: reward.kind,
        value: formatDecimal(reward.percent, PERCENT_PLACES, true),
        products: reward.productIds.map((id) => productDraft(id, names)),
      };
    case "product_amount":
      return {
        threshold,
        kind: reward.kind,
        value: formatDecimal(reward.amountMinor, currencyDigits),
        products: reward.productIds.map((id) => productDraft(id, names)),
      };
    case "free_shipping":
      return { threshold, kind: reward.kind, value: "", products: [] };
  }
}

export function draftFromCampaign(
  campaign: Campaign,
  currencyDigits: number,
  productNames: ProductNames = {},
): CampaignDraft {
  return {
    name: campaign.name,
    measure: campaign.measure,
    startDate: campaign.startDate,
    endDate: campaign.endDate,
    stackRewards: campaign.stackRewards,
    shareProgress: campaign.shareProgress,
    levels: campaign.levels.map((level) =>
      levelDraft(level, campaign.measure, currencyDigits, productNames),
    ),
  };
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

// A level's products as the browser sent them; null when they are not a list of
// products. One more than the limit passes, so the validation can say "at most".
function readProductDrafts(value: unknown): ProductDraft[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_PRODUCTS_PER_REWARD + 1) {
    return null;
  }
  const products: ProductDraft[] = [];
  for (const product of value as unknown[]) {
    if (typeof product !== "object" || product === null) return null;
    const { id, title } = product as Record<string, unknown>;
    if (!isText(id)) return null;
    products.push({ id, title: isText(title) ? title : "" });
  }
  return products;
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
    const {
      threshold,
      kind,
      value: amount,
      products,
    } = level as Record<string, unknown>;
    if (!isText(threshold) || !isText(amount)) return null;
    const readProducts = readProductDrafts(products);
    if (!readProducts) return null;
    readLevels.push({
      threshold,
      kind: (REWARD_KINDS as readonly unknown[]).includes(kind)
        ? (kind as RewardKind)
        : "",
      value: amount,
      products: readProducts,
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
