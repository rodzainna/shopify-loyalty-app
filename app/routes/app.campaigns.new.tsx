import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "react-router";
import { useLoaderData } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { formContext, saveCampaignFromRequest } from "../campaign-form.server";
import { CampaignForm } from "../components/campaign-form";
import { emptyDraft } from "../utils/campaign-form";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { today, currencyCode } = await formContext(request);
  return { initial: emptyDraft(today), today, currencyCode };
};

export const action = ({ request }: ActionFunctionArgs) =>
  saveCampaignFromRequest(request, null);

export default function NewCampaign() {
  const { initial, today, currencyCode } = useLoaderData<typeof loader>();
  return (
    <CampaignForm
      heading="New campaign"
      initial={initial}
      saved={null}
      today={today}
      currencyCode={currencyCode}
    />
  );
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
