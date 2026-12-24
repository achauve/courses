import { cn } from "cn";

import type { DayMeals } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import {
  dayAnchor,
  dayNumber,
  dayPlanLabel,
  isMonday,
  shortDayName,
  SLOTS,
} from "./week-text";

/**
 * Mobile only: the days of the period, stuck at the top while the days
 * scroll. Two dots per day, lunch then dinner, full when the meal is
 * planned; a tap scrolls to the day. Seven fill the width; a longer period
 * (ticket #127) scrolls sideways, today first, half of the eighth day showing
 * that more follow, with a mark where each new week starts.
 */
export function WeekStrip({
  days,
  today,
}: {
  days: DayMeals[];
  today: CivilDate;
}) {
  const scrolls = days.length > 7;
  return (
    <nav
      aria-label="Jours prévus"
      className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 mt-3 bg-background py-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent lg:hidden"
    >
      <div
        // `relative`: the texts for screen readers are positioned from here, so
        // they scroll with the days. Without it they are laid out on the page,
        // past its right edge, and the whole page scrolls sideways (#186).
        className={cn(
          "relative px-4",
          scrolls
            ? "flex snap-x scroll-px-4 [scrollbar-width:none] gap-1 overflow-x-auto overscroll-x-contain"
            : "grid grid-cols-7 gap-1",
        )}
      >
        {days.map((day, index) => {
          const isToday = day.date === today;
          const weekStart = scrolls && index > 0 && isMonday(day.date);
          return (
            <a
              key={day.date}
              href={`#${dayAnchor(day.date)}`}
              aria-current={isToday ? "date" : undefined}
              className={cn(
                "flex min-h-15 flex-col items-center justify-center gap-0.5 rounded-[calc(var(--radius)+2px)] text-foreground hover:bg-accent",
                // Seven and a half to the width: the half says more days follow.
                scrolls && "w-[calc((100%-1.75rem)/7.5)] flex-none snap-start",
                weekStart &&
                  "relative ml-1.5 before:absolute before:inset-y-2 before:-left-1.5 before:w-px before:bg-border",
                isToday &&
                  "bg-primary text-primary-foreground hover:bg-primary",
              )}
            >
              <span
                className={cn(
                  "text-xs/4 font-medium",
                  isToday ? "text-inherit" : "text-muted-foreground",
                )}
              >
                {shortDayName(day.date)}
              </span>
              <span className="text-lg/[1.375rem] font-semibold tabular-nums">
                {dayNumber(day.date)}
              </span>
              <span aria-hidden="true" className="flex h-1.5 gap-0.75">
                {SLOTS.map((slot) => (
                  <i
                    key={slot}
                    className={cn(
                      "size-1.5 rounded-full",
                      day[slot].length > 0
                        ? isToday
                          ? "bg-primary-foreground"
                          : "bg-muted-foreground"
                        : isToday
                          ? "bg-primary-foreground/30"
                          : "bg-border",
                    )}
                  />
                ))}
              </span>
              <span className="sr-only">
                {isToday ? "aujourd’hui, " : ""}
                {dayPlanLabel(day)}
              </span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}
