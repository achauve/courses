import { cn } from "cn";

import type { DayMeals } from "@/lib/local-db/queries";
import type { CivilDate } from "@/lib/model/dates";

import {
  dayAnchor,
  dayNumber,
  dayPlanLabel,
  shortDayName,
  SLOTS,
} from "./week-text";

/**
 * Mobile only: the seven days, stuck at the top while the week scrolls. Two
 * dots per day, lunch then dinner, full when the meal is planned; a tap
 * scrolls to the day.
 */
export function WeekStrip({
  days,
  today,
}: {
  days: DayMeals[];
  today: CivilDate;
}) {
  return (
    <nav
      aria-label="Jours de la semaine"
      className="sticky top-[env(safe-area-inset-top)] z-20 -mx-4 mt-3 grid grid-cols-7 gap-1 bg-background px-4 py-2 after:pointer-events-none after:absolute after:inset-x-0 after:top-full after:h-3 after:bg-linear-to-b after:from-background after:to-transparent lg:hidden"
    >
      {days.map((day) => {
        const isToday = day.date === today;
        return (
          <a
            key={day.date}
            href={`#${dayAnchor(day.date)}`}
            aria-current={isToday ? "date" : undefined}
            className={cn(
              "flex min-h-15 flex-col items-center justify-center gap-0.5 rounded-[calc(var(--radius)+2px)] text-foreground hover:bg-accent",
              isToday && "bg-primary text-primary-foreground hover:bg-primary",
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
    </nav>
  );
}
