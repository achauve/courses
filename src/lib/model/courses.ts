/**
 * The course of a dish (ticket #93): starter, main or dessert. Every dish has
 * one; a dish is a main until the household says otherwise.
 */
export const COURSES = ["starter", "main", "dessert"] as const;

export type Course = (typeof COURSES)[number];

/** The course of a new dish, and of every dish of before the column. */
export const DEFAULT_COURSE: Course = "main";

export const COURSE_LABELS: Record<Course, string> = {
  starter: "Entrée",
  main: "Plat",
  dessert: "Dessert",
};

/** The same, as a filter of a list says it. */
export const COURSE_FILTER_LABELS: Record<Course, string> = {
  starter: "Entrées",
  main: "Plats",
  dessert: "Desserts",
};

/** Order of the courses in a meal: starter, main, dessert. */
export function courseRank(course: Course): number {
  return COURSES.indexOf(course);
}

/**
 * Whether a dish shows its course beside its name. A main does not: it is
 * what most dishes are, and a tag on each of them would say nothing.
 */
export function showsCourse(course: Course): boolean {
  return course !== DEFAULT_COURSE;
}
