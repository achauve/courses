"use client";

import { cn } from "cn";
import { CalendarDays, History as HistoryIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";
import { BUTTON_OUTLINE } from "@/components/ui/styles";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import { DishDetail } from "@/features/dishes/dish-detail";
import { DishFormPanel } from "@/features/dishes/dish-form-panel";
import { useToday } from "@/features/week/use-today";
import { dayAnchor, mealTitle } from "@/features/week/week-text";
import { useHistory, type History, type MealRef } from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import { HistoryWeekSection, weekTitleId } from "./history-week";
import { WEEKS_PER_PAGE } from "./history-text";
import { ReuseSheet } from "./reuse-sheet";

const TITLE = "Historique";

/** One panel at a time: the meal, then one of its dishes, then its form. */
type Panel =
  | { kind: "meal"; meal: MealRef }
  | { kind: "dish"; dishId: string; meal: MealRef }
  | { kind: "form"; dishId: string; meal: MealRef };

/**
 * The meals already past, by week from Monday to Sunday, the most recent
 * first, however old; older weeks load on demand (design: `historique.html`).
 */
export function HistoryScreen() {
  const today = useToday();
  // The date of the device is unknown while the page is rendered on the
  // server: the history shows up once the page runs on the device.
  if (today === null) return <PageHeader title={TITLE} />;
  return <HistoryOf today={today} />;
}

function HistoryOf({ today }: { today: CivilDate }) {
  const router = useRouter();
  const [weekCount, setWeekCount] = useState(WEEKS_PER_PAGE);
  const loaded = useHistory(today, weekCount);
  // Asking for more weeks is a new query: keep the weeks shown meanwhile.
  const [kept, setKept] = useState<History>();
  if (loaded !== undefined && loaded !== kept) setKept(loaded);
  const history = loaded ?? kept;

  const [panel, setPanel] = useState<Panel | null>(null);
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeCount = useRef(0);
  const dismissNotice = useCallback(() => setNotice(null), []);
  const notify = (notice: Omit<UndoNotice, "id">) => {
    noticeCount.current += 1;
    setNotice({ id: noticeCount.current, ...notice });
  };

  // The first week a click on « Afficher les semaines précédentes » adds
  // takes the focus: the button may be gone once the oldest is shown.
  const focusWeek = useRef<number | null>(null);
  useEffect(() => {
    const week =
      focusWeek.current === null
        ? undefined
        : history?.weeks[focusWeek.current];
    if (week === undefined) return;
    focusWeek.current = null;
    document.getElementById(weekTitleId(week.monday))?.focus();
  }, [history]);

  const meal = panel?.meal;
  const held = meal ? findMeal(history, meal) : undefined;

  const description =
    history === undefined
      ? undefined
      : history.weeks.length === 0
        ? "Aucun repas passé pour l’instant"
        : "Les repas déjà passés, du plus récent au plus ancien";

  return (
    <>
      <PageHeader title={TITLE} description={description} />

      {history && history.weeks.length === 0 ? <EmptyHistory /> : null}
      {history?.weeks.map((week) => (
        <HistoryWeekSection
          key={week.monday}
          week={week}
          today={today}
          onOpenMeal={(meal) => setPanel({ kind: "meal", meal })}
        />
      ))}
      {history?.hasMore ? (
        <p className="mt-4 flex justify-center">
          <Button
            variant="outline"
            className={BUTTON_OUTLINE}
            disabled={loaded === undefined}
            onClick={() => {
              focusWeek.current = history.weeks.length;
              setWeekCount((count) => count + WEEKS_PER_PAGE);
            }}
          >
            Afficher les semaines précédentes
          </Button>
        </p>
      ) : null}

      {panel?.kind === "meal" && held ? (
        <ReuseSheet
          key={`${panel.meal.date}-${panel.meal.slot}`}
          meal={panel.meal}
          items={held.items}
          remarks={held.remarks}
          today={today}
          onClose={() => setPanel(null)}
          onOpenDish={(dishId) =>
            setPanel({ kind: "dish", dishId, meal: panel.meal })
          }
          onReused={(message, target) => {
            setPanel(null);
            notify({
              message,
              actionLabel: "Voir",
              onUndo: () => router.push(`/#${dayAnchor(target.date)}`),
            });
          }}
          onFailed={(message) => {
            setPanel(null);
            notify({ message });
          }}
        />
      ) : null}
      {panel?.kind === "dish" ? (
        <DishDetail
          key={panel.dishId}
          dishId={panel.dishId}
          subtitle={mealTitle(panel.meal.date, panel.meal.slot)}
          // Back to the meal it was opened from.
          onClose={() => setPanel({ kind: "meal", meal: panel.meal })}
          onEdit={(dishId) =>
            setPanel({ kind: "form", dishId, meal: panel.meal })
          }
          onOpenDish={(dishId) =>
            setPanel({ kind: "dish", dishId, meal: panel.meal })
          }
        />
      ) : null}
      {panel?.kind === "form" ? (
        <DishFormPanel
          key={panel.dishId}
          dishId={panel.dishId}
          onClose={() =>
            setPanel({ kind: "dish", dishId: panel.dishId, meal: panel.meal })
          }
          onOpenDish={(dishId) =>
            setPanel({ kind: "dish", dishId, meal: panel.meal })
          }
        />
      ) : null}

      <UndoToast notice={notice} onDismiss={dismissNotice} />
    </>
  );
}

/** What a past meal held, from the weeks shown. */
function findMeal(history: History | undefined, meal: MealRef) {
  for (const week of history?.weeks ?? []) {
    const day = week.days.find((item) => item.date === meal.date);
    if (day) {
      return { items: day.items[meal.slot], remarks: day.remarks[meal.slot] };
    }
  }
  return undefined;
}

function EmptyHistory() {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-input px-6 py-10 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary [&_svg]:size-6">
        <HistoryIcon aria-hidden="true" />
      </span>
      <h2 className="font-display text-xl/7 font-semibold">
        L’historique se remplira tout seul
      </h2>
      <p className="max-w-88 text-sm text-muted-foreground">
        Chaque repas prévu y passe une fois sa journée terminée. Vous y
        retrouverez ce que vous avez cuisiné, semaine après semaine.
      </p>
      <Link
        href="/"
        className={cn(BUTTON_OUTLINE, "mt-3 inline-flex items-center border")}
      >
        <CalendarDays aria-hidden="true" />
        Voir les menus
      </Link>
    </div>
  );
}
