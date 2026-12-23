import { useEffect } from "react";
import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
  ShouldRevalidateFunction,
} from "react-router";
import { data, useFetcher, useLoaderData } from "react-router";
import { useAppBridge } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { localDate } from "@/shared/loyalty/dates";
import {
  archiveCampaign,
  getSettings,
  listCampaigns,
  saveSettings,
} from "../models/campaigns.server";
import {
  discountCopies,
  discountStatus,
  isPublishPending,
  publishCampaigns,
} from "../publish.server";
import { authenticate } from "../shopify.server";
import { getShopInfo } from "../shop.server";
import { CampaignsList } from "../components/campaigns-list";
import { PercentStackingSettings } from "../components/percent-stacking-settings";
import { reportBroken } from "../models/broken-report.server";
import {
  campaignRows,
  moneyFormatter,
  resolveLocale,
} from "../utils/campaign-labels";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const shop = session.shop;

  const [list, settings, shopInfo, publishPending, discount, copies] =
    await Promise.all([
      listCampaigns(shop),
      getSettings(shop),
      getShopInfo(shop, admin),
      isPublishPending(shop),
      discountStatus(shop, admin),
      discountCopies(shop, admin),
    ]);
  // Whether a campaign is running depends on the shop's day, not the server's
  const today = localDate(new Date().toISOString(), shopInfo.timeZone);
  if (!today) throw new Error("Could not work out the shop's day");

  reportBroken(shop, list.broken);

  // Shopify puts the admin's locale in the address of the embedded app
  const locale = resolveLocale(new URL(request.url).searchParams.get("locale"));

  return {
    rows: campaignRows(
      list.campaigns,
      today,
      moneyFormatter(shopInfo.currencyCode, locale),
      locale,
    ),
    // Only what the page needs; the reason stays in the server log
    broken: list.broken.map(({ id, name }) => ({ id, name })),
    settings,
    // A change is saved but has not reached checkout
    publishPending,
    // What the merchant has done to the discount itself; null when all is well
    discountProblem: discount === "active" ? null : discount,
    // How many discounts of this app the shop has, when that is more than one
    appDiscountCount: copies > 1 ? copies : null,
  };
};

type ActionResult =
  | { intent: string; ok: true }
  | { intent: string; ok: false; errors: Record<string, string> };

function failure(intent: string, status: number, message: string) {
  return data<ActionResult>(
    { intent, ok: false, errors: { form: message } },
    { status },
  );
}

export const action = async ({ request }: ActionFunctionArgs) => {
  const { admin, session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "archive") {
    const id = form.get("id");
    if (typeof id !== "string" || id === "") {
      return failure("archive", 400, "Choose a campaign to archive");
    }
    const archived = await archiveCampaign(session.shop, id);
    // A publish that fails is not an error here: the page shows it from the database
    if (archived) await publishCampaigns(session.shop, admin);
    return archived
      ? ({ intent: "archive", ok: true } satisfies ActionResult)
      : failure(
          "archive",
          404,
          "That campaign was not found. It may already be archived.",
        );
  }

  if (intent === "settings") {
    const mode = form.get("percentStacking");
    const result = await saveSettings(session.shop, {
      percentStacking: typeof mode === "string" ? mode : "",
    });
    if (result.ok) await publishCampaigns(session.shop, admin);
    return result.ok
      ? ({ intent: "settings", ok: true } satisfies ActionResult)
      : data<ActionResult>(
          { intent: "settings", ok: false, errors: result.errors },
          { status: 400 },
        );
  }

  if (intent === "publish") {
    // Only the "Publish again" button sends `repair`: "Try again" must not switch back
    // on a discount the merchant switched off on purpose
    const published = await publishCampaigns(session.shop, admin, {
      repair: form.get("repair") === "yes",
    });
    return published.ok
      ? ({ intent: "publish", ok: true } satisfies ActionResult)
      : failure("publish", 502, "Checkout could not be updated");
  }

  return failure("unknown", 400, "Unknown action");
};

// React Router skips reloading after an answer of 400 or higher. Archiving a campaign
// that is already gone answers 404, and the list must still reload to drop its row.
export const shouldRevalidate: ShouldRevalidateFunction = () => true;

