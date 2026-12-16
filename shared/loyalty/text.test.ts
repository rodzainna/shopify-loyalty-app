import { describe, expect, it } from "vitest";
import { compareText } from "./text";

describe("compareText", () => {
  it("orders text before and after", () => {
    expect(compareText("a", "b")).toBe(-1);
    expect(compareText("b", "a")).toBe(1);
  });

  it("gives 0 for equal text, as a sort comparator needs", () => {
    expect(compareText("same", "same")).toBe(0);
  });

  it("orders by code unit, not by locale", () => {
    // localeCompare would put "a" before "B"; code units put "B" first
    expect(compareText("B", "a")).toBe(-1);
    expect(["b", "B", "a", "A"].sort(compareText)).toEqual([
      "A",
      "B",
      "a",
      "b",
    ]);
  });

  it("sorts ids the same whatever order they arrive in", () => {
    const ids = ["gid-10", "gid-2", "gid-1"];
    expect([...ids].sort(compareText)).toEqual(["gid-1", "gid-10", "gid-2"]);
    expect([...ids].reverse().sort(compareText)).toEqual([
      "gid-1",
      "gid-10",
      "gid-2",
    ]);
  });
});
