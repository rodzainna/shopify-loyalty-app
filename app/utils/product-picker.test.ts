import { describe, expect, it, vi } from "vitest";
import { pickProducts } from "./product-picker";

const mug = { id: "gid://shopify/Product/1", title: "Blue mug" };
const hat = { id: "gid://shopify/Product/2", title: "Red hat" };

describe("pickProducts", () => {
  it("opens the picker for products, up to 20, with the current ones selected", async () => {
    const resourcePicker = vi.fn().mockResolvedValue([mug]);
    await pickProducts({ resourcePicker }, [mug, hat]);
    expect(resourcePicker).toHaveBeenCalledWith({
      type: "product",
      action: "select",
      multiple: 20,
      filter: { variants: false },
      selectionIds: [{ id: mug.id }, { id: hat.id }],
    });
  });

  it("does not ask the picker to select a deleted product", async () => {
    const resourcePicker = vi.fn().mockResolvedValue([mug]);
    await pickProducts({ resourcePicker }, [
      mug,
      {
        id: "gid://shopify/Product/9",
        title: "Deleted product 9",
        deleted: true,
      },
    ]);
    expect(resourcePicker).toHaveBeenCalledWith(
      expect.objectContaining({ selectionIds: [{ id: mug.id }] }),
    );
  });

  it("answers the chosen products, keeping only their id and title", async () => {
    const resourcePicker = vi
      .fn()
      .mockResolvedValue([{ ...hat, handle: "red-hat", images: [] }, mug]);
    expect(await pickProducts({ resourcePicker }, [])).toEqual([hat, mug]);
  });

  it("answers an empty list when everything was deselected", async () => {
    const resourcePicker = vi.fn().mockResolvedValue([]);
    expect(await pickProducts({ resourcePicker }, [mug])).toEqual([]);
  });

  it("answers null when the picker was closed without choosing", async () => {
    const resourcePicker = vi.fn().mockResolvedValue(undefined);
    expect(await pickProducts({ resourcePicker }, [mug])).toBeNull();
  });
});
