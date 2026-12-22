/**
 * The length of the planned period (ticket #127): how many days, from today,
 * the Menus view shows and the shopping list covers. The household chooses
 * it once for every device (`householdSettings.planLength`).
 */
import { WEEK_LENGTH } from "./dates";

/** The lengths the screen offers, in days. */
export const PLAN_LENGTHS = [7, 10, 14] as const;

export type PlanLength = (typeof PLAN_LENGTHS)[number];

/** Without a choice: a week, as before the setting existed. */
export const DEFAULT_PLAN_LENGTH: PlanLength = WEEK_LENGTH;

/** The longest length a row may carry: what any device accepts. */
export const MAX_PLAN_LENGTH = 31;

export function isPlanLength(value: unknown): value is PlanLength {
  return (PLAN_LENGTHS as readonly unknown[]).includes(value);
}

/**
 * 15 days, offered until ticket #152, read as 14: the household that chose it
 * keeps a long period. A reading only: the row keeps 15 until someone chooses.
 */
const RETIRED_LENGTH = 15;
const RETIRED_LENGTH_READ_AS: PlanLength = 14;

/**
 * The length of the period the settings say: their choice when the screen
 * offers it, 14 for the 15 days it offered before, else 7 (no settings, no
 * choice, or a length of a later version).
 */
export function planLengthOf(
  settings: { planLength: number | null } | null | undefined,
): PlanLength {
  const value = settings?.planLength;
  if (isPlanLength(value)) return value;
  return value === RETIRED_LENGTH
    ? RETIRED_LENGTH_READ_AS
    : DEFAULT_PLAN_LENGTH;
}
