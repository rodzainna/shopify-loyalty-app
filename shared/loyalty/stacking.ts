import { MAX_PERCENT } from "./limits";
import { compareText } from "./text";
import type {
  CartLine,
  EarnedReward,
  LineDiscount,
  OrderDiscount,
  ResolvedRewards,
  ShopSettings,
} from "./types";

type PercentStacking = ShopSettings["percentStacking"];

// The cart as the maths sees it: only usable lines, and what they add up to.
interface Cart {
  lines: readonly CartLine[];
  subtotalMinor: number;
}

// What a set of rewards takes off a cart.
interface Outcome {
  lineDiscounts: LineDiscount[];
  orderDiscount: OrderDiscount | null;
  savingsMinor: number;
  // Campaigns whose reward took part in a discount.
  usedCampaignIds: string[];
}

// A reward that saves something, with what it saves on its own.
interface Contender {
  reward: EarnedReward;
  alone: Outcome;
}

// Works out what a customer's earned rewards take off a cart. Pure, whole minor
// units, and the same answer whatever order the rewards arrive in.
// Rewards come one per campaign (the highest level reached), already converted to
// the cart's currency. Free shipping always applies, even when its campaign has
// combining off, and never competes. Among the rest, the best single exclusive
// reward must save strictly more than all the combinable ones together to win; a
// tie goes to the combinable side.
export function resolveRewards(input: {
  lines: readonly CartLine[];
  rewards: readonly EarnedReward[];
  percentStacking: PercentStacking;
}): ResolvedRewards {
  const { percentStacking } = input;
  const cart = buildCart(input.lines);
  const rewards = onePerCampaign(input.rewards);

  const shippingIds = rewards
    .filter((r) => r.reward.kind === "free_shipping")
    .map((r) => r.campaignId);
  // Only rewards that save something on their own take part in the contest.
  const contenders: Contender[] = [];
  for (const reward of rewards) {
    if (reward.reward.kind === "free_shipping") continue;
    const alone = applyRewards(cart, [reward], percentStacking);
    if (alone.savingsMinor > 0) contenders.push({ reward, alone });
  }

  const combinable = contenders.filter((c) => c.reward.stackRewards);
  const combined = applyRewards(
    cart,
    combinable.map((c) => c.reward),
    percentStacking,
  );
  const exclusives = contenders.filter((c) => !c.reward.stackRewards);
  const best = bestOf(exclusives);

  const exclusive =
    best && best.alone.savingsMinor > combined.savingsMinor ? best : undefined;
  const winner = exclusive ? exclusive.alone : combined;
  const losers = exclusive
    ? contenders.filter((c) => c !== exclusive)
    : exclusives;

  return {
    lineDiscounts: winner.lineDiscounts,
    orderDiscount: winner.orderDiscount,
    freeShipping: shippingIds.length > 0,
    applied: uniqueSorted([...winner.usedCampaignIds, ...shippingIds]),
    dropped: uniqueSorted(losers.map((c) => c.reward.campaignId)),
  };
}

// One reward per campaign, sorted by campaign id. Intake sends exactly one. If a
// caller sends two for the same campaign, one is kept, and which one is arbitrary
// but never depends on their order: a tie on the id is broken by the reward's text.
function onePerCampaign(rewards: readonly EarnedReward[]): EarnedReward[] {
  const content = (r: EarnedReward) =>
    JSON.stringify([r.stackRewards, r.reward]);
  const sorted = [...rewards].sort(
    (a, b) =>
      compareText(a.campaignId, b.campaignId) ||
      compareText(content(a), content(b)),
  );
  return sorted.filter(
    (reward, index) => reward.campaignId !== sorted[index - 1]?.campaignId,
  );
}

// The exclusive reward that saves most. The rewards come sorted by campaign id and
// only a strictly larger saving replaces the best so far, so a tie goes to the
// lowest id.
function bestOf(contenders: readonly Contender[]): Contender | undefined {
  let best: Contender | undefined;
  for (const contender of contenders) {
    if (!best || contender.alone.savingsMinor > best.alone.savingsMinor) {
      best = contender;
    }
  }
  return best;
}

// Takes the product rewards off each line first, then the order rewards off what
// is left.
function applyRewards(
  cart: Cart,
  rewards: readonly EarnedReward[],
  percentStacking: PercentStacking,
): Outcome {
  const lineDiscounts: LineDiscount[] = [];
  for (const line of cart.lines) {
    const discount = discountLine(line, rewards, percentStacking);
    if (discount) lineDiscounts.push(discount);
  }
  const lineSavings = lineDiscounts.reduce((sum, d) => sum + d.amountMinor, 0);

  const order = discountOrder(
    cart.subtotalMinor - lineSavings,
    rewards,
    percentStacking,
  );
  return {
    lineDiscounts,
    orderDiscount: order.discount,
    savingsMinor: lineSavings + order.savingsMinor,
    usedCampaignIds: [
      ...lineDiscounts.flatMap((d) => d.campaignIds),
      ...order.campaignIds,
    ],
  };
}

