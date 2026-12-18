import { describe, expect, it } from "vitest";
import {
  convertMinor,
  currencyDigitsOf,
  formatMoney,
  parseMoney,
} from "./currency";

describe("currencyDigitsOf", () => {
  it("knows yen has none, dollars two and dinar three", () => {
    expect(currencyDigitsOf("JPY")).toBe(0);
    expect(currencyDigitsOf("USD")).toBe(2);
    expect(currencyDigitsOf("KWD")).toBe(3);
  });

  it("gives two to a code it does not know", () => {
    expect(currencyDigitsOf("")).toBe(2);
    expect(currencyDigitsOf("constructor")).toBe(2);
    expect(currencyDigitsOf("jpy")).toBe(2);
  });

  it("agrees with Intl for every currency", () => {
    for (const code of Intl.supportedValuesOf("currency")) {
      const expected = new Intl.NumberFormat("en", {
        style: "currency",
        currency: code,
      }).resolvedOptions().maximumFractionDigits;
      expect(currencyDigitsOf(code), code).toBe(expected);
    }
  });
});

describe("parseMoney", () => {
  it("reads money text as whole minor units", () => {
    expect(parseMoney("12.35", 2)).toBe(1235);
    expect(parseMoney("12.5", 2)).toBe(1250);
    expect(parseMoney("12", 2)).toBe(1200);
    expect(parseMoney("1.005", 3)).toBe(1005);
    expect(parseMoney("1500", 0)).toBe(1500);
  });

  it("is exact where a float would round", () => {
    expect(parseMoney("0.29", 2)).toBe(29);
    expect(parseMoney("1.15", 2)).toBe(115);
    expect(parseMoney("4.35", 2)).toBe(435);
  });

  it("accepts decimals past the currency's digits when they are zeros", () => {
    expect(parseMoney("1500.0", 0)).toBe(1500);
    expect(parseMoney("12.500", 2)).toBe(1250);
  });

  it("refuses decimals that would be lost", () => {
    expect(parseMoney("1500.5", 0)).toBeNaN();
    expect(parseMoney("12.351", 2)).toBeNaN();
  });

  it("refuses text that is not money", () => {
    for (const text of ["", "abc", "-5", "1,5", "1.", ".5", " 5", "1e3"]) {
      expect(parseMoney(text, 2), text).toBeNaN();
    }
  });

  it("refuses an amount too big to be exact", () => {
    expect(parseMoney("90071992547409.93", 2)).toBeNaN();
    expect(parseMoney("9007199254740.99", 2)).toBe(900719925474099);
  });
});

describe("formatMoney", () => {
  it("writes minor units as Shopify's decimal text", () => {
    expect(formatMoney(1250, 2)).toBe("12.50");
    expect(formatMoney(5, 2)).toBe("0.05");
    expect(formatMoney(0, 2)).toBe("0.00");
    expect(formatMoney(1250, 0)).toBe("1250");
    expect(formatMoney(1005, 3)).toBe("1.005");
    expect(formatMoney(7, 3)).toBe("0.007");
  });

  it("reads back what parseMoney read", () => {
    for (const digits of [0, 2, 3]) {
      for (const minor of [1, 9, 10, 99, 100, 12345, 1_000_000_000]) {
        expect(parseMoney(formatMoney(minor, digits), digits)).toBe(minor);
      }
    }
  });
});

describe("convertMinor", () => {
  it("keeps an amount as it is at a rate of one in the same currency", () => {
    expect(convertMinor(1250, 2, 2, "1.0")).toBe(1250);
    expect(convertMinor(1250, 2, 2, "1")).toBe(1250);
  });

  it("applies the rate", () => {
    // 10.00 at 0.92 is 9.20
    expect(convertMinor(1000, 2, 2, "0.92")).toBe(920);
    expect(convertMinor(1000, 2, 2, "1.5")).toBe(1500);
  });

  it("rounds to the nearest minor unit, a half going up", () => {
    // 0.05 at 0.5 is 0.025: a half
    expect(convertMinor(5, 2, 2, "0.5")).toBe(3);
    // 0.04 at 0.5 is 0.02
    expect(convertMinor(4, 2, 2, "0.5")).toBe(2);
    // 1.00 at 0.334 is 0.334, which is 33 minor units
    expect(convertMinor(100, 2, 2, "0.334")).toBe(33);
    expect(convertMinor(100, 2, 2, "0.336")).toBe(34);
  });

  it("moves between currencies with different digits", () => {
    // 10.00 USD at 150 yen is 1500 yen
    expect(convertMinor(1000, 2, 0, "150")).toBe(1500);
    // 1500 yen at 0.0067 USD is 10.05 USD
    expect(convertMinor(1500, 0, 2, "0.0067")).toBe(1005);
    // 10.00 USD at 0.3 dinar is 3.000 dinar
    expect(convertMinor(1000, 2, 3, "0.3")).toBe(3000);
  });

  it("is exact with a long rate and a big amount", () => {
    // 10,000,000.00 at 1.123456789 is 11,234,567.89
    expect(convertMinor(1_000_000_000, 2, 2, "1.123456789")).toBe(1123456789);
    // decimals past the ninth are dropped
    expect(convertMinor(1_000_000_000, 2, 2, "1.1234567899")).toBe(1123456789);
  });

  it("is null when the rate cannot be used", () => {
    for (const rate of ["", "0", "0.0", "abc", "-1", "1,5", "NaN"]) {
      expect(convertMinor(1000, 2, 2, rate), rate).toBeNull();
    }
  });

  it("is null when the amount cannot be used", () => {
    for (const amount of [-1, 1.5, NaN, Infinity, 2 ** 53]) {
      expect(convertMinor(amount, 2, 2, "1.0"), String(amount)).toBeNull();
    }
  });

  it("is null when the result is too big to be exact", () => {
    expect(convertMinor(1_000_000_000, 0, 3, "1000000")).toBeNull();
  });

  it("gives zero for an amount the rate shrinks to nothing", () => {
    expect(convertMinor(1, 2, 2, "0.001")).toBe(0);
  });
});
