import { describe, expect, it } from "vitest";
import { percentToDecimal } from "./percent";

describe("percentToDecimal", () => {
  it("gives 0 for anything that is not a whole number of at least 1", () => {
    for (const bad of [0, -50, 12.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(percentToDecimal(bad)).toBe("0");
    }
  });

  it("gives 0 for more than 100%, never a discount above the price", () => {
    for (const bad of [10_001, 25_000, 1e21]) {
      expect(percentToDecimal(bad)).toBe("0");
    }
  });

  it("writes whole percents without decimals", () => {
    expect(percentToDecimal(1000)).toBe("10");
    expect(percentToDecimal(10_000)).toBe("100");
    expect(percentToDecimal(100)).toBe("1");
  });

  it("keeps the decimals that matter and drops trailing zeros", () => {
    expect(percentToDecimal(750)).toBe("7.5");
    expect(percentToDecimal(1234)).toBe("12.34");
    expect(percentToDecimal(1)).toBe("0.01");
    expect(percentToDecimal(105)).toBe("1.05");
  });
});
