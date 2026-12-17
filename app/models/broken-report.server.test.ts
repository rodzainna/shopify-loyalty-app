import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportBroken, resetBrokenReport } from "./broken-report.server";

let error: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  resetBrokenReport();
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  error.mockRestore();
});

const shop = "a.myshopify.com";

const broken = (id: string, problem = "bad reward") => ({
  id,
  name: `Campaign ${id}`,
  problem,
});

describe("reportBroken", () => {
  it("logs a broken campaign with the shop and the reason", () => {
    reportBroken(shop, [broken("b1", "Campaign b1 has a bad reward")]);
    expect(error).toHaveBeenCalledTimes(1);
    const line = error.mock.calls[0]?.[0] as string;
    expect(line).toContain(shop);
    expect(line).toContain("Campaign b1 has a bad reward");
  });

  it("logs the same problem once, however often the page loads", () => {
    reportBroken(shop, [broken("b1")]);
    reportBroken(shop, [broken("b1")]);
    reportBroken(shop, [broken("b1")]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("logs again when the problem changes", () => {
    reportBroken(shop, [broken("b1", "bad reward")]);
    reportBroken(shop, [broken("b1", "unknown measure")]);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("logs each broken campaign", () => {
    reportBroken(shop, [broken("b1"), broken("b2")]);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("logs again if a campaign was fixed and then breaks again", () => {
    reportBroken(shop, [broken("b1")]);
    reportBroken(shop, []);
    reportBroken(shop, [broken("b1")]);
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("forgets a campaign that was fixed while others stay broken", () => {
    reportBroken(shop, [broken("b1"), broken("b2")]);
    reportBroken(shop, [broken("b2")]);
    reportBroken(shop, [broken("b1"), broken("b2")]);
    expect(error).toHaveBeenCalledTimes(3);
  });

  it("says nothing when nothing is broken", () => {
    reportBroken(shop, []);
    expect(error).not.toHaveBeenCalled();
  });

  it("keeps each shop's reports apart, however their loads interleave", () => {
    const other = "b.myshopify.com";
    for (let load = 0; load < 3; load++) {
      reportBroken(shop, [broken("x1")]);
      reportBroken(other, [broken("y1")]);
    }
    expect(error).toHaveBeenCalledTimes(2);
  });

  it("does not let one shop's fix clear another shop's report", () => {
    const other = "b.myshopify.com";
    reportBroken(other, [broken("y1")]);
    reportBroken(shop, []);
    reportBroken(other, [broken("y1")]);
    expect(error).toHaveBeenCalledTimes(1);
  });

  it("treats the same campaign id in two shops as two campaigns", () => {
    reportBroken(shop, [broken("same")]);
    reportBroken("b.myshopify.com", [broken("same")]);
    expect(error).toHaveBeenCalledTimes(2);
  });
});
