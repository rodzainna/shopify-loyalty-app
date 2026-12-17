import { isAccessLost } from "./access-lost.server";

// A product's name by id. A string is its name; null means the shop no longer has it.
// An id missing from the record means the lookup could not tell.
export type ProductNames = Record<string, string | null>;

interface GraphqlAdmin {
  graphql: (
    query: string,
    options?: { variables?: Record<string, unknown> },
  ) => Promise<{ json: () => Promise<unknown> }>;
}

const PRODUCT_NAMES_QUERY = `#graphql
  query ProductNames($ids: [ID!]!) {
    nodes(ids: $ids) {
      ... on Product {
        id
        title
      }
    }
  }`;

// The names are cosmetic, so a slow answer is not waited for.
const LOOKUP_TIMEOUT_MS = 3_000;

// The campaign stores only product ids, so the form asks Shopify for the names. The
// names are for the merchant's eyes only: if the lookup fails the form still opens,
// with the products shown by number. A refused request is not hidden, because it means
// the app has lost its access and every other call will fail too.
export async function fetchProductNames(
  admin: GraphqlAdmin,
  ids: readonly string[],
): Promise<ProductNames> {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return {};

  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const slow = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error("Shopify took too long to answer")),
        LOOKUP_TIMEOUT_MS,
      );
    });
    const ask = async () =>
      (
        await admin.graphql(PRODUCT_NAMES_QUERY, { variables: { ids: unique } })
      ).json();
    const response = (await Promise.race([ask(), slow])) as {
      data?: { nodes?: ({ id?: unknown; title?: unknown } | null)[] };
      errors?: { message?: string }[];
    };
    const nodes = response.data?.nodes;
    if (response.errors?.length || !Array.isArray(nodes)) {
      throw new Error(
        response.errors?.map((e) => e.message).join("; ") ||
          "no products in the answer",
      );
    }

    const found = new Map<string, string>();
    for (const node of nodes) {
      if (typeof node?.id === "string" && typeof node.title === "string") {
        found.set(node.id, node.title);
      }
    }
    // Shopify answers null for an id it does not have
    return Object.fromEntries(unique.map((id) => [id, found.get(id) ?? null]));
  } catch (error) {
    if (isAccessLost(error)) throw error;
    console.warn(
      `Could not read the product names: ${error instanceof Error ? error.message : String(error)}`,
    );
    return {};
  } finally {
    clearTimeout(timer);
  }
}
