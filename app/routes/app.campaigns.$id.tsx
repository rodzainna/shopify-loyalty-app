import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { formContext, saveCampaignFromRequest } from "../campaign-form.server";
import { CampaignForm } from "../components/campaign-form";
import { getCampaign } from "../models/campaigns.server";
import { StoredDataError } from "../models/campaign-mapper";
import {
  draftFromCampaign,
  UnsupportedRewardError,
} from "../utils/campaign-form";

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const context = await formContext(request);
  const id = params.id ?? "";

  let campaign;
  try {
    campaign = await getCampaign(context.shop, id);
  } catch (error) {
    // A campaign the app cannot read is listed as "Needs repair"; it can only be archived
    if (error instanceof StoredDataError) throw context.redirect("/app");
    throw error;
  }
  if (!campaign) throw new Response("Campaign not found", { status: 404 });

  let initial;
  try {
    initial = draftFromCampaign(campaign, context.currencyDigits);
  } catch (error) {
    if (error instanceof UnsupportedRewardError) {
      throw new Response(
        "This campaign has a reward that cannot be edited here yet.",
        { status: 422 },
      );
    }
    throw error;
  }

  return {
    initial,
    saved: {
      measure: campaign.measure,
      startDate: campaign.startDate,
      endDate: campaign.endDate,
    },
    today: context.today,
    currencyCode: context.currencyCode,
  };
};

export const action = ({ request, params }: ActionFunctionArgs) =>
  saveCampaignFromRequest(request, params.id ?? "");

export default function EditCampaign() {
  const { initial, saved, today, currencyCode } =
    useLoaderData<typeof loader>();
  return (
    <CampaignForm
      heading="Edit campaign"
      initial={initial}
      saved={saved}
      today={today}
      currencyCode={currencyCode}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
