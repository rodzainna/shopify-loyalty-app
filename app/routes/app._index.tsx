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
import { localDate } from "../../shared/loyalty/dates";
import {
  archiveCampaign,
  getSettings,
  listCampaigns,
  saveSettings,
} from "../models/campaigns.server";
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

  const [list, settings, shopInfo] = await Promise.all([
    listCampaigns(shop),
    getSettings(shop),
    getShopInfo(shop, admin),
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
  const { session } = await authenticate.admin(request);
  const form = await request.formData();
  const intent = form.get("intent");

  if (intent === "archive") {
    const id = form.get("id");
    if (typeof id !== "string" || id === "") {
      return failure("archive", 400, "Choose a campaign to archive");
    }
    const archived = await archiveCampaign(session.shop, id);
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
    return result.ok
      ? ({ intent: "settings", ok: true } satisfies ActionResult)
      : data<ActionResult>(
          { intent: "settings", ok: false, errors: result.errors },
          { status: 400 },
        );
  }

  return failure("unknown", 400, "Unknown action");
};

// React Router skips reloading after an answer of 400 or higher. Archiving a campaign
// that is already gone answers 404, and the list must still reload to drop its row.
export const shouldRevalidate: ShouldRevalidateFunction = () => true;

export default function Campaigns() {
  const { rows, broken, settings } = useLoaderData<typeof loader>();
  const shopify = useAppBridge();
  const archiver = useFetcher<typeof action>();
  const settingsSaver = useFetcher<typeof action>();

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
