import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fetchProductNames } from "./product-names.server";

const ONE = "gid://shopify/Product/1";
const TWO = "gid://shopify/Product/2";

function admin(answer: unknown) {
  return { graphql: vi.fn().mockResolvedValue({ json: async () => answer }) };
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  warn.mockRestore();
});

describe("fetchProductNames", () => {
  it("answers each product's title", async () => {
    const shop = admin({
      data: {
        nodes: [
          { id: ONE, title: "Blue mug" },
          { id: TWO, title: "Red hat" },
        ],
      },
    });
    expect(await fetchProductNames(shop, [ONE, TWO])).toEqual({
      [ONE]: "Blue mug",
      [TWO]: "Red hat",
    });
  });

  it("asks once, with each id once", async () => {
    const shop = admin({ data: { nodes: [{ id: ONE, title: "Blue mug" }] } });
    await fetchProductNames(shop, [ONE, ONE, ONE]);
    expect(shop.graphql).toHaveBeenCalledTimes(1);
    expect(shop.graphql).toHaveBeenCalledWith(
      expect.stringContaining("nodes"),
      {
        variables: { ids: [ONE] },
      },
    );
  });

  it("does not ask when there is nothing to look up", async () => {
    const shop = admin({});
    expect(await fetchProductNames(shop, [])).toEqual({});
    expect(shop.graphql).not.toHaveBeenCalled();
  });

  it("answers null for a product the shop no longer has", async () => {
    // Shopify answers null in place of a missing node
    const shop = admin({
      data: { nodes: [{ id: ONE, title: "Blue mug" }, null] },
    });
    expect(await fetchProductNames(shop, [ONE, TWO])).toEqual({
      [ONE]: "Blue mug",
      [TWO]: null,
    });
  });

  it("does not pair a title with the wrong id when the order differs", async () => {
    const shop = admin({
      data: {
        nodes: [
          { id: TWO, title: "Red hat" },
          { id: ONE, title: "Blue mug" },
        ],
      },
    });
    expect(await fetchProductNames(shop, [ONE, TWO])).toEqual({
      [ONE]: "Blue mug",
      [TWO]: "Red hat",
    });
  });

  it.each([
    ["an error in the answer", { errors: [{ message: "Throttled" }] }],
    ["no products in the answer", { data: {} }],
    ["an answer that is not an object", null],
  ])(
    "answers nothing, and says so in the log, for %s",
    async (_name, answer) => {
      expect(await fetchProductNames(admin(answer), [ONE])).toEqual({});
      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining("Could not read the product names"),
      );
    },
  );

  it("answers nothing when Shopify cannot be reached", async () => {
    const shop = { graphql: vi.fn().mockRejectedValue(new Error("offline")) };
    expect(await fetchProductNames(shop, [ONE])).toEqual({});
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("offline"));
  });

  it.each([429, 500, 502, 503])(
    "answers nothing when Shopify throws a response of %i",
    async (status) => {
      const shop = {
        graphql: vi.fn().mockRejectedValue(new Response(null, { status })),
      };
      expect(await fetchProductNames(shop, [ONE])).toEqual({});
      expect(warn).toHaveBeenCalled();
    },
  );

  it.each([302, 403])(
    "does not hide a redirect or refusal of %i",
    async (status) => {
      const refused = new Response(null, { status });
      const shop = { graphql: vi.fn().mockRejectedValue(refused) };
      await expect(fetchProductNames(shop, [ONE])).rejects.toBe(refused);
    },
  );

  it("does not hide a refused request", async () => {
    const refused = new Response(null, { status: 401 });
    const shop = { graphql: vi.fn().mockRejectedValue(refused) };
    await expect(fetchProductNames(shop, [ONE])).rejects.toBe(refused);
  });

  it("does not wait for a slow answer", async () => {
    vi.useFakeTimers();
    try {
      const shop = { graphql: vi.fn().mockReturnValue(new Promise(() => {})) };
      const answer = fetchProductNames(shop, [ONE]);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await answer).toEqual({});
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("too long"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("answers at once, and leaves no timer behind, when Shopify is quick", async () => {
    vi.useFakeTimers();
    try {
      const shop = admin({ data: { nodes: [{ id: ONE, title: "Blue mug" }] } });
      expect(await fetchProductNames(shop, [ONE])).toEqual({
        [ONE]: "Blue mug",
      });
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
