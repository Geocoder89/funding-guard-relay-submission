function leapYear(year: number): boolean {
  return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
}

function monthLengths(year: number): readonly number[] {
  return [31, leapYear(year) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
}

/** Gregorian date-only values, years 0001–9999; no Date parsing, timezone or system clock. */
export function isCalendarDate(value: unknown): value is string {
  if (typeof value !== 'string' || value.length !== 10 || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    return false;
  const year = Number(value.slice(0, 4));
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  const limit = monthLengths(year)[month - 1];
  return year > 0 && limit !== undefined && day >= 1 && day <= limit;
}

/** Internal ordinal for a previously validated date. */
export function dayNumber(value: string): number {
  const year = Number(value.slice(0, 4));
  const previousYear = year - 1;
  const month = Number(value.slice(5, 7));
  const day = Number(value.slice(8, 10));
  return (
    previousYear * 365 +
    Math.floor(previousYear / 4) -
    Math.floor(previousYear / 100) +
    Math.floor(previousYear / 400) +
    monthLengths(year)
      .slice(0, month - 1)
      .reduce((sum, days) => sum + days, 0) +
    day
  );
}
