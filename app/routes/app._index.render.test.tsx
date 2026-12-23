import { renderToString } from "react-dom/server";
import { createRoutesStub } from "react-router";
import { describe, expect, it, vi } from "vitest";
import type { CampaignRow } from "../utils/campaign-labels";
import { CampaignsList } from "../components/campaigns-list";
import Campaigns from "./app._index";

// Renders the page on the server with sample loader data, so a crash or a missing
// piece of text shows up without the Shopify admin. The browser-only parts (modal
// opening, toasts) are checked on the dev store.

vi.mock("../shopify.server", () => ({ authenticate: { admin: vi.fn() } }));
vi.mock("../shop.server", () => ({ getShopInfo: vi.fn() }));
vi.mock("../models/campaigns.server", () => ({}));
vi.mock("../publish.server", () => ({}));
vi.mock("@shopify/app-bridge-react", () => ({
  useAppBridge: () => ({ toast: { show: vi.fn() } }),
}));

const row: CampaignRow = {
  id: "c1",
  name: "Winter",
  measure: "Amount spent",
  window: "Dec 10, 2026 – Dec 31, 2026",
  status: "running",
  levels: "2 levels · top reward: Free shipping",
};

function render(loaderData: {
  rows: CampaignRow[];
  broken: { id: string; name: string }[];
  settings: { percentStacking: "add_up" | "multiply" };
  publishPending?: boolean;
  discountProblem?: "missing" | "off" | "scheduled" | null;
  appDiscountCount?: number | null;
}) {
  const Stub = createRoutesStub([{ path: "/", Component: Campaigns }]);
  return renderToString(
    <Stub
      initialEntries={["/"]}
      hydrationData={{
        loaderData: {
          "0": {
            publishPending: false,
            discountProblem: null,
            appDiscountCount: null,
            ...loaderData,
          },
        },
      }}
    />,
  );
}

const settings = { percentStacking: "add_up" as const };

