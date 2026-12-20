/** A calendar date without time zone, formatted "YYYY-MM-DD". */
export type CivilDate = string;

/** Number of days covered by the week menu and by the shopping list. */
export const WEEK_LENGTH = 7;

function pad(value: number, length = 2): string {
  return String(value).padStart(length, "0");
}

/** Calendar date of `date` in the time zone of the device. */
export function toCivilDate(date: Date): CivilDate {
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Adds (or subtracts) whole days to a civil date. */
export function addDays(date: CivilDate, days: number): CivilDate {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return `${pad(shifted.getUTCFullYear(), 4)}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
}

/** The civil dates of the rolling window that starts at `from`, in order. */
export function windowDates(
  from: CivilDate,
  length = WEEK_LENGTH,
): CivilDate[] {
  return Array.from({ length }, (_, index) => addDays(from, index));
}

/** True when `date` belongs to the rolling window that starts at `from`. */
export function isInWindow(
  date: CivilDate,
  from: CivilDate,
  length = WEEK_LENGTH,
): boolean {
  // Civil dates sort like strings.
  return date >= from && date < addDays(from, length);
}
