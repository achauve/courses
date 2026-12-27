"use client";

import { cn } from "cn";

import { Chip } from "@/components/ui/chip";
import { SearchField } from "@/components/ui/search-field";
import type { CategoryView } from "@/lib/local-db/hooks";
import {
  COURSE_FILTER_LABELS,
  COURSES,
  type Course,
} from "@/lib/model/courses";

import { CategoryMark } from "@/features/categories/category-tag";

/** Search of a dish by name, with its clear button. */
export function DishSearchField({
  value,
  onChange,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  className?: string;
}) {
  return (
    <SearchField
      label="Rechercher un plat"
      value={value}
      onChange={onChange}
      className={className}
    />
  );
}

/**
 * « Tous » or categories, as a row of chips that scrolls sideways. With
 * `multiple`, each chip is a toggle of its own (ticket #154); without, a
 * chip replaces the category chosen before.
 */
export function CategoryFilter({
  categories,
  value,
  onChange,
  multiple = false,
  className,
}: {
  categories: CategoryView[];
  /** The chosen categories, empty for all. */
  value: readonly string[];
  onChange: (categoryIds: string[]) => void;
  multiple?: boolean;
  className?: string;
}) {
  const choose = (id: string) => {
    if (!multiple) return onChange([id]);
    onChange(
      value.includes(id)
        ? value.filter((chosen) => chosen !== id)
        : [...value, id],
    );
  };
  return (
    <div
      role="group"
      aria-label="Filtrer par catégorie"
      className={cn(
        "-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4",
        className,
      )}
    >
      <Chip pressed={value.length === 0} onClick={() => onChange([])}>
        Tous
      </Chip>
      {categories.map((item) => (
        <Chip
          key={item.id}
          pressed={value.includes(item.id)}
          onClick={() => choose(item.id)}
        >
          <CategoryMark category={item} />
          {item.label}
        </Chip>
      ))}
    </div>
  );
}

/** « Tous » or one course, as a row of chips. */
export function CourseFilter({
  value,
  onChange,
  className,
}: {
  /** The chosen course, `null` for all. */
  value: Course | null;
  onChange: (course: Course | null) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Filtrer par type"
      className={cn("-mx-4 flex gap-2 px-4", className)}
    >
      <Chip pressed={value === null} onClick={() => onChange(null)}>
        Tous
      </Chip>
      {COURSES.map((course) => (
        <Chip
          key={course}
          pressed={course === value}
          onClick={() => onChange(course)}
        >
          {COURSE_FILTER_LABELS[course]}
        </Chip>
      ))}
    </div>
  );
}
