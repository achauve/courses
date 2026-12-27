"use client";

import { SearchField } from "@/components/ui/search-field";

import { foundLabel } from "./search-list";

/**
 * The field that searches the articles of the list (ticket #274). It only
 * holds the text: the screen filters what it shows, so the field can be
 * placed anywhere on it.
 */
export function ShoppingSearch({
  value,
  onChange,
  found,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  /** How many articles match, null without a search. */
  found: number | null;
  className?: string;
}) {
  return (
    <div role="search" className={className}>
      <SearchField
        label="Rechercher un article"
        value={value}
        onChange={onChange}
      />
      <p role="status" className="sr-only">
        {found === null ? "" : foundLabel(found)}
      </p>
    </div>
  );
}
