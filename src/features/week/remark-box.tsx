"use client";

import { cn } from "cn";
import { MessageSquareText } from "lucide-react";

import { PendingMark } from "@/features/dishes/dish-badges";
import type { MealRef, MealRemarkEntry } from "@/lib/local-db/hooks";

import { REMARK_ACTION, remarkElementId, remarkPrefix } from "./week-text";

/**
 * The note of a meal (« 6 personnes, invités »): upright, in a tinted box
 * after the dishes, so that it is not read as a line of the menu. Always in
 * full, on as many lines as it takes. A tap opens its panel.
 */
export function RemarkBox({
  meal,
  entry,
  isToday,
  onOpen,
}: {
  meal: MealRef;
  entry: MealRemarkEntry;
  isToday: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      id={remarkElementId(entry.remark.id)}
      aria-haspopup="dialog"
      className={cn(
        "mb-1.5 flex min-h-11 w-fit max-w-full items-start gap-2 rounded-md p-3 text-left text-sm/5 wrap-anywhere transition-colors duration-150 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
        isToday
          ? "bg-today-border/28 hover:bg-today-border/55"
          : "bg-muted hover:bg-accent",
      )}
      onClick={onOpen}
    >
      <MessageSquareText
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground"
      />
      <span>
        <span className="sr-only">{remarkPrefix(meal.date, meal.slot)}</span>{" "}
        {entry.remark.label}
        {entry.pending ? (
          <span className="ml-1 inline-flex align-[-0.1875rem]">
            <PendingMark />
          </span>
        ) : null}
        <span className="sr-only">. {REMARK_ACTION}</span>
      </span>
    </button>
  );
}