describe("the Campaigns page", () => {
  it("warns, with a way to try again, when a change has not reached checkout", () => {
    const html = render({
      rows: [row],
      broken: [],
      settings,
      publishPending: true,
    });
    expect(html).toContain("Checkout is not up to date");
    expect(html).toContain("Try again");
  });

  it("says nothing about checkout when everything has reached it", () => {
    const html = render({ rows: [row], broken: [], settings });
    expect(html).not.toContain("Checkout is not up to date");
    expect(html).not.toContain("Try again");
  });

  it.each([
    ["missing", "The checkout discount was deleted"],
    ["off", "The checkout discount is switched off"],
    ["scheduled", "The checkout discount has not started"],
  ] as const)(
    "warns, with a way to publish again, when the discount is %s",
    (discountProblem, heading) => {
      const html = render({
        rows: [row],
        broken: [],
        settings,
        discountProblem,
      });
      expect(html).toContain(heading);
      expect(html).toContain("Publish again");
    },
  );

  it("shows only the discount warning when a change is behind as well", () => {
    const html = render({
      rows: [row],
      broken: [],
      settings,
      publishPending: true,
      discountProblem: "off",
    });
    expect(html).toContain("The checkout discount is switched off");
    expect(html).not.toContain("Checkout is not up to date");
  });

  it("does not warn about the discount when all is well", () => {
    const html = render({ rows: [row], broken: [], settings });
    expect(html).not.toContain("Publish again");
    expect(html).not.toContain("The checkout discount");
  });

  it("warns, with a link to the Discounts page, when there are several discounts", () => {
    const html = render({
      rows: [row],
      broken: [],
      settings,
      appDiscountCount: 2,
    });
    expect(html).toContain("There is more than one Loyalty rewards discount");
    // The server render puts comment marks around the number
    expect(html).toMatch(/Shopify has (<!-- -->)?2(<!-- -->)? discounts/);
    expect(html).toContain("Open Discounts");
    expect(html).toContain('href="shopify://admin/discounts"');
    expect(html).toContain("keep one that is switched on");
  });

  it("does not warn about copies when there is one", () => {
    const html = render({ rows: [row], broken: [], settings });
    expect(html).not.toContain("There is more than one");
    expect(html).not.toContain("Open Discounts");
  });

  it("shows the discount problem, not the copies, when both are true", () => {
    const html = render({
      rows: [row],
      broken: [],
      settings,
      discountProblem: "off",
      appDiscountCount: 2,
    });
    expect(html).toContain("The checkout discount is switched off");
    expect(html).not.toContain("There is more than one");
  });

  it("shows the unpublished change, not the copies, when both are true", () => {
    const html = render({
      rows: [row],
      broken: [],
      settings,
      publishPending: true,
      appDiscountCount: 2,
    });
    expect(html).toContain("Checkout is not up to date");
    expect(html).not.toContain("There is more than one");
  });

  it("shows a table row for each campaign", () => {
    const html = render({
      rows: [row, { ...row, id: "c2", name: "Spring", status: "ended" }],
      broken: [],
      settings,
    });
    expect(html).toContain("Winter");
    expect(html).toContain("Spring");
    expect(html).toContain("Amount spent");
    expect(html).toContain("Dec 10, 2026 – Dec 31, 2026");
    expect(html).toContain("2 levels · top reward: Free shipping");
    expect(html).toContain("Running");
    expect(html).toContain("Ended");
    expect(html).not.toContain("No campaigns yet");
  });

  it("explains an empty list, without naming a currency", () => {
    const html = render({ rows: [], broken: [], settings });
    expect(html).toContain("No campaigns yet");
    expect(html).not.toContain("$");
    expect(html).not.toContain("<s-table");
  });

  it("links to the new campaign form from the page and the empty list", () => {
    const withRows = render({ rows: [row], broken: [], settings });
    expect(withRows).toMatch(
      /<s-button[^>]*slot="primary-action"[^>]*href="\/app\/campaigns\/new"[^>]*>Create campaign/,
    );
    const empty = render({ rows: [], broken: [], settings });
    expect(empty.match(/href="\/app\/campaigns\/new"/g)).toHaveLength(2);
  });

  it("links each campaign to its edit form, but not a broken one", () => {
    const html = render({
      rows: [row],
      broken: [{ id: "bad", name: "Old" }],
      settings,
    });
    expect(html).toContain('href="/app/campaigns/c1"');
    expect(html).toContain('accessibilityLabel="Edit Winter"');
    expect(html).not.toContain('href="/app/campaigns/bad"');
  });

  it("marks a broken campaign as needing repair, and can archive it", () => {
    const html = render({
      rows: [],
      broken: [{ id: "b1", name: "Old one" }],
      settings,
    });
    expect(html).toContain("Old one");
    expect(html).toContain("Needs repair");
    expect(html).toContain('id="archive-b1"');
  });

  it("explains broken campaigns once, above the table", () => {
    const html = render({
      rows: [row],
      broken: [
        { id: "b1", name: "Old one" },
        { id: "b2", name: "Older" },
      ],
      settings,
    });
    expect(html.match(/cannot read/g)).toHaveLength(1);
    expect(html.indexOf("cannot read")).toBeLessThan(html.indexOf("<s-table"));
  });

  it("does not show the repair message when nothing is broken", () => {
    expect(render({ rows: [row], broken: [], settings })).not.toContain(
      "cannot read",
    );
  });

  it("keeps Save off until the choice differs from the saved one", () => {
    const html = render({ rows: [], broken: [], settings });
    expect(html).toMatch(/<s-button[^>]*disabled[^>]*>Save<\/s-button>/);
  });

  it("has a confirm dialog for every campaign, named after it", () => {
    const html = render({
      rows: [row],
      broken: [{ id: "b1", name: "Old one" }],
      settings,
    });
    expect(html).toContain('id="archive-c1"');
    expect(html).toContain("Archive Winter?");
    expect(html).toContain("Archive Old one?");
  });

  it("names the campaign on each Archive button, for screen readers", () => {
    const html = render({
      rows: [row],
      broken: [{ id: "b1", name: "Old one" }],
      settings,
    });
    expect(html).toMatch(/<s-button[^>]*accessibilityLabel="Archive Winter"/i);
    expect(html).toMatch(/<s-button[^>]*accessibilityLabel="Archive Old one"/i);
  });

  it("says only what archiving does", () => {
    const html = render({ rows: [row], broken: [], settings });
    expect(html).toContain("stops giving rewards");
    expect(html).not.toContain("keep nothing");
  });

  it("offers both percent stacking modes and marks the saved one", () => {
    const html = render({
      rows: [],
      broken: [],
      settings: { percentStacking: "multiply" },
    });
    expect(html).toContain("Add up");
    expect(html).toContain("Multiply");
    expect(html).toMatch(/<s-choice[^>]*value="multiply"[^>]*selected/);
    expect(html).not.toMatch(/<s-choice[^>]*value="add_up"[^>]*selected/);
  });
});

describe("the archive dialogs", () => {
  const list = (busy: boolean) =>
    renderToString(
      <CampaignsList
        rows={[row]}
        broken={[]}
        busy={busy}
        onArchive={() => {}}
      />,
    );
  // The dialog's confirm button, not the page's "Create campaign"
  const primary =
    /<s-button[^>]*slot="primary-action"[^>]*command="--hide"[^>]*>/;

  it("can be confirmed when no archive is running", () => {
    expect(list(false).match(primary)?.[0]).not.toContain("disabled");
  });

  it("cannot be confirmed while another archive is running", () => {
    expect(list(true).match(primary)?.[0]).toContain("disabled");
  });
});
