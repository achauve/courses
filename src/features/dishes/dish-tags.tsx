import type { DishView } from "@/lib/local-db/hooks";
import { COURSE_LABELS, showsCourse, type Course } from "@/lib/model/courses";

import { CategoryTags } from "@/features/categories/category-tag";

/**
 * The course of a dish as a tag, for a starter or a dessert; nothing for a
 * main. Neutral, as it is no category: the same shape, without a hue.
 */
export function CourseTag({ course }: { course: Course }) {
  if (!showsCourse(course)) return null;
  return (
    <span className="inline-flex h-6 items-center rounded-full border border-current/22 px-2 text-xs/none font-semibold whitespace-nowrap text-muted-foreground">
      {/* Of the height of a category's pictogram, which gives a tag its
          baseline: so the tags line up where they align on it (Semaine). */}
      <span aria-hidden="true" className="h-3.5 w-0 flex-none" />
      {COURSE_LABELS[course]}
    </span>
  );
}

type Tagged = Pick<DishView, "course" | "categories">;

/** What a dish shows beside its name: its course, then its categories. */
export function DishTags({ dish }: { dish: Tagged }) {
  return (
    <>
      <CourseTag course={dish.course} />
      <CategoryTags categories={dish.categories} />
    </>
  );
}

/** Whether `DishTags` shows anything for the dish. */
export function hasDishTags(dish: Tagged): boolean {
  return showsCourse(dish.course) || dish.categories.length > 0;
}
