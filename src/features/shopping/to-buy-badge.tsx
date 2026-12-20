"use client";

import { cn } from "cn";

import { useToday } from "@/features/week/use-today";
import { useShoppingList } from "@/lib/local-db/hooks";

import { toBuyBadgeLabel } from "./shopping-text";

/** Number of lines of the shopping list still to buy; 0 while unknown. */
export function useToBuyCount(): number {
  const today = useToday();
  return useShoppingList(today ?? "0000-01-01")?.remainingCount ?? 0;
}

/**
 * The number of articles to buy (`.count`), on the Courses tab, in the
 * sidebar and on the shortcut of the week view. Nothing at zero. The number
 * is read « 23 articles à acheter » by screen readers.
 */
export function ToBuyBadge({
  className,
  spoken = true,
}: {
  className?: string;
  /** False when `ToBuySpoken` is placed apart, after the name of the link. */
  spoken?: boolean;
}) {
  const count = useToBuyCount();
  if (count === 0) return null;
  return (
    <>
      <span
        aria-hidden="true"
        data-to-buy-count={count}
        className={cn(
          "inline-grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1.5 text-xs/none font-bold text-primary-foreground tabular-nums",
          className,
        )}
      >
        {count}
      </span>
      {spoken ? <ToBuySpoken /> : null}
    </>
  );
}

/** « 32 articles à acheter », for screen readers only; nothing at zero. */
export function ToBuySpoken() {
  const count = useToBuyCount();
  if (count === 0) return null;
  return <span className="sr-only"> {toBuyBadgeLabel(count)}</span>;
}
