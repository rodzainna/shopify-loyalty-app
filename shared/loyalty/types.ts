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
  // Switch 1: the reward can combine with other campaigns' rewards.
  stackRewards: boolean;
  // Switch 2: orders counted here also count toward other campaigns.
  shareProgress: boolean;
  levels: Level[];
}

export interface ShopSettings {
  percentStacking: "add_up" | "multiply";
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
