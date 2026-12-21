"use client";

import { cn } from "cn";
import { CookingPot, List, Plus, Search, Table2, Tags } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  ICON_BUTTON,
} from "@/components/ui/styles";
import {
  useCategories,
  useDeviceSetting,
  useDishes,
  useMealUses,
} from "@/lib/local-db/hooks";
import type { Course } from "@/lib/model/courses";
import { useSyncStatus } from "@/lib/sync-status";
import { useIsDesktop } from "@/lib/use-media-query";

import { useToday } from "@/features/week/use-today";

import { CategoryFilter, CourseFilter, DishSearchField } from "./dish-filters";
import { DishFormPanel } from "./dish-form-panel";
import { DishList } from "./dish-list";
import { DishTable } from "./dish-table";
import { DEFAULT_SORT, type DishSort } from "./dish-table-sort";
import {
  capitalize,
  noDishTitle,
  categoryCountLabel,
  dishCountLabel,
  resultCountLabel,
} from "./dish-text";

const CATEGORIES_PATH = "/plats/categories";

/**
 * Setting of this device (`useDeviceSetting`): « table » for the table, the
 * list otherwise. Never synced, and wiped with the device.
 */
export const DISHES_VIEW_SETTING = "dishesView";
type DishesView = "list" | "table";

/**
 * The form opened over the list. `dishId: null` creates a dish, named `name`
 * when it comes from a search.
 */
type Panel = { dishId: string | null; name?: string };

/**
 * The dishes of the household: the list with its search and its category
 * filter, and over it the form of a dish. A dish opens straight in its form
 * here; the other screens show it in reading first (`DishDetail`).
 */
export function DishesScreen() {
  const [search, setSearch] = useState("");
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [course, setCourse] = useState<Course | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [sort, setSort] = useState<DishSort>(DEFAULT_SORT);

  const isDesktop = useIsDesktop();
  const [storedView, storeView] = useDeviceSetting(DISHES_VIEW_SETTING);
  // The choice made here holds even if it could not be stored.
  const [chosenView, setChosenView] = useState<DishesView | null>(null);
  const view: DishesView =
    chosenView ?? (storedView === "table" ? "table" : "list");
  // Below 1024 px, the list whatever the choice.
  const tableMode = isDesktop && view === "table";
  const chooseView = (next: DishesView) => {
    setChosenView(next);
    storeView(next === "table" ? "table" : null).catch((error: unknown) =>
      console.error(error),
    );
  };

  const today = useToday();
  const uses = useMealUses(tableMode ? today : null);

  const categories = useCategories();
  // A category deleted meanwhile (here or on another device) filters nothing.
  const category = categories?.find((item) => item.id === categoryId) ?? null;
  const list = useDishes({ search, categoryId: category?.id, course });
  const syncStatus = useSyncStatus();

  // The choice of the device is known before anything shows: no list for an
  // instant where the table was chosen.
  const loaded =
    list !== undefined && categories !== undefined && storedView !== undefined;
  const isEmpty = loaded && list.total === 0;
  const query = search.trim();
  const narrowed = query !== "" || category !== null || course !== null;

  const showAll = () => {
    setSearch("");
    setCategoryId(null);
    setCourse(null);
  };
  const newDish = (name?: string) => setPanel({ dishId: null, name });
  const closePanel = () => setPanel(null);

  let description: ReactNode;
  if (loaded) {
    description = isEmpty ? (
      "Aucun plat pour l’instant"
    ) : (
      <p className="flex flex-wrap gap-x-2 lg:gap-x-1.5">
        <span>{dishCountLabel(list.total)}</span>
        <span aria-hidden="true" className="hidden lg:inline">
          ·
        </span>
        <span>{categoryCountLabel(categories.length)}</span>
      </p>
    );
  }

  return (
    <>
      <PageHeader
        title="Plats"
        description={description}
        actions={
          <>
            {isDesktop ? (
              <ViewSwitch view={view} onChange={chooseView} />
            ) : null}
            <Link
              href={CATEGORIES_PATH}
              className={cn(
                buttonVariants({ variant: "outline" }),
                BUTTON_OUTLINE,
              )}
            >
              <Tags aria-hidden="true" />
              Catégories
            </Link>
            <Button className={BUTTON_PRIMARY} onClick={() => newDish()}>
              <Plus aria-hidden="true" />
              Nouveau plat
            </Button>
          </>
        }
      />

      {/* The table takes the whole width of the screen (`.main--table`). */}
      {tableMode ? <span hidden data-wide /> : null}

      {loaded && !isEmpty ? (
        <>
          <div className="mt-3 flex flex-col gap-1 lg:mt-5 lg:flex-row lg:flex-wrap lg:items-start lg:gap-x-4 lg:gap-y-1">
            <div className="flex items-center gap-1 lg:flex-[0_0_20rem]">
              <DishSearchField
                value={search}
                onChange={setSearch}
                className="flex-1"
              />
              {/* Mobile: by the search; on desktop, the header has the button. */}
              <Link
                href={CATEGORIES_PATH}
                aria-label="Gérer les catégories"
                className={cn(ICON_BUTTON, "-mr-1.5 lg:hidden")}
              >
                <Tags aria-hidden="true" />
              </Link>
            </div>
            <CategoryFilter
              categories={categories}
              value={category?.id ?? null}
              onChange={setCategoryId}
              className="lg:mx-0 lg:flex-wrap lg:gap-y-0 lg:overflow-visible lg:px-0"
            />
            <CourseFilter
              value={course}
              onChange={setCourse}
              className="lg:mx-0 lg:basis-full lg:px-0"
            />
          </div>

          {narrowed && list.dishes.length > 0 ? (
            <p
              role="status"
              className="mt-1 flex min-h-11 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
            >
              {resultCountLabel(list.dishes.length, list.total)}
              <button
                type="button"
                onClick={showAll}
                className="min-h-11 font-semibold text-primary underline underline-offset-4"
              >
                Tout afficher
              </button>
            </p>
          ) : null}

          {list.dishes.length > 0 && tableMode ? (
            uses !== undefined && today !== null ? (
              <DishTable
                dishes={list.dishes}
                uses={uses}
                today={today}
                categories={categories}
                sort={sort}
                onSortChange={setSort}
                showPending={syncStatus !== "synced"}
                onOpen={(dish) => setPanel({ dishId: dish.id })}
              />
            ) : null
          ) : list.dishes.length > 0 ? (
            <DishList
              dishes={list.dishes}
              showPending={syncStatus !== "synced"}
              onOpen={(dish) => setPanel({ dishId: dish.id })}
            />
          ) : query !== "" ? (
            <EmptyState
              icon={<Search aria-hidden="true" />}
              title={noDishTitle(query, category, course)}
              text="Vérifiez l’orthographe, ou ajoutez-le à vos plats."
            >
              <Button
                className={BUTTON_PRIMARY}
                onClick={() => newDish(capitalize(query))}
              >
                <Plus aria-hidden="true" />
                Créer « {capitalize(query)} »
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Search aria-hidden="true" />}
              title={noDishTitle("", category, course)}
              text={
                category === null
                  ? "Les plats de ce type s’afficheront ici."
                  : course === null
                    ? "Les plats rangés dans cette catégorie s’afficheront ici."
                    : "Les plats de ce type rangés dans cette catégorie s’afficheront ici."
              }
            >
              <Button
                variant="outline"
                className={BUTTON_OUTLINE}
                onClick={showAll}
              >
                Tout afficher
              </Button>
            </EmptyState>
          )}
        </>
      ) : null}

      {isEmpty ? (
        <EmptyState
          icon={<CookingPot aria-hidden="true" />}
          title="Votre carnet de plats est vide"
          text="Ajoutez les plats que vous cuisinez souvent : vous les retrouverez ici pour composer vos menus et vos listes de courses."
        >
          <Button className={BUTTON_PRIMARY} onClick={() => newDish()}>
            <Plus aria-hidden="true" />
            Ajouter un premier plat
          </Button>
        </EmptyState>
      ) : null}

      {/* Mobile: the button floats above the tab bar. */}
      {loaded && !isEmpty ? (
        <>
          <div aria-hidden="true" className="h-16 lg:hidden" />
          <Button
            className="fixed right-[max(1rem,env(safe-area-inset-right))] bottom-[calc(4.5rem+env(safe-area-inset-bottom)+0.75rem)] z-20 h-13 gap-2 rounded-full pr-4.5 pl-3.5 text-sm font-semibold shadow-md hover:bg-primary/90 lg:hidden [&_svg:not([class*='size-'])]:size-5"
            onClick={() => newDish()}
          >
            <Plus aria-hidden="true" />
            Nouveau plat
          </Button>
        </>
      ) : null}

      {panel ? (
        <DishFormPanel
          key={panel.dishId ?? "new"}
          dishId={panel.dishId}
          initialName={panel.name}
          onClose={closePanel}
          // From the table, on the right: the table stays in sight.
          side={tableMode}
          // The original of a conflict copy opens in its form too.
          onOpenDish={(dishId) => setPanel({ dishId })}
        />
      ) : null}
    </>
  );
}

