import { renderToString } from "react-dom/server";
import { MemoryRouter } from "react-router";
import { describe, expect, it, vi } from "vitest";
import { emptyDraft } from "../utils/campaign-form";
import type { CampaignDraft } from "../utils/campaign-form";
import { CampaignFormView } from "./campaign-form";

// Server-rendered, so a crash or a missing field shows up without the Shopify admin.
// Typing, adding a level and the buttons are checked on the dev store.

const saved = {
  measure: "spend" as const,
  startDate: "2026-12-10",
  endDate: "2026-12-31",
};

const draft: CampaignDraft = {
  name: "Winter",
  measure: "spend",
  startDate: "2026-12-10",
  endDate: "2026-12-31",
  stackRewards: true,
  shareProgress: true,
  levels: [
    { threshold: "50.00", kind: "order_percent", value: "7.5", products: [] },
    { threshold: "100.00", kind: "free_shipping", value: "", products: [] },
  ],
};

function render(
  props: Partial<Parameters<typeof CampaignFormView>[0]> = {},
): string {
  return renderToString(
    <MemoryRouter>
      <CampaignFormView
        heading="Edit campaign"
        initial={draft}
        saved={saved}
        today="2026-12-15"
        currencyCode="USD"
        errors={{}}
        saving={false}
        onSave={vi.fn()}
        onPickProducts={vi.fn()}
        {...props}
      />
    </MemoryRouter>,
  );
}

