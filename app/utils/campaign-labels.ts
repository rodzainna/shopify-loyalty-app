import type {
  Campaign,
  Level,
  Measure,
  Reward,
} from "../../shared/loyalty/types";

// The words the Campaigns page shows. Pure, so they are tested without a browser.
// The words are English. Money follows the shop's currency and, with dates, the
// number and date style of the admin's locale; a campaign's days are never shifted
// by the viewer's time zone.

export type CampaignStatus = "scheduled" | "running" | "ended";

export type FormatMoney = (minor: number) => string;

const DEFAULT_LOCALE = "en-US";

// The admin's locale arrives as text in the page address, so it is not trusted:
// anything that is not a locale this runtime knows becomes the default.
// Only the language, script and region are kept. Extensions such as `-u-ca-japanese`
// can change the calendar or numbering, and would multiply the formatters kept.
export function resolveLocale(value: string | null | undefined): string {
  if (!value) return DEFAULT_LOCALE;
  try {
    const { language, script, region } = new Intl.Locale(
      Intl.getCanonicalLocales(value)[0] ?? "",
    );
    const locale = new Intl.Locale(language, { script, region }).toString();
    return Intl.NumberFormat.supportedLocalesOf(locale).length > 0
      ? locale
      : DEFAULT_LOCALE;
  } catch {
    return DEFAULT_LOCALE;
  }
}

const MEASURE_LABELS: Record<Measure, string> = {
  spend: "Amount spent",
  orders: "Number of orders",
  items: "Items bought",
  cart_items: "Items in the cart",
};

export function measureLabel(measure: Measure): string {
  return MEASURE_LABELS[measure];
}

// Percentages are stored in hundredths of a percent: 750 is 7.5%.
export function formatPercent(hundredths: number): string {
  return String(Number((hundredths / 100).toFixed(2)));
}

// How many digits follow the decimal point in a currency (yen has none, dinar has
// three), as the ISO 4217 table in Intl knows it. A code Intl rejects gets two.
export function currencyDigits(currencyCode: string): number {
  try {
    const format = new Intl.NumberFormat("en", {
      style: "currency",
      currency: currencyCode,
    });
    return format.resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

// Whole minor units to money. The number of minor digits comes from the currency,
// not from an assumed 100.
export function moneyFormatter(
  currencyCode: string,
  locale: string = DEFAULT_LOCALE,
): FormatMoney {
  try {
    const format = new Intl.NumberFormat(locale, {
      style: "currency",
      currency: currencyCode,
    });
    const digits = currencyDigits(currencyCode);
    return (minor) => format.format(minor / 10 ** digits);
  } catch {
    // Intl refuses a code that is not three letters; the digits are unknown, so assume 100
    return (minor) => `${(minor / 100).toFixed(2)} ${currencyCode}`;
  }
}

function products(count: number): string {
  return `${count} ${count === 1 ? "product" : "products"}`;
}

export function rewardSummary(
  reward: Reward,
  formatMoney: FormatMoney,
): string {
  switch (reward.kind) {
    case "order_percent":
      return `${formatPercent(reward.percent)}% off the order`;
    case "order_amount":
      return `${formatMoney(reward.amountMinor)} off the order`;
    case "product_percent":
      return `${formatPercent(reward.percent)}% off ${products(reward.productIds.length)}`;
    case "product_amount":
      return `${formatMoney(reward.amountMinor)} off ${products(reward.productIds.length)}`;
    case "free_shipping":
      return "Free shipping";
  }
}

// Levels rise, so the last one is the best reward a customer can reach.
export function levelsSummary(
  levels: readonly Level[],
  formatMoney: FormatMoney,
): string {
  const top = levels.at(-1);
  if (!top) return "No levels";
  const count = `${levels.length} ${levels.length === 1 ? "level" : "levels"}`;
  return `${count} · top reward: ${rewardSummary(top.reward, formatMoney)}`;
}

// The locale comes from the address, so the cache is bounded rather than trusted.
const MAX_DAY_FORMATS = 50;
const dayFormats = new Map<string, Intl.DateTimeFormat>();

function dayFormat(locale: string): Intl.DateTimeFormat {
  let format = dayFormats.get(locale);
  if (!format) {
    format = new Intl.DateTimeFormat(locale, {
      timeZone: "UTC",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    if (dayFormats.size >= MAX_DAY_FORMATS) dayFormats.clear();
    dayFormats.set(locale, format);
  }
  return format;
}

// YYYY-MM-DD is a calendar day, not an instant: it is read as UTC midnight and shown
// in UTC, so no time zone can move it to the next or previous day.
function dayText(day: string, locale: string): string {
  return dayFormat(locale).format(new Date(`${day}T00:00:00Z`));
}

export function windowText(
  startDate: string,
  endDate: string,
  locale: string = DEFAULT_LOCALE,
): string {
  return startDate === endDate
    ? dayText(startDate, locale)
    : `${dayText(startDate, locale)} – ${dayText(endDate, locale)}`;
}

// `today` is the shop's local day. YYYY-MM-DD sorts as text.
export function campaignStatus(
  window: { startDate: string; endDate: string },
  today: string,
): CampaignStatus {
  if (today < window.startDate) return "scheduled";
  if (today > window.endDate) return "ended";
  return "running";
}

export interface CampaignRow {
  id: string;
  name: string;
  measure: string;
  window: string;
  status: CampaignStatus;
  levels: string;
}

export function campaignRows(
  campaigns: readonly Campaign[],
  today: string,
  formatMoney: FormatMoney,
  locale: string = DEFAULT_LOCALE,
): CampaignRow[] {
  return campaigns.map((campaign) => ({
    id: campaign.id,
    name: campaign.name,
    measure: measureLabel(campaign.measure),
    window: windowText(campaign.startDate, campaign.endDate, locale),
    status: campaignStatus(campaign, today),
    levels: levelsSummary(campaign.levels, formatMoney),
  }));
}
