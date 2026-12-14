import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { payload, topic, shop } = await authenticate.webhook(request);
  console.log(`Received ${topic} webhook for ${shop}`);

  const current = payload.current as string[];
  // Matched by shop: `session` can be missing, and `update` throws if the row is already gone.
  await db.session.updateMany({
    where: { shop, isOnline: false },
    data: { scope: current.toString() },
  });
  return new Response();
};
