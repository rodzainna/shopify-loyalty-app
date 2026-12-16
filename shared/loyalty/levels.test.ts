import { describe, expect, it } from "vitest";
import { highestLevelReached } from "./levels";

const levels = [
  { threshold: 100, name: "silver" },
  { threshold: 300, name: "gold" },
  { threshold: 1000, name: "platinum" },
];

describe("highestLevelReached", () => {
  it("returns nothing below the first level", () => {
    expect(highestLevelReached(levels, 99)).toBeUndefined();
    expect(highestLevelReached(levels, 0)).toBeUndefined();
  });

  it("counts a value exactly on a threshold (at least)", () => {
    expect(highestLevelReached(levels, 100)?.name).toBe("silver");
    expect(highestLevelReached(levels, 300)?.name).toBe("gold");
  });

  it("returns the highest level, not every level reached", () => {
    expect(highestLevelReached(levels, 350)?.name).toBe("gold");
  });

  it("stays on the top level above it", () => {
    expect(highestLevelReached(levels, 5000)?.name).toBe("platinum");
  });

  it("does not depend on the order of the input", () => {
    const shuffled = [levels[2]!, levels[0]!, levels[1]!];
    expect(highestLevelReached(shuffled, 350)?.name).toBe("gold");
  });

  it("does not change the input", () => {
    const shuffled = [levels[2]!, levels[0]!, levels[1]!];
    highestLevelReached(shuffled, 350);
    expect(shuffled.map((level) => level.name)).toEqual([
      "platinum",
      "silver",
      "gold",
    ]);
  });

  it("returns nothing for no levels", () => {
    expect(highestLevelReached([], 10)).toBeUndefined();
  });

  it("returns nothing for a value that is not a number", () => {
    expect(highestLevelReached(levels, Number.NaN)).toBeUndefined();
  });
});
