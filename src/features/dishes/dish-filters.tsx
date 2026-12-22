"use client";

import { cn } from "cn";
import { Search, X } from "lucide-react";

import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import type { CategoryView } from "@/lib/local-db/hooks";
import {
  COURSE_FILTER_LABELS,
  COURSES,
  type Course,
} from "@/lib/model/courses";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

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
    <div className={cn("relative", className)}>
      <Search
        aria-hidden="true"
        className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
      />
      <Input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder="Rechercher un plat"
        aria-label="Rechercher un plat"
        autoComplete="off"
        enterKeyHint="search"
        maxLength={LABEL_MAX_LENGTH}
        className={`${FIELD} pr-11 pl-10.5 [&::-webkit-search-cancel-button]:hidden`}
      />
      {value !== "" ? (
        <button
          type="button"
          aria-label="Effacer la recherche"
          onClick={() => onChange("")}
          // cn drops the `relative` of ICON_BUTTON: the button sits over the field.
          className={cn(ICON_BUTTON, "absolute top-0 right-0")}
        >
          <X aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** « Tous » or one category, as a row of chips that scrolls sideways. */
export function CategoryFilter({
  categories,
  value,
  onChange,
  className,
}: {
  categories: CategoryView[];
  /** The chosen category, `null` for all. */
  value: string | null;
  onChange: (categoryId: string | null) => void;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label="Filtrer par catégorie"
      className={cn(
        "-mx-4 flex [scrollbar-width:none] gap-2 overflow-x-auto px-4",
        className,
      )}
    >
      <Chip pressed={value === null} onClick={() => onChange(null)}>
        Tous
      </Chip>
      {categories.map((item) => (
        <Chip
          key={item.id}
          pressed={item.id === value}
          onClick={() => onChange(item.id)}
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
