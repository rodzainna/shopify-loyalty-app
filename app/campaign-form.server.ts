import { data } from "react-router";
import { localDate } from "@/shared/loyalty/dates";
import type { CampaignErrors } from "@/shared/loyalty/validation";
import { createCampaign, updateCampaign } from "./models/campaigns.server";
import { publishCampaigns } from "./publish.server";
import { authenticate } from "./shopify.server";
import { getShopInfo } from "./shop.server";
import { inputFromDraft, readDraft } from "./utils/campaign-form";
import { currencyDigits } from "./utils/campaign-labels";

// What both form pages need before they show or save a campaign.
export async function formContext(request: Request) {
  const { admin, session, redirect } = await authenticate.admin(request);
  const info = await getShopInfo(session.shop, admin);
  // The campaign's days are the shop's days, not the server's
  const today = localDate(new Date().toISOString(), info.timeZone);
  if (!today) throw new Error("Could not work out the shop's day");
  return {
    shop: session.shop,
    admin,
    redirect,
    today,
    currencyCode: info.currencyCode,
    currencyDigits: currencyDigits(info.currencyCode),
  };
}

export type FormResult = { ok: true } | { ok: false; errors: CampaignErrors };

function refusal(status: number, errors: CampaignErrors) {
  return data<FormResult>({ ok: false, errors }, { status });
}

// Saves what the form sent: a new campaign when `id` is null, else that campaign.
export async function saveCampaignFromRequest(
  request: Request,
  id: string | null,
) {
  const context = await formContext(request);
  const draft = readDraft((await request.formData()).get("draft"));
  if (!draft) {
    return refusal(400, {
      form: "The form could not be read. Reload the page and try again.",
    });
  }

  const input = inputFromDraft(draft, context.currencyDigits);
  const result =
    id === null
      ? await createCampaign(context.shop, input)
      : await updateCampaign(context.shop, id, input);

  if (result === null) {
    return refusal(404, {
      form: "That campaign was not found. It may have been archived.",
    });
  }
  if (!result.ok) return refusal(400, result.errors);
  // The campaign is saved either way. If checkout cannot be told now, the Campaigns
  // page says so, from the database, with a way to try again.
  await publishCampaigns(context.shop, context.admin);
  return { ok: true } satisfies FormResult;
}
