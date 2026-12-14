import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Not guarded by `session`: Shopify refuses to refresh an uninstalled app's expired
  // token, so `authenticate.webhook` returns none although the rows are still there.
  await db.session.deleteMany({ where: { shop } });

  return new Response();
};
