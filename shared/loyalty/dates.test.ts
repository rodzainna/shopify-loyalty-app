import { describe, expect, it } from "vitest";
import { isRunningOn, isValidTimeZone, localDate } from "./dates";

describe("localDate", () => {
  it("is the same day in UTC", () => {
    expect(localDate("2026-12-01T00:00:00Z", "UTC")).toBe("2026-12-01");
    expect(localDate("2026-12-01T23:59:59Z", "UTC")).toBe("2026-12-01");
  });

  it("moves the day boundary to the shop's midnight (behind UTC)", () => {
    const zone = "America/New_York";
    expect(localDate("2026-12-01T04:59:59Z", zone)).toBe("2026-11-30");
    expect(localDate("2026-12-01T05:00:00Z", zone)).toBe("2026-12-01");
  });

  it("moves the day boundary to the shop's midnight (ahead of UTC)", () => {
    const zone = "Asia/Manila";
    expect(localDate("2026-12-01T15:59:59Z", zone)).toBe("2026-12-01");
    expect(localDate("2026-12-01T16:00:00Z", zone)).toBe("2026-12-02");
  });

  it("follows the clocks on the spring-forward day", () => {
    const zone = "America/New_York";
    expect(localDate("2026-03-08T04:59:59Z", zone)).toBe("2026-03-07");
    expect(localDate("2026-03-08T05:00:00Z", zone)).toBe("2026-03-08");
    // After the jump the offset is -4
    expect(localDate("2026-03-09T03:59:59Z", zone)).toBe("2026-03-08");
    expect(localDate("2026-03-09T04:00:00Z", zone)).toBe("2026-03-09");
  });

  it("follows the clocks on the fall-back day", () => {
    const zone = "America/New_York";
    expect(localDate("2026-11-01T03:59:59Z", zone)).toBe("2026-10-31");
    expect(localDate("2026-11-01T04:00:00Z", zone)).toBe("2026-11-01");
    // After the fall back the offset is -5
    expect(localDate("2026-11-02T04:59:59Z", zone)).toBe("2026-11-01");
    expect(localDate("2026-11-02T05:00:00Z", zone)).toBe("2026-11-02");
  });

  it("gives nothing for a value that is not a date", () => {
    expect(localDate("not a date", "UTC")).toBeUndefined();
    expect(localDate("", "UTC")).toBeUndefined();
  });

  it("reads an instant with an offset", () => {
    expect(localDate("2026-12-05T23:30:00-05:00", "UTC")).toBe("2026-12-06");
    expect(localDate("2026-12-05T10:00:00.250Z", "UTC")).toBe("2026-12-05");
  });

  it("refuses an instant with no offset, which depends on the server", () => {
    expect(localDate("2026-12-05T10:00:00", "UTC")).toBeUndefined();
    expect(localDate("2026-12-05", "UTC")).toBeUndefined();
  });

  it("refuses a missing timezone instead of using the server's", () => {
    expect(localDate("2026-12-05T10:00:00Z", "")).toBeUndefined();
    expect(
      localDate("2026-12-05T10:00:00Z", undefined as unknown as string),
    ).toBeUndefined();
  });

  it("refuses a date that does not exist instead of rolling it forward", () => {
    expect(localDate("2026-02-30T10:00:00Z", "UTC")).toBeUndefined();
    expect(localDate("2026-13-01T10:00:00Z", "UTC")).toBeUndefined();
    expect(localDate("2026-12-05T24:00:00Z", "UTC")).toBeUndefined();
    expect(localDate("2026-12-05T10:60:00Z", "UTC")).toBeUndefined();
  });

  it("accepts a leap day", () => {
    expect(localDate("2028-02-29T10:00:00Z", "UTC")).toBe("2028-02-29");
  });

  it("gives nothing for a timezone that does not exist", () => {
    expect(localDate("2026-12-01T00:00:00Z", "Mars/Olympus")).toBeUndefined();
  });
});

describe("isValidTimeZone", () => {
  it("accepts real timezones", () => {
    expect(isValidTimeZone("UTC")).toBe(true);
    expect(isValidTimeZone("America/New_York")).toBe(true);
    expect(isValidTimeZone("Asia/Manila")).toBe(true);
  });

  it("refuses an empty, missing or unknown timezone", () => {
    expect(isValidTimeZone("")).toBe(false);
    expect(isValidTimeZone(undefined as unknown as string)).toBe(false);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
  });
});

describe("isRunningOn", () => {
  const window = { startDate: "2026-12-10", endDate: "2026-12-15" };

  it("includes the first and the last day", () => {
    expect(isRunningOn(window, "2026-12-10")).toBe(true);
    expect(isRunningOn(window, "2026-12-15")).toBe(true);
  });

  it("excludes the day before and the day after", () => {
    expect(isRunningOn(window, "2026-12-09")).toBe(false);
    expect(isRunningOn(window, "2026-12-16")).toBe(false);
  });

  it("works for a one-day campaign", () => {
    const oneDay = { startDate: "2026-12-24", endDate: "2026-12-24" };
    expect(isRunningOn(oneDay, "2026-12-24")).toBe(true);
    expect(isRunningOn(oneDay, "2026-12-25")).toBe(false);
  });

  it("works across a month and a year end", () => {
    const span = { startDate: "2026-12-30", endDate: "2027-01-02" };
    expect(isRunningOn(span, "2026-12-31")).toBe(true);
    expect(isRunningOn(span, "2027-01-02")).toBe(true);
    expect(isRunningOn(span, "2027-01-03")).toBe(false);
  });
});