// What to tell the merchant when the discount itself is not applying the campaigns
const DISCOUNT_PROBLEMS = {
  missing: {
    heading: "The checkout discount was deleted",
    text: "Customers get no rewards at checkout until it is created again.",
  },
  off: {
    heading: "The checkout discount is switched off",
    text: "The “Loyalty rewards” discount was switched off or has ended, so customers get no rewards at checkout.",
  },
  scheduled: {
    heading: "The checkout discount has not started",
    text: "The “Loyalty rewards” discount is set to start later, so customers get no rewards at checkout until then.",
  },
} as const;

export default function Campaigns() {
  const {
    rows,
    broken,
    settings,
    publishPending,
    discountProblem,
    appDiscountCount,
  } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const archiver = useFetcher<typeof action>();
  const settingsSaver = useFetcher<typeof action>();
  const publisher = useFetcher<typeof action>();

  useEffect(() => {
    if (!publisher.data) return;
    if (publisher.data.ok) shopify.toast.show("Checkout updated");
    else {
      shopify.toast.show("Checkout could not be updated. Try again soon.", {
        isError: true,
      });
    }
  }, [publisher.data, shopify]);

  useEffect(() => {
    if (archiver.data?.ok) shopify.toast.show("Campaign archived");
  }, [archiver.data, shopify]);

  useEffect(() => {
    if (settingsSaver.data?.ok) shopify.toast.show("Settings saved");
  }, [settingsSaver.data, shopify]);

  // The dialogs are off while an archive runs, so a second click cannot cancel it
  const archive = (id: string) =>
    archiver.submit({ intent: "archive", id }, { method: "post" });

  const archiveError =
    archiver.data && !archiver.data.ok ? archiver.data.errors.form : undefined;
  const settingsError =
    settingsSaver.data && !settingsSaver.data.ok
      ? (settingsSaver.data.errors.percentStacking ??
        settingsSaver.data.errors.form)
      : undefined;

  return (
    <s-page heading="Campaigns">
      {discountProblem && (
        <s-banner
          tone="warning"
          heading={DISCOUNT_PROBLEMS[discountProblem].heading}
        >
          {DISCOUNT_PROBLEMS[discountProblem].text}
          <s-button
            slot="secondary-actions"
            loading={publisher.state !== "idle"}
            onClick={() =>
              publisher.submit(
                { intent: "publish", repair: "yes" },
                { method: "post" },
              )
            }
          >
            Publish again
          </s-button>
        </s-banner>
      )}
      {!discountProblem && publishPending && (
        <s-banner tone="warning" heading="Checkout is not up to date">
          Your changes are saved, but customers will not get them at checkout
          until the update goes through.
          <s-button
            slot="secondary-actions"
            loading={publisher.state !== "idle"}
            onClick={() =>
              publisher.submit({ intent: "publish" }, { method: "post" })
            }
          >
            Try again
          </s-button>
        </s-banner>
      )}
      {!discountProblem && !publishPending && appDiscountCount !== null && (
        <s-banner
          tone="warning"
          heading="There is more than one Loyalty rewards discount"
        >
          Shopify has {appDiscountCount} discounts from this app, and only one
          of them is kept up to date. The others can give customers a reward
          twice. Delete all but one on the Discounts page, and keep one that is
          switched on. If you delete the one this app uses, press Publish again
          afterwards.
          <s-button slot="secondary-actions" href="shopify://admin/discounts">
            Open Discounts
          </s-button>
        </s-banner>
      )}
      {archiveError && (
        <s-banner tone="critical" heading="Could not archive the campaign">
          {archiveError}
        </s-banner>
      )}
      <CampaignsList
        rows={rows}
        broken={broken}
        busy={archiver.state !== "idle"}
        onArchive={archive}
      />
      <PercentStackingSettings
        // A new saved value starts the choice afresh, so a change made elsewhere
        // is not overwritten by a choice picked earlier
        key={settings.percentStacking}
        saved={settings.percentStacking}
        saving={settingsSaver.state !== "idle"}
        error={settingsError}
        onSave={(percentStacking) =>
          settingsSaver.submit(
            { intent: "settings", percentStacking },
            { method: "post" },
          )
        }
      />
    </s-page>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
