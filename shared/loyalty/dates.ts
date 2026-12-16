// An ISO instant with an offset. Without one the day would depend on the server.
// Captures the year, month and day so impossible dates can be refused.
const ISO_INSTANT =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

// True when Intl knows the timezone. Empty or missing is not a timezone: Intl
// would quietly use the server's.
export function isValidTimeZone(timeZone: string): boolean {
  if (!timeZone) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
}

// The shop-local calendar day (YYYY-MM-DD) that an instant falls on. Campaign
// windows are whole days in the shop's timezone, so this decides which day an
// order belongs to. Gives nothing for a bad instant or an unknown timezone.
export function localDate(
  instant: string,
  timeZone: string,
): string | undefined {
  const match = ISO_INSTANT.exec(instant);
  if (!match || !isValidTimeZone(timeZone)) return undefined;

  // The regex allows 2026-02-30; a real day survives a round trip through Date
  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [
    number,
    number,
    number,
  ];
  const written = new Date(Date.UTC(year, month - 1, day));
  if (written.getUTCMonth() !== month - 1) return undefined;

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(instant));
  const part = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year").padStart(4, "0")}-${part("month")}-${part("day")}`;
}

// Both days are included. YYYY-MM-DD sorts as text.
export function isRunningOn(
  window: { startDate: string; endDate: string },
  day: string,
): boolean {
  return day >= window.startDate && day <= window.endDate;
}
