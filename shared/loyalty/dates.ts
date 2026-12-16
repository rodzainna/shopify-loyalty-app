// An ISO instant with an offset. Without one the day would depend on the server.
// Captures the year, month and day so impossible dates can be refused.
const ISO_INSTANT =
  /^(\d{4})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;
const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

// A real day, not just numbers in range: 2026-02-30 has no such day, and a day
// that does exist survives a round trip through Date. Years before 1000 are
// refused on purpose: they are typos here, and Date.UTC reads 0-99 as 1900-1999.
function isRealDay(year: number, month: number, day: number): boolean {
  if (year < 1000) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

// A campaign day as written in the form: YYYY-MM-DD, and a real day.
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = CALENDAR_DATE.exec(value);
  return (
    match !== null &&
    isRealDay(Number(match[1]), Number(match[2]), Number(match[3]))
  );
}

// Building a formatter is slow and a shop has one timezone, so each is built once.
// The key is the spelling given; in practice the cache holds a handful of entries.
const formatters = new Map<string, Intl.DateTimeFormat>();

// Undefined for an empty or unknown timezone. Empty is refused on purpose: Intl
// would quietly use the server's.
function dayFormatter(timeZone: string): Intl.DateTimeFormat | undefined {
  if (!timeZone) return undefined;
  let formatter = formatters.get(timeZone);
  if (!formatter) {
    try {
      formatter = new Intl.DateTimeFormat("en-US", {
        timeZone,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
      });
    } catch {
      return undefined;
    }
    formatters.set(timeZone, formatter);
  }
  return formatter;
}

// True when Intl knows the timezone.
export function isValidTimeZone(timeZone: string): boolean {
  return dayFormatter(timeZone) !== undefined;
}

// The shop-local calendar day (YYYY-MM-DD) that an instant falls on. Campaign
// windows are whole days in the shop's timezone, so this decides which day an
// order belongs to. Gives nothing for a bad instant or an unknown timezone.
export function localDate(
  instant: string,
  timeZone: string,
): string | undefined {
  const match = ISO_INSTANT.exec(instant);
  const formatter = dayFormatter(timeZone);
  if (!match || !formatter) return undefined;
  // The pattern allows 2026-02-30, so the written day is checked too
  if (!isRealDay(Number(match[1]), Number(match[2]), Number(match[3]))) {
    return undefined;
  }

  const parts = formatter.formatToParts(new Date(instant));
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
