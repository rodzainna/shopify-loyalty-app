// The checkout Function has no Intl, so it carries the currencies whose number of
// decimals is not two. This is the list in Intl (yen has none, dinar has three); a
// test keeps the two in step.
const NO_DIGITS =
  "AFN ALL BIF CLP COP DJF GNF HUF IDR IQD IRR ISK JPY KMF KPW KRW LAK LBP MGA MMK PKR PYG RWF SLL SOS SYP UGX VND VUV XAF XOF XPF YER";
const THREE_DIGITS = "BHD JOD KWD LYD OMR TND";

const NOT_TWO_DIGITS = new Map<string, number>([
  ...NO_DIGITS.split(" ").map((code): [string, number] => [code, 0]),
  ...THREE_DIGITS.split(" ").map((code): [string, number] => [code, 3]),
]);

// How many digits follow the decimal point in a currency. A code that is not in the
// list gets two.
export function currencyDigitsOf(currencyCode: string): number {
  return NOT_TWO_DIGITS.get(currencyCode) ?? 2;
}

// Shopify's money text ("12.5", "1000.0") to whole minor units, read as text so that
// no float can round it. Extra decimals are fine only when they are zeros. NaN for
// anything else, which the cart maths leaves out.
export function parseMoney(text: string, digits: number): number {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(text);
  if (!match) return NaN;
  const [, whole = "", fraction = ""] = match;
  if (/[^0]/.test(fraction.slice(digits))) return NaN;
  const value = Number(whole + fraction.slice(0, digits).padEnd(digits, "0"));
  return Number.isSafeInteger(value) ? value : NaN;
}

// Whole minor units to the text Shopify's Decimal takes: 1250 with 2 digits is
// "12.50", 1250 with none is "1250".
export function formatMoney(minor: number, digits: number): string {
  if (digits === 0) return String(minor);
  const padded = String(minor).padStart(digits + 1, "0");
  return `${padded.slice(0, -digits)}.${padded.slice(-digits)}`;
}

// Shopify's exchange rate has more decimals than the cart's prices do.
const RATE_PLACES = 9;

// An amount of the shop's currency, in its minor units, as minor units of the cart's
// currency: the amount times Shopify's rate, rounded to the nearest unit (a half goes
// up). BigInt keeps the product exact. Null when the amount or the rate is not usable.
export function convertMinor(
  amountMinor: number,
  shopDigits: number,
  cartDigits: number,
  rate: string,
): number | null {
  if (!Number.isSafeInteger(amountMinor) || amountMinor < 0) return null;
  const match = /^(\d+)(?:\.(\d+))?$/.exec(rate);
  if (!match) return null;
  const [, whole = "", fraction = ""] = match;
  const scaledRate = BigInt(
    whole + fraction.slice(0, RATE_PLACES).padEnd(RATE_PLACES, "0"),
  );
  if (scaledRate === 0n) return null;

  const numerator =
    BigInt(amountMinor) * scaledRate * 10n ** BigInt(cartDigits);
  const denominator = 10n ** BigInt(shopDigits + RATE_PLACES);
  const converted = Number((2n * numerator + denominator) / (2n * denominator));
  return Number.isSafeInteger(converted) ? converted : null;
}
