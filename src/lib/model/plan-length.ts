/**
 * The length of the planned period (ticket #127): how many days, from today,
 * the Menus view shows and the shopping list covers. The household chooses
 * it once for both devices (`householdSettings.planLength`).
 */
import { WEEK_LENGTH } from "./dates";

/** The lengths the screen offers, in days. */
export const PLAN_LENGTHS = [7, 10, 14, 15] as const;

export type PlanLength = (typeof PLAN_LENGTHS)[number];

/** Without a choice: a week, as before the setting existed. */
export const DEFAULT_PLAN_LENGTH: PlanLength = WEEK_LENGTH;

/** The longest length a row may carry: what any device accepts. */
export const MAX_PLAN_LENGTH = 31;

export function isPlanLength(value: unknown): value is PlanLength {
  return (PLAN_LENGTHS as readonly unknown[]).includes(value);
}

/**
 * The length of the period the settings say: their choice when the screen
 * offers it, else 7 (no settings, no choice, or a length of a later version).
 */
export function planLengthOf(
  settings: { planLength: number | null } | null | undefined,
): PlanLength {
  const value = settings?.planLength;
  return isPlanLength(value) ? value : DEFAULT_PLAN_LENGTH;
}
