import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { action } from "./webhooks.app.scopes_update";

vi.mock("../shopify.server", () => ({
  authenticate: { webhook: vi.fn() },
}));

vi.mock("../db.server", () => ({
  default: { session: { update: vi.fn() } },
}));

function delivery(session?: { id: string }) {
  vi.mocked(authenticate.webhook).mockResolvedValue({
    shop: "scopes-test.myshopify.com",
    session,
    topic: "APP_SCOPES_UPDATE",
    payload: { current: ["read_products", "write_products"] },
  } as unknown as Awaited<ReturnType<typeof authenticate.webhook>>);
}

function scopesUpdate() {
  return action({
    request: new Request("http://localhost/webhooks/app/scopes_update", {
      method: "POST",
    }),
  } as Parameters<typeof action>[0]);
}

describe("app/scopes_update webhook", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("saves the new scopes on the session", async () => {
    delivery({ id: "offline_scopes-test" });

    expect((await scopesUpdate()).status).toBe(200);
    expect(db.session.update).toHaveBeenCalledExactlyOnceWith({
      where: { id: "offline_scopes-test" },
      data: { scope: "read_products,write_products" },
    });
  });

  it("updates nothing when the shop has no session", async () => {
    delivery(undefined);

    expect((await scopesUpdate()).status).toBe(200);
    expect(db.session.update).not.toHaveBeenCalled();
  });
});
