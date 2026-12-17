import { describe, expect, it } from "vitest";
import { isAccessLost } from "./access-lost.server";

describe("isAccessLost", () => {
  it.each([401, 403, 301, 302, 303, 307])(
    "is true for a response of %i",
    (status) => {
      expect(isAccessLost(new Response(null, { status }))).toBe(true);
    },
  );

  it.each([200, 400, 404, 429, 500, 502, 503])(
    "is false for a response of %i",
    (status) => {
      expect(isAccessLost(new Response(null, { status }))).toBe(false);
    },
  );

  it("is false for anything that is not a response", () => {
    expect(isAccessLost(new Error("offline"))).toBe(false);
    expect(isAccessLost(undefined)).toBe(false);
    expect(isAccessLost({ status: 401 })).toBe(false);
  });
});
