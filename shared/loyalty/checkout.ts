import { readConfig } from "./config";
import type { ConfigCampaign } from "./config";
import {
  convertMinor,
  currencyDigitsOf,
  formatMoney,
  parseMoney,
} from "./currency";
import { isRunningOn } from "./dates";
import { highestLevelReached } from "./levels";
import { percentToDecimal } from "./percent";
import { resolveRewards } from "./stacking";
import type { CartLine, EarnedReward, OrderDiscount, Reward } from "./types";

// One cart line as the checkout gives it: the price of one unit is Shopify's money
// text in the cart's currency, and the product is null for a line that is not a
// product variant.
export interface CheckoutLine {
  id: string;
  quantity: number;
  productId: string | null;
  unitAmount: string;
}

export interface CheckoutInput {
  // The discount's config metafield, as Shopify parsed it
  config: unknown;
  // Today in the shop's time zone, YYYY-MM-DD
  today: string;
  // The currency the cart is shown in, and Shopify's rate from the shop's currency
  currencyCode: string;
  rate: string;
  // What the discount may take off. A reward for a part it does not have is left
  // out before the rewards compete, so it cannot win and then be dropped.
  classes: { order: boolean; product: boolean };
  lines: readonly CheckoutLine[];
}

// What to tell Shopify, already as the text its Decimal takes.
export interface CheckoutPlan {
  // Taken off a cart line, all its units together
  lineDiscounts: { lineId: string; amount: string }[];
  orderDiscount: { percent: string } | { amount: string } | null;
}

function nothing(): CheckoutPlan {
  return { lineDiscounts: [], orderDiscount: null };
}

// A fixed amount is written in the shop's currency; the cart may be in another.
// Null when it cannot be converted, and the reward is left out.
function inCartCurrency(
  reward: Reward,
  shopDigits: number,
  cartDigits: number,
  rate: string,
): Reward | null {
  if (reward.kind !== "order_amount" && reward.kind !== "product_amount") {
    return reward;
  }
  const amountMinor = convertMinor(
    reward.amountMinor,
    shopDigits,
    cartDigits,
    rate,
  );
  return amountMinor === null ? null : { ...reward, amountMinor };
}

function isAllowed(reward: Reward, classes: CheckoutInput["classes"]): boolean {
  switch (reward.kind) {
    case "order_percent":
    case "order_amount":
      return classes.order;
    case "product_percent":
    case "product_amount":
      return classes.product;
    case "free_shipping":
      return true;
  }
}

// The reward each running campaign has earned: its highest level reached. Campaigns
// that count past orders need the customer's progress, which the Function does not
// read yet, so only the live measure (items in the cart) applies.
function earnedRewards(
  campaigns: readonly ConfigCampaign[],
  items: number,
  convert: (reward: Reward) => Reward | null,
): EarnedReward[] {
  const earned: EarnedReward[] = [];
  for (const campaign of campaigns) {
    if (campaign.measure !== "cart_items") continue;
    const level = highestLevelReached(campaign.levels, items);
    const reward = level && convert(level.reward);
    if (reward) {
      earned.push({
        campaignId: campaign.id,
        stackRewards: campaign.stackRewards,
        reward,
      });
    }
  }
  return earned;
}

// The whole units in the cart. A quantity that is not a whole number of at least 1
// is not counted.
function itemsIn(lines: readonly { quantity: number }[]): number {
  return lines.reduce(
    (sum, { quantity }) =>
      Number.isInteger(quantity) && quantity >= 1 ? sum + quantity : sum,
    0,
  );
}

// A discount of nothing is never sent: Shopify takes a 0% candidate as a mistake.
function orderDiscountPlan(
  discount: OrderDiscount | null,
  cartDigits: number,
): CheckoutPlan["orderDiscount"] {
  if (!discount) return null;
  if (discount.kind === "percent") {
    const percent = percentToDecimal(discount.percent);
    return percent === "0" ? null : { percent };
  }
  return discount.amountMinor >= 1
    ? { amount: formatMoney(discount.amountMinor, cartDigits) }
    : null;
}

// What the running campaigns take off this cart. A pure answer from the config and
// the cart; a config that cannot be read, or a cart that earns nothing, plans nothing.
// Free shipping belongs to the delivery side of the Function (earnsFreeShipping): a
// level that gives it earns nothing here, and the resolver's answer about it is not used.
export function planCheckout(input: CheckoutInput): CheckoutPlan {
  const config = readConfig(input.config);
  if (!config) return nothing();

  const shopDigits = currencyDigitsOf(config.currencyCode);
  const cartDigits = currencyDigitsOf(input.currencyCode);
  const running = config.campaigns.filter((campaign) =>
    isRunningOn(campaign, input.today),
  );

  const rewards = earnedRewards(running, itemsIn(input.lines), (reward) =>
    isAllowed(reward, input.classes)
      ? inCartCurrency(reward, shopDigits, cartDigits, input.rate)
      : null,
  );

  const lines: CartLine[] = input.lines.map((line) => ({
    id: line.id,
    productId: line.productId ?? "",
    quantity: line.quantity,
    unitMinor: parseMoney(line.unitAmount, cartDigits),
  }));
  const resolved = resolveRewards({
    lines,
    rewards,
    percentStacking: config.percentStacking,
  });

  return {
    lineDiscounts: resolved.lineDiscounts
      .filter(({ amountMinor }) => amountMinor >= 1)
      .map(({ lineId, amountMinor }) => ({
        lineId,
        amount: formatMoney(amountMinor, cartDigits),
      })),
    orderDiscount: orderDiscountPlan(resolved.orderDiscount, cartDigits),
  };
}

// What the delivery side of the Function needs. Free shipping is a yes or a no, so
// there are no prices or currencies to read.
export interface ShippingInput {
  config: unknown;
  today: string;
  // Whether the discount may take off shipping
  classes: { shipping: boolean };
  lines: readonly { quantity: number }[];
}

// Whether the cart has earned free shipping. It never competes with the other rewards:
// one running campaign whose level gives it is enough, whatever the switches say.
export function earnsFreeShipping(input: ShippingInput): boolean {
  if (!input.classes.shipping) return false;
  const config = readConfig(input.config);
  if (!config) return false;

  const running = config.campaigns.filter((campaign) =>
    isRunningOn(campaign, input.today),
  );
  const earned = earnedRewards(
    running,
    itemsIn(input.lines),
    (reward) => reward,
  );
  // The resolver owns the rule for free shipping, so both sides of the Function
  // always agree. It needs no lines to answer this.
  return resolveRewards({
    lines: [],
    rewards: earned,
    percentStacking: config.percentStacking,
  }).freeShipping;
}
