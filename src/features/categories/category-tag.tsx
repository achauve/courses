import { cn } from "cn";

import type { Category } from "@/lib/local-db/hooks";

import { isCategoryIcon } from "@/lib/model/schema";

import {
  CATEGORY_ICON_COMPONENTS,
  HUE_TEXT,
  TAG_COLOR,
} from "./category-style";

type CategoryLook = Pick<Category, "label" | "color" | "icon">;

/**
 * A category as it appears everywhere (`.tag`): its name on its hue, after
 * its pictogram when it has one. The name is always written, so that the
 * tag reads without the color: in full, unless it is wider than its line.
 */
export function CategoryTag({ category }: { category: CategoryLook }) {
  // None for a pictogram only a later version knows how to draw.
  const Icon = isCategoryIcon(category.icon)
    ? CATEGORY_ICON_COMPONENTS[category.icon]
    : null;
  return (
    <span
      className={cn(
        "inline-flex h-6 max-w-full items-center gap-1 rounded-full border border-current/22 pr-2 text-xs/none font-semibold whitespace-nowrap",
        Icon ? "pl-1.5" : "pl-2",
        TAG_COLOR[category.color],
      )}
    >
      {Icon ? <Icon aria-hidden="true" className="size-3.5 flex-none" /> : null}
      <span className="min-w-0 truncate leading-4">{category.label}</span>
    </span>
  );
}

/** The categories of a dish, in the display order of the local database. */
export function CategoryTags({ categories }: { categories: Category[] }) {
  return categories.map((category) => (
    <CategoryTag key={category.id} category={category} />
  ));
}

/**
 * What stands for a category in front of its name on a chip: its pictogram,
 * in the color of the chip as in the mockups, or a dot of its hue when it has
 * none.
 */
export function CategoryMark({ category }: { category: CategoryLook }) {
  // None for a pictogram only a later version knows how to draw.
  const Icon = isCategoryIcon(category.icon)
    ? CATEGORY_ICON_COMPONENTS[category.icon]
    : null;
  if (Icon) return <Icon aria-hidden="true" />;
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-2.5 flex-none rounded-full bg-current",
        HUE_TEXT[category.color],
        // On a pressed chip, the dot takes the color of its text.
        "in-aria-pressed:text-primary-foreground",
      )}
    />
  );
}
