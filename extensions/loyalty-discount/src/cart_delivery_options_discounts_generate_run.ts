import {
  DeliveryDiscountSelectionStrategy,
  DiscountClass,
  type CartDeliveryOptionsDiscountsGenerateRunResult,
  type DeliveryInput,
} from "../generated/api";
import { earnsFreeShipping } from "@/shared/loyalty/checkout";
import { MESSAGE } from "./message";

// A failure here would break the customer's checkout, so whatever goes wrong,
// the shipping prices are left as they are.
export function cartDeliveryOptionsDiscountsGenerateRun(
  input: DeliveryInput,
): CartDeliveryOptionsDiscountsGenerateRunResult {
  try {
    const free = earnsFreeShipping({
      config: input.discount.metafield?.jsonValue,
      today: input.shop.localTime.date,
      classes: {
        shipping: input.discount.discountClasses.includes(
          DiscountClass.Shipping,
        ),
      },
      lines: input.cart.lines,
    });
    const { deliveryGroups } = input.cart;
    if (!free || deliveryGroups.length === 0) return { operations: [] };

    return {
      operations: [
        {
          deliveryDiscountsAdd: {
            // The whole delivery group is the target, so no single rate is picked out
            candidates: deliveryGroups.map(({ id }) => ({
              message: MESSAGE,
              targets: [{ deliveryGroup: { id } }],
              value: { percentage: { value: "100" } },
            })),
            selectionStrategy: DeliveryDiscountSelectionStrategy.All,
          },
        },
      ],
    };
  } catch (error) {
    console.error(
      `The loyalty shipping discount was skipped: ${error instanceof Error ? error.message : String(error)}`,
    );
    return { operations: [] };
  }
}