type EmptyStateProps = {
  icon: ReactNode;
  title: string;
  text: string;
  children: ReactNode;
};

function EmptyState({ icon, title, text, children }: EmptyStateProps) {
  return (
    <div className="mt-4 flex flex-col items-center gap-2 rounded-xl border border-dashed border-input px-6 py-10 text-center">
      <span className="grid size-14 place-items-center rounded-full bg-accent text-primary [&_svg]:size-6">
        {icon}
      </span>
      <h2 className="font-display text-xl/7 font-semibold">{title}</h2>
      <p className="max-w-88 text-sm text-muted-foreground">{text}</p>
      <div className="mt-3">{children}</div>
    </div>
  );
}

type ViewSwitchProps = {
  view: DishesView;
  onChange: (view: DishesView) => void;
};

const VIEW_CHOICE =
  "inline-flex min-h-11 items-center gap-1.5 rounded-[calc(var(--radius)-3px)] px-3.5 text-sm font-semibold text-muted-foreground transition-colors hover:bg-accent hover:text-foreground aria-pressed:bg-secondary aria-pressed:text-foreground [&_svg]:size-4";

/** Liste or Tableau (`.viewswitch`), from 1024 px only. */
function ViewSwitch({ view, onChange }: ViewSwitchProps) {
  return (
    <div
      role="group"
      aria-label="Affichage des plats"
      className="mr-2 inline-flex rounded-lg border border-input bg-card p-0.5"
    >
      <button
        type="button"
        aria-pressed={view === "list"}
        onClick={() => onChange("list")}
        className={VIEW_CHOICE}
      >
        <List aria-hidden="true" />
        Liste
      </button>
      <button
        type="button"
        aria-pressed={view === "table"}
        onClick={() => onChange("table")}
        className={VIEW_CHOICE}
      >
        <Table2 aria-hidden="true" />
        Tableau
      </button>
    </div>
  );
}
