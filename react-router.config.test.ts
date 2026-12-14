import { afterEach, describe, expect, it, vi } from "vitest";

// The config reads SHOPIFY_APP_URL when it is imported, so import it afresh each time.
async function allowedOrigins(appUrl: string) {
  vi.stubEnv("SHOPIFY_APP_URL", appUrl);
  vi.resetModules();
  const { default: config } = await import("./react-router.config");
  return config.allowedActionOrigins;
}

describe("allowedActionOrigins", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("allows only the app's own host, without scheme or path", async () => {
    expect(
      await allowedOrigins("https://loyalty.example.com:8443/app"),
    ).toEqual(["loyalty.example.com:8443"]);
  });

  it("allows nothing extra without an app URL", async () => {
    expect(await allowedOrigins("")).toEqual([]);
  });
});
