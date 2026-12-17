// What a customer is measured on. The first three count orders in the campaign's
// window; cart_items counts the items in the cart at checkout (no history).
export const MEASURES = ["spend", "orders", "items", "cart_items"] as const;
export type Measure = (typeof MEASURES)[number];

// Percentages are whole hundredths of a percent (750 is 7.5%), money is whole
// minor units of the shop currency (cents), so there is no float rounding.
export type Reward =
  | { kind: "order_percent"; percent: number }
  | { kind: "order_amount"; amountMinor: number }
  | { kind: "product_percent"; percent: number; productIds: string[] }
  | { kind: "product_amount"; amountMinor: number; productIds: string[] }
  | { kind: "free_shipping" };

// The threshold is "at least": spend in minor units, otherwise a count.
export interface Level {
  threshold: number;
  reward: Reward;
}

export interface CampaignInput {
  name: string;
  measure: Measure;
  // Whole days in the shop's timezone, as YYYY-MM-DD. The end day is included.
  startDate: string;
  endDate: string;
  // Switch 1: the reward can combine with other campaigns' rewards. Free shipping
  // always combines, whatever this says.
  stackRewards: boolean;
  // Switch 2: orders counted here also count toward other campaigns.
  shareProgress: boolean;
  levels: Level[];
}

export const PERCENT_STACKINGS = ["add_up", "multiply"] as const;

export interface ShopSettings {
  percentStacking: (typeof PERCENT_STACKINGS)[number];
}

// A saved campaign: one row per campaign, whose revision goes up whenever the
// window or measure changes, so progress worked out under old rules can be told apart.
export interface Campaign extends CampaignInput {
  id: string;
  revision: number;
  // ISO instant. Breaks a tie when two campaigns start on the same day.
  createdAt: string;
}

export interface RefundRecord {
  spendMinor: number;
  items: number;
}

// One paid order as we store it. Spend is the item subtotal after discounts,
// without shipping, tax, tips or gift cards; items skip gift cards too.
// The campaign day comes from processedAt (when it was placed), not paidAt.
export interface OrderRecord {
  orderId: string;
  // ISO instants. The paid fields are null until the paid event arrives.
  processedAt: string;
  paidAt: string | null;
  cancelledAt: string | null;
  spendMinor: number;
  items: number;
  refunds: RefundRecord[];
}

export interface CampaignProgress {
  campaignId: string;
  revision: number;
  // Minor units for spend, otherwise a count
  value: number;
}

// One cart line, priced in the cart's currency (minor units, per unit). The id is
// unique in the cart (Shopify's cart line ids are), because discounts are keyed by it.
export interface CartLine {
  id: string;
  productId: string;
  quantity: number;
  unitMinor: number;
}

// The reward a customer has earned in one campaign (its highest level), with
// amounts already converted to the cart's currency.
export interface EarnedReward {
  campaignId: string;
  // Switch 1 of the campaign.
  stackRewards: boolean;
  reward: Reward;
}

// Everything taken off one cart line, all units together.
export interface LineDiscount {
  lineId: string;
  amountMinor: number;
  campaignIds: string[];
}

// Shopify takes one order discount: a percent, or one fixed amount. The percent
// is in hundredths of a percent (1000 is 10%); percentToDecimal gives Shopify's form.
// It applies to the cart after the line discounts, and the savings the resolver
// compares assume that; Shopify's own rounding may differ by a minor unit.
export type OrderDiscount =
  | { kind: "percent"; percent: number }
  | { kind: "amount"; amountMinor: number };

export interface ResolvedRewards {
  lineDiscounts: LineDiscount[];
  orderDiscount: OrderDiscount | null;
  freeShipping: boolean;
  // applied: campaigns that took part in a discount (plus free shipping), even if
  // a cap used up their share. dropped: campaigns that would have saved something
  // alone but lost the exclusive contest. A combinable reward with nothing left to
  // discount is in neither. Both are sorted, without repeats.
  applied: string[];
  dropped: string[];
}