describe("the campaign form", () => {
  it("shows what is saved, one block per level", () => {
    const html = render();
    expect(html).toContain("Edit campaign");
    expect(html).toContain('value="Winter"');
    expect(html).toContain('value="2026-12-10"');
    expect(html).toContain('value="2026-12-31"');
    expect(html).toContain("Level 1");
    expect(html).toContain("Level 2");
    expect(html).toContain('value="50.00"');
    expect(html).toContain('value="7.5"');
    expect(html).toContain("Amount spent, at least");
    expect(html).toContain('prefix="USD"');
    expect(html).toContain("Save");
  });

  it("offers every reward kind and every measure", () => {
    const html = render();
    for (const text of [
      "Percent off the order",
      "Amount off the order",
      "Free shipping",
      "Amount spent",
      "Number of orders",
      "Items bought",
      "Items in the cart",
    ]) {
      expect(html).toContain(text);
    }
  });

  it("asks for a percent with a % sign and for an amount with the currency", () => {
    const html = render({
      initial: {
        ...draft,
        levels: [
          {
            threshold: "50",
            kind: "order_percent",
            value: "7.5",
            products: [],
          },
          {
            threshold: "100",
            kind: "order_amount",
            value: "12.50",
            products: [],
          },
        ],
      },
      currencyCode: "EUR",
    });
    expect(html).toContain('suffix="%"');
    expect(html).toContain('prefix="EUR"');
    expect(html).toContain("Percent off");
    expect(html).toContain("Amount off");
  });

  it("shows a message next to each field that has a problem", () => {
    const html = render({
      errors: {
        name: "Enter a name",
        endDate: "Enter an end date",
        "levels.0.threshold": "Enter a whole number above 0",
        "levels.0.reward": "Percent must be from 0.01 to 100",
        "levels.1.reward": "Choose a reward",
      },
      initial: {
        ...draft,
        levels: [
          { threshold: "", kind: "order_percent", value: "150", products: [] },
          { threshold: "100", kind: "", value: "", products: [] },
        ],
      },
    });
    // The message is on the attribute of its own field, not just somewhere on the page
    expect(html).toMatch(/<s-text-field label="Name"[^>]*error="Enter a name"/);
    expect(html).toMatch(
      /<s-date-field label="End date"[^>]*error="Enter an end date"/,
    );
    expect(html).toMatch(
      /<s-text-field label="Amount spent, at least"[^>]*error="Enter an amount above 0, such as 12.50"/,
    );
    expect(html).toMatch(
      /<s-text-field label="Percent off"[^>]*error="Percent must be from 0.01 to 100"/,
    );
    expect(html).toMatch(
      /<s-select label="Reward"[^>]*value=""[^>]*error="Choose a reward"/,
    );
  });

  it("asks for a whole number, not an amount, on a count measure", () => {
    const html = render({
      errors: { "levels.0.threshold": "Enter a whole number above 0" },
      initial: { ...draft, measure: "orders" },
    });
    expect(html).toMatch(
      /<s-text-field label="Number of orders, at least"[^>]*error="Enter a whole number above 0"/,
    );
  });

  it("lists a product reward's products by name, with a way to remove each", () => {
    const html = render({
      initial: {
        ...draft,
        levels: [
          {
            threshold: "50.00",
            kind: "product_percent",
            value: "15",
            products: [
              { id: "gid://shopify/Product/1", title: "Blue mug" },
              { id: "gid://shopify/Product/2", title: "Deleted product" },
            ],
          },
        ],
      },
    });
    expect(html).toContain("Percent off chosen products");
    expect(html).toContain("Blue mug");
    expect(html).toContain("Deleted product");
    expect(html).toContain('accessibilityLabel="Remove Blue mug"');
    expect(html).toContain("Change products");
    expect(html).not.toContain("Choose products");
    // a percent for products, with its sign
    expect(html).toMatch(/<s-text-field label="Percent off"[^>]*suffix="%"/);
  });

  it("offers to choose products when a product reward has none", () => {
    const html = render({
      initial: {
        ...draft,
        levels: [
          {
            threshold: "50",
            kind: "product_amount",
            value: "2.50",
            products: [],
          },
        ],
      },
    });
    expect(html).toContain("Choose products");
    expect(html).not.toContain("Change products");
    expect(html).toMatch(/<s-text-field label="Amount off"[^>]*prefix="USD"/);
    expect(html).toContain("Taken off each unit of the chosen products.");
  });

  it("shows no product list for the other rewards", () => {
    const html = render();
    expect(html).not.toContain("Choose products");
    expect(html).not.toContain("Change products");
    expect(html).not.toContain("Taken off each unit");
  });

  it("puts a message about the products by the list, and the rest by the percent", () => {
    const level = {
      threshold: "50",
      kind: "product_percent" as const,
      value: "15",
      products: [],
    };
    const products = render({
      initial: { ...draft, levels: [level] },
      errors: { "levels.0.products": "Choose at least one product" },
    });
    expect(products).toMatch(
      /<s-text tone="critical">Choose at least one product/,
    );
    expect(products).not.toMatch(/<s-text-field[^>]*error=/);

    const percent = render({
      initial: { ...draft, levels: [{ ...level, value: "150" }] },
      errors: { "levels.0.reward": "Percent must be from 0.01 to 100" },
    });
    expect(percent).toMatch(
      /<s-text-field label="Percent off"[^>]*error="Percent must be from 0.01 to 100"/,
    );
    expect(percent).not.toContain('<s-text tone="critical">');
  });

  it("shows both problems of a product reward at once", () => {
    const html = render({
      initial: {
        ...draft,
        levels: [
          {
            threshold: "50",
            kind: "product_percent",
            value: "150",
            products: [],
          },
        ],
      },
      errors: {
        "levels.0.reward": "Percent must be from 0.01 to 100",
        "levels.0.products": "Choose at least one product",
      },
    });
    expect(html).toMatch(
      /<s-text-field label="Percent off"[^>]*error="Percent must/,
    );
    expect(html).toContain("Choose at least one product");
  });

  it("says plainly when a chosen product is no longer in the store", () => {
    const html = render({
      initial: {
        ...draft,
        levels: [
          {
            threshold: "50",
            kind: "product_percent",
            value: "15",
            products: [
              {
                id: "gid://shopify/Product/2",
                title: "Deleted product",
                deleted: true,
              },
              { id: "gid://shopify/Product/3", title: "Product 3" },
            ],
          },
        ],
      },
    });
    expect(html).toContain("it is no longer in your store");
    expect(html).toContain("Product 3");
    expect(html.match(/no longer in your store/g)).toHaveLength(1);
  });

  it("shows a message about the whole campaign above the form", () => {
    const html = render({
      errors: { form: "You can have at most 10 campaigns." },
    });
    expect(html).toContain("Could not save the campaign");
    expect(html).toContain("You can have at most 10 campaigns.");
  });

  it("shows a message when there are no levels", () => {
    expect(render({ errors: { levels: "Add at least one level" } })).toContain(
      "Add at least one level",
    );
  });

  it("warns when a started campaign changes its days or measure, not otherwise", () => {
    expect(render()).not.toContain("recalculates");
    expect(render({ initial: { ...draft, endDate: "2027-01-31" } })).toContain(
      "recalculates the progress of every customer",
    );
    expect(
      render({
        initial: { ...draft, measure: "orders" },
      }),
    ).toContain("recalculates the progress of every customer");
    // a campaign that has not started has no progress to recalculate
    expect(
      render({
        initial: { ...draft, endDate: "2027-01-31" },
        today: "2026-12-01",
      }),
    ).not.toContain("recalculates");
  });

  it("never warns on a new campaign", () => {
    const html = render({
      heading: "New campaign",
      initial: emptyDraft("2026-12-15"),
      saved: null,
    });
    expect(html).toContain("New campaign");
    expect(html).not.toContain("recalculates");
  });

  it("hides the share switch for the live measure only", () => {
    expect(render()).toContain("Count these orders toward other campaigns too");
    expect(
      render({ initial: { ...draft, measure: "cart_items" } }),
    ).not.toContain("Count these orders toward other campaigns too");
    expect(render({ initial: { ...draft, measure: "cart_items" } })).toContain(
      "Combine with other campaigns",
    );
  });

  it("labels a threshold by what is measured", () => {
    expect(render({ initial: { ...draft, measure: "orders" } })).toContain(
      "Number of orders, at least",
    );
    expect(render({ initial: { ...draft, measure: "items" } })).toContain(
      "Items bought, at least",
    );
    expect(render({ initial: { ...draft, measure: "cart_items" } })).toContain(
      "Items in the cart, at least",
    );
  });

  it("lets the last level go only when there is more than one", () => {
    expect(render()).toContain("Remove level");
    expect(
      render({ initial: { ...draft, levels: [draft.levels[0]!] } }),
    ).not.toContain("Remove level");
  });

  it("turns Add a level off at the limit", () => {
    const five = {
      ...draft,
      levels: Array.from({ length: 5 }, () => draft.levels[0]!),
    };
    expect(render({ initial: five })).toMatch(
      /<s-button[^>]*disabled[^>]*>Add a level/,
    );
    expect(render()).not.toMatch(/<s-button[^>]*disabled[^>]*>Add a level/);
  });
});
