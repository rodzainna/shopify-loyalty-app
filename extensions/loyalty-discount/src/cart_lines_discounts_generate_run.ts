import {
  DiscountClass,
  OrderDiscountSelectionStrategy,
  type CartInput,
  type CartLinesDiscountsGenerateRunResult,
} from "../generated/api";
import { highestLevelReached } from "../../../shared/loyalty/levels";
import { percentToDecimal } from "../../../shared/loyalty/percent";
import type { Level } from "../../../shared/loyalty/types";

// Stand-in until the Function reads real campaigns: one level, 10% off a cart
// with at least one line (lines, not items: real campaigns will count quantity).
// It proves the Function can use the shared code.
const TEST_LEVELS: Level[] = [
  { threshold: 1, reward: { kind: "order_percent", percent: 1000 } },
];

export function cartLinesDiscountsGenerateRun(
  input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  const level = highestLevelReached(TEST_LEVELS, input.cart.lines.length);
  if (
    !level ||
    level.reward.kind !== "order_percent" ||
    !input.discount.discountClasses.includes(DiscountClass.Order)
  ) {
    return { operations: [] };
  }
  const percent = percentToDecimal(level.reward.percent);

  return {
    operations: [
      {
        orderDiscountsAdd: {
          candidates: [
            {
              message: `${percent}% OFF ORDER`,
              targets: [{ orderSubtotal: { excludedCartLineIds: [] } }],
              // The schema's Decimal is a string
              value: { percentage: { value: percent } },
            },
          ],
          selectionStrategy: OrderDiscountSelectionStrategy.First,
        },
      },
    ],
  };
}