// Everything the product rewards take off one line, all units together: the
// percents combine and come off the line total, then the fixed amounts (per unit)
// come off, and the line never goes below zero.
function discountLine(
  line: CartLine,
  rewards: readonly EarnedReward[],
  percentStacking: PercentStacking,
): LineDiscount | undefined {
  const percents: number[] = [];
  let fixedPerUnit = 0;
  const campaignIds: string[] = [];
  for (const { campaignId, reward } of rewards) {
    if (reward.kind !== "product_percent" && reward.kind !== "product_amount") {
      continue;
    }
    if (!reward.productIds.includes(line.productId)) continue;
    if (reward.kind === "product_percent") {
      const percent = usablePercent(reward.percent);
      if (percent === 0) continue;
      percents.push(percent);
    } else {
      const amount = usableAmount(reward.amountMinor);
      if (amount === 0) continue;
      fixedPerUnit += amount;
    }
    campaignIds.push(campaignId);
  }

  const lineTotal = line.quantity * line.unitMinor;
  const amountMinor = Math.min(
    lineTotal,
    percentOf(lineTotal, combinePercents(percents, percentStacking)) +
      fixedPerUnit * line.quantity,
  );
  return amountMinor > 0
    ? { lineId: line.id, amountMinor, campaignIds }
    : undefined;
}

// The order rewards off what the product rewards left: the percent first, then the
// fixed amounts. Shopify takes one order discount, so with a fixed amount involved
// the result is a single amount; otherwise it stays a percent.
function discountOrder(
  remainderMinor: number,
  rewards: readonly EarnedReward[],
  percentStacking: PercentStacking,
): {
  discount: OrderDiscount | null;
  savingsMinor: number;
  campaignIds: string[];
} {
  const percents: number[] = [];
  let fixed = 0;
  const campaignIds: string[] = [];
  for (const { campaignId, reward } of rewards) {
    if (reward.kind === "order_percent") {
      const percent = usablePercent(reward.percent);
      if (percent === 0) continue;
      percents.push(percent);
    } else if (reward.kind === "order_amount") {
      const amount = usableAmount(reward.amountMinor);
      if (amount === 0) continue;
      fixed += amount;
    } else {
      continue;
    }
    campaignIds.push(campaignId);
  }

  const percent = combinePercents(percents, percentStacking);
  const percentAmount = percentOf(remainderMinor, percent);
  const none = { discount: null, savingsMinor: 0, campaignIds: [] };

  if (fixed > 0) {
    const amountMinor =
      percentAmount + Math.min(fixed, remainderMinor - percentAmount);
    return amountMinor > 0
      ? {
          discount: { kind: "amount", amountMinor },
          savingsMinor: amountMinor,
          campaignIds,
        }
      : none;
  }
  return percentAmount > 0
    ? {
        discount: { kind: "percent", percent },
        savingsMinor: percentAmount,
        campaignIds,
      }
    : none;
}

// Add up (capped at 100%), or multiply what is left after each percent. Percents
// are sorted first so the floating-point product never depends on input order.
function combinePercents(
  percents: readonly number[],
  percentStacking: PercentStacking,
): number {
  if (percentStacking === "add_up") {
    return Math.min(
      MAX_PERCENT,
      percents.reduce((sum, p) => sum + p, 0),
    );
  }
  const left = [...percents]
    .sort((a, b) => a - b)
    .reduce((product, p) => product * (1 - p / MAX_PERCENT), 1);
  // Round the discount half up, like every other amount. The tiny extra stops
  // floating-point noise from turning an exact half into a round down. Floats
  // cannot tell a half from a hair under it past about three stacked percents,
  // so beyond that the result can be 0.01% (one hundredth) too high at most.
  return Math.floor(MAX_PERCENT - left * MAX_PERCENT + 0.5 + 1e-9);
}

// Whole minor units, rounded half up. The product stays an exact integer because
// buildCart refuses carts whose total is too big for that.
function percentOf(amountMinor: number, percent: number): number {
  return Math.floor((amountMinor * percent + MAX_PERCENT / 2) / MAX_PERCENT);
}

// Intake validates rewards; this only keeps a bad one from doing harm.
function usablePercent(percent: number): number {
  return Number.isInteger(percent) && percent >= 1
    ? Math.min(percent, MAX_PERCENT)
    : 0;
}

function usableAmount(amountMinor: number): number {
  return Number.isInteger(amountMinor) && amountMinor >= 1 ? amountMinor : 0;
}

// Keeps the lines that can be priced. Beyond a total where the percent maths would
// stop being exact, the cart is treated as empty: no discount rather than a wrong
// one. No real cart comes near it.
function buildCart(lines: readonly CartLine[]): Cart {
  const usable = lines.filter(
    (line) =>
      Number.isInteger(line.quantity) &&
      line.quantity >= 1 &&
      Number.isInteger(line.unitMinor) &&
      line.unitMinor >= 1,
  );
  const subtotalMinor = usable.reduce(
    (sum, line) => sum + line.quantity * line.unitMinor,
    0,
  );
  return Number.isSafeInteger(subtotalMinor * MAX_PERCENT + MAX_PERCENT)
    ? { lines: usable, subtotalMinor }
    : { lines: [], subtotalMinor: 0 };
}

function uniqueSorted(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort(compareText);
}
