import {
  DiscountClass,
  OrderDiscountSelectionStrategy,
  ProductDiscountSelectionStrategy,
  type CartInput,
  type CartLinesDiscountsGenerateRunResult,
  type CartOperation,
} from "../generated/api";
import { planCheckout } from "../../../shared/loyalty/checkout";
import type { CheckoutPlan } from "../../../shared/loyalty/checkout";

// What the customer sees at checkout beside the discount
const MESSAGE = "Loyalty reward";

function operations(plan: CheckoutPlan): CartOperation[] {
  const result: CartOperation[] = [];

  if (plan.lineDiscounts.length > 0) {
    result.push({
      productDiscountsAdd: {
        // Each line has its own amount, and all of them apply
        candidates: plan.lineDiscounts.map(({ lineId, amount }) => ({
          message: MESSAGE,
          targets: [{ cartLine: { id: lineId } }],
          // The amount is for all the line's units together
          value: { fixedAmount: { amount, appliesToEachItem: false } },
        })),
        selectionStrategy: ProductDiscountSelectionStrategy.All,
      },
    });
  }

  const { orderDiscount } = plan;
  if (orderDiscount) {
    result.push({
      orderDiscountsAdd: {
        candidates: [
          {
            message: MESSAGE,
            targets: [{ orderSubtotal: { excludedCartLineIds: [] } }],
            value:
              "percent" in orderDiscount
                ? { percentage: { value: orderDiscount.percent } }
                : {
                    fixedAmount: { amount: orderDiscount.amount },
                  },
          },
        ],
        selectionStrategy: OrderDiscountSelectionStrategy.First,
      },
    });
  }
  return result;
}

// A failure here would break the customer's checkout, so whatever goes wrong,
// the cart is left as it is.
export function cartLinesDiscountsGenerateRun(
  input: CartInput,
): CartLinesDiscountsGenerateRunResult {
  try {
    const { lines } = input.cart;
    const { discountClasses } = input.discount;
    const plan = planCheckout({
      config: input.discount.metafield?.jsonValue,
      today: input.shop.localTime.date,
      currencyCode: lines[0]?.cost.amountPerQuantity.currencyCode ?? "",
      rate: input.presentmentCurrencyRate,
      classes: {
        order: discountClasses.includes(DiscountClass.Order),
        product: discountClasses.includes(DiscountClass.Product),
      },
      lines: lines.map((line) => ({
        id: line.id,
        quantity: line.quantity,
        productId:
          line.merchandise.__typename === "ProductVariant"
            ? line.merchandise.product.id
            : null,
        unitAmount: line.cost.amountPerQuantity.amount,
      })),
    });
    return { operations: operations(plan) };
  } catch (error) {
    console.error(
      `The loyalty discount was skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { operations: [] };
  }
}
