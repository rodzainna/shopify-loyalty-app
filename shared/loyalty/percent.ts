// Stored percentages are whole hundredths of a percent (1000 is 10%). Shopify's
// Decimal wants a string such as "10" or "7.5", with no trailing zeros.
// Anything that is not a whole number of at least 1 gives "0", a harmless 0% discount.
export function percentToDecimal(hundredths: number): string {
  if (!Number.isInteger(hundredths) || hundredths < 1) return "0";
  const whole = Math.trunc(hundredths / 100);
  const fraction = String(Math.abs(hundredths) % 100)
    .padStart(2, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : String(whole);
}
