import { MAX_PRODUCTS_PER_REWARD } from "../../shared/loyalty/limits";
import type { ProductDraft } from "./campaign-form";

// The part of `shopify.resourcePicker` the form uses.
export interface ResourcePicker {
  resourcePicker: (options: {
    type: "product";
    action: "select";
    multiple: number;
    filter: { variants: false };
    selectionIds: { id: string }[];
  }) => Promise<readonly { id: string; title: string }[] | undefined>;
}

// Opens Shopify's product picker with the current products selected. It answers the
// whole new list, or null when the merchant closed the picker without choosing.
export async function pickProducts(
  shopify: ResourcePicker,
  current: readonly ProductDraft[],
): Promise<ProductDraft[] | null> {
  const picked = await shopify.resourcePicker({
    type: "product",
    action: "select",
    multiple: MAX_PRODUCTS_PER_REWARD,
    // A product, not one of its variants
    filter: { variants: false },
    // A deleted product is not in the picker to be selected
    selectionIds: current
      .filter((product) => !product.deleted)
      .map(({ id }) => ({ id })),
  });
  return picked ? picked.map(({ id, title }) => ({ id, title })) : null;
}
