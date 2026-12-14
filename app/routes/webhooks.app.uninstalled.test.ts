import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import { action } from "./webhooks.app.uninstalled";

vi.mock("../shopify.server", () => ({
  authenticate: { webhook: vi.fn() },
}));

vi.mock("../db.server", () => ({
  default: { session: { deleteMany: vi.fn() } },
}));

const shop = "uninstall-test.myshopify.com";

function delivery(session?: { id: string }) {
  vi.mocked(authenticate.webhook).mockResolvedValue({
    shop,
    session,
    topic: "APP_UNINSTALLED",
  } as unknown as Awaited<ReturnType<typeof authenticate.webhook>>);
}

function uninstall() {
  return action({
    request: new Request("http://localhost/webhooks/app/uninstalled", {
      method: "POST",
    }),
  } as Parameters<typeof action>[0]);
}

describe("app/uninstalled webhook", () => {
  beforeEach(() => {
    vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("deletes every session of the shop", async () => {
    delivery({ id: "offline_uninstall-test" });

    expect((await uninstall()).status).toBe(200);
    expect(db.session.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { shop },
    });
  });

  // The library returns no session when it cannot refresh an expired token, though rows remain
  it("deletes them even when authentication returns no session", async () => {
    delivery(undefined);

    expect((await uninstall()).status).toBe(200);
    expect(db.session.deleteMany).toHaveBeenCalledExactlyOnceWith({
      where: { shop },
    });
  });

  it("touches nothing when authentication fails", async () => {
    vi.mocked(authenticate.webhook).mockRejectedValue(
      new Response(null, { status: 401 }),
    );

    await expect(uninstall()).rejects.toHaveProperty("status", 401);
    expect(db.session.deleteMany).not.toHaveBeenCalled();
  });
});
