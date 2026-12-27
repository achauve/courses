/**
 * The meals already past, by week: what the history screen reads. Pure
 * functions over a snapshot of the local database, like `queries.ts`.
 */
import { addDays, type CivilDate } from "@/lib/model/dates";
import { shownMealDishes } from "@/lib/model/merged-dishes";

import { selectMeals, type DayMeals, type Snapshot } from "./queries";

/** A week of the history, Monday to Sunday. */
export interface HistoryWeek {
  monday: CivilDate;
  /** Last day of the week shown: its Sunday, or yesterday for this week. */
  until: CivilDate;
  /** The week of today, which stops at yesterday. */
  current: boolean;
  /**
   * The days with a meal or the note of one, in order. A day with neither is
   * left out.
   */
  days: DayMeals[];
  /** Meals of the week: a slot with a dish or a free text entry. */
  mealCount: number;
}

export interface History {
  /** The most recent weeks with a meal, the most recent first. */
  weeks: HistoryWeek[];
  /** True when older weeks with meals are left to show. */
  hasMore: boolean;
}

/** A day with something to read: a meal, or a note alone (ticket #179). */
const hasContent = ({ items, remarks }: DayMeals) =>
  [items.lunch, items.dinner, remarks.lunch, remarks.dinner].some(
    (entries) => entries.length > 0,
  );

/** Number of days from `from` to `to`; negative when `to` comes first. */
function daysBetween(from: CivilDate, to: CivilDate): number {
  const utc = (date: CivilDate) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year, month - 1, day);
  };
  return Math.round((utc(to) - utc(from)) / 86_400_000);
}

/** Monday of the week of `date`. */
export function mondayOf(date: CivilDate): CivilDate {
  const [year, month, day] = date.split("-").map(Number);
  // getUTCDay: 0 for Sunday; Monday is day 0 of a week here.
  const weekday =
    (new Date(Date.UTC(year, month - 1, day)).getUTCDay() + 6) % 7;
  return addDays(date, -weekday);
}

/**
 * The `weekCount` most recent weeks with a meal, or a note alone, before
 * `today`, however long ago. Today's meals are not past yet: the week of
 * today stops at yesterday. Deleted dishes keep their place in the meals they were in.
 */
export function selectHistory(
  snapshot: Snapshot,
  today: CivilDate,
  weekCount: number,
): History {
  const dishIds = new Set(snapshot.dishes.map((dish) => dish.id));
  const pastDates = new Set<CivilDate>();
  for (const row of shownMealDishes(snapshot)) {
    if (row.date < today && dishIds.has(row.dishId)) {
      pastDates.add(row.date);
    }
  }
  for (const row of snapshot.mealNotes) {
    if (row.deletedAt === null && row.date < today) pastDates.add(row.date);
  }
  for (const row of snapshot.mealRemarks) {
    // As in `selectMeals`: a version set aside shows nowhere.
    if (row.deletedAt === null && row.conflictOf === null && row.date < today) {
      pastDates.add(row.date);
    }
  }

  const mondays = [...new Set([...pastDates].map(mondayOf))].sort().reverse();
  const shown = mondays.slice(0, weekCount);
  if (shown.length === 0) return { weeks: [], hasMore: false };

  const from = shown[shown.length - 1]!;
  const days = selectMeals(snapshot, from, daysBetween(from, today));
  const currentMonday = mondayOf(today);

  const weeks = shown.map((monday): HistoryWeek => {
    const current = monday === currentMonday;
    const until = current ? addDays(today, -1) : addDays(monday, 6);
    const weekDays = days.filter(
      (day) => day.date >= monday && day.date <= until && hasContent(day),
    );
    const mealCount = weekDays.reduce(
      (count, day) =>
        count +
        (day.items.lunch.length > 0 ? 1 : 0) +
        (day.items.dinner.length > 0 ? 1 : 0),
      0,
    );
    return { monday, until, current, days: weekDays, mealCount };
  });
  return { weeks, hasMore: mondays.length > weekCount };
}
