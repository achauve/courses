"use client";

import { cn } from "cn";
import { CookingPot, Plus, Search, Tags } from "lucide-react";
import Link from "next/link";
import {
  useCallback,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  BUTTON_OUTLINE,
  BUTTON_PRIMARY,
  ICON_BUTTON,
} from "@/components/ui/styles";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import {
  useCategories,
  useDish,
  useDishes,
  useLocalStore,
  useMealUses,
  type DishView,
} from "@/lib/local-db/hooks";
import type { Course } from "@/lib/model/courses";
import { useSyncStatus } from "@/lib/sync-status";
import { useKeptRows } from "@/lib/use-kept-rows";
import { useIsDesktop } from "@/lib/use-media-query";

import { useToday } from "@/features/week/use-today";
import { quoted } from "@/lib/quote";

import { CategoryFilter, CourseFilter, DishSearchField } from "./dish-filters";
import { selectedCountLabel } from "./bulk-text";
import { DishBulkActions } from "./dish-bulk-actions";
import { DishFormPanel } from "./dish-form-panel";
import { DishList } from "./dish-list";
import { DishTable, type EditingCell } from "./dish-table";
import { DEFAULT_SORT, type DishSort } from "./dish-table-sort";
import { MergeDishes } from "./merge-dishes";
import { MERGE_UNDO_FAILED } from "./merge-text";
import {
  capitalize,
  noDishTitle,
  noFilteredDishText,
  categoryCountLabel,
  dishCountLabel,
  resultCountLabel,
} from "./dish-text";

const CATEGORIES_PATH = "/plats/categories";
const NO_DISHES: DishView[] = [];
const idOf = (dish: DishView) => dish.id;

/**
 * The form opened over the list. `dishId: null` creates a dish, named `name`
 * when it comes from a search.
 */
type Panel = { dishId: string | null; name?: string };

/**
 * The dishes of the household, with their search and their filters: the
 * table from 1024 px, the list below, and over them the form of a dish. The
 * view follows the width of the window, live. A dish opens straight in its
 * form here; the other screens show it in reading first (`DishDetail`).
 */
export function DishesScreen() {
  const [search, setSearch] = useState("");
  const [categoryIds, setCategoryIds] = useState<readonly string[]>([]);
  const [course, setCourse] = useState<Course | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [sort, setSort] = useState<DishSort>(DEFAULT_SORT);
  /** The dish, or the two dishes, being merged. */
  const [merging, setMerging] = useState<
    ComponentProps<typeof MergeDishes>["dishes"] | null
  >(null);
  const store = useLocalStore();

  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeCount = useRef(0);
  const notify = useCallback((message: string, onUndo?: () => void) => {
    noticeCount.current += 1;
    setNotice({ id: noticeCount.current, message, onUndo });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  // From 1024 px, where the table has its room; `false` until the width is
  // known, while the dishes are not shown yet.
  const tableMode = useIsDesktop();

  const today = useToday();
  const uses = useMealUses(tableMode ? today : null);

  const categories = useCategories();
  // The categories checked, all required (ticket #154), in the order of the
  // chips. One deleted meanwhile (here or on another device) filters nothing,
  // and leaves the filter at the next change.
  const chosen = useMemo(
    () => categories?.filter((item) => categoryIds.includes(item.id)) ?? [],
    [categories, categoryIds],
  );
  const chosenIds = useMemo(() => chosen.map((item) => item.id), [chosen]);
  const list = useDishes({ search, categoryIds: chosenIds, course });
  const syncStatus = useSyncStatus();
  const shown = list?.dishes ?? NO_DISHES;

  // The dish of the cell being edited stays in the table, with what is typed
  // in it, once deleted or out of the filter (ticket #190).
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const editedId = tableMode ? (editing?.dishId ?? null) : null;
  const tableDishes = useKeptRows(
    shown,
    editedId === null ? [] : [editedId],
    idOf,
    useDish(editedId),
  );

  // The dishes checked for a bulk action, in table mode only. Only shown
  // dishes stay checked: one deleted, or hidden by the search or a filter,
  // leaves the selection, so that an action never reaches a dish out of
  // sight; so does every dish when the window goes below 1024 px. A change
  // of sort keeps it.
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const selecting = tableMode && list !== undefined;
  const selected = useMemo(
    () => (selecting ? shown.filter((dish) => selectedIds.has(dish.id)) : []),
    [selecting, shown, selectedIds],
  );
  // While the dishes load again, the selection waits for them.
  if ((selecting || !tableMode) && selected.length !== selectedIds.size) {
    setSelectedIds(new Set(selected.map((dish) => dish.id)));
  }
  const clearSelection = () => setSelectedIds(new Set());

  const loaded = list !== undefined && categories !== undefined;
  const isEmpty = loaded && list.total === 0 && tableDishes.length === 0;
  const query = search.trim();
  const narrowed = query !== "" || chosen.length > 0 || course !== null;

  const showAll = () => {
    setSearch("");
    setCategoryIds([]);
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
              value={chosenIds}
              onChange={setCategoryIds}
              multiple
              className="lg:mx-0 lg:flex-wrap lg:gap-y-0 lg:overflow-visible lg:px-0"
            />
            <CourseFilter
              value={course}
              onChange={setCourse}
              className="lg:mx-0 lg:basis-full lg:px-0"
            />
          </div>

          {narrowed && shown.length > 0 ? (
            <p
              role="status"
              className="mt-1 flex min-h-11 flex-wrap items-center gap-x-2 text-sm text-muted-foreground"
            >
              {resultCountLabel(shown.length, list.total)}
              <button
                type="button"
                onClick={showAll}
                className="min-h-11 font-semibold text-primary underline underline-offset-4"
              >
                Tout afficher
              </button>
            </p>
          ) : null}

          {tableDishes.length > 0 && tableMode ? (
            uses !== undefined && today !== null ? (
              <DishTable
                dishes={tableDishes}
                editing={editing}
                onEditingChange={setEditing}
                uses={uses}
                today={today}
                categories={categories}
                sort={sort}
                onSortChange={setSort}
                showPending={syncStatus !== "synced"}
                onOpen={(dish) => setPanel({ dishId: dish.id })}
                selection={{ selected: selectedIds, onChange: setSelectedIds }}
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
              title={noDishTitle(query, chosen, course)}
              text="Vérifiez l’orthographe, ou ajoutez-le à vos plats."
            >
              <Button
                className={BUTTON_PRIMARY}
                onClick={() => newDish(capitalize(query))}
              >
                <Plus aria-hidden="true" />
                Créer {quoted(capitalize(query))}
              </Button>
            </EmptyState>
          ) : (
            <EmptyState
              icon={<Search aria-hidden="true" />}
              title={noDishTitle("", chosen, course)}
              text={noFilteredDishText(chosen.length, course !== null)}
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

      {tableMode && today !== null && categories !== undefined ? (
        <>
          <DishBulkActions
            dishes={selected}
            categories={categories}
            today={today}
            onClear={clearSelection}
            onMerge={() => {
              const [first, second] = selected;
              setMerging(second === undefined ? [first] : [first, second]);
            }}
            notify={notify}
          />
          <p aria-live="polite" className="sr-only">
            {selected.length > 0 ? selectedCountLabel(selected.length) : ""}
          </p>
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
          onMerge={(dish) => {
            closePanel();
            setMerging([dish]);
          }}
          // The original of a conflict copy opens in its form too.
          onOpenDish={(dishId) => setPanel({ dishId })}
        />
      ) : null}

      {merging && today !== null ? (
        <MergeDishes
          dishes={merging}
          today={today}
          onClose={() => setMerging(null)}
          onMerged={(message, merge) => {
            setMerging(null);
            notify(message, () => {
              store.dishes.undoMerge(merge).catch((error: unknown) => {
                console.error(error);
                notify(MERGE_UNDO_FAILED);
              });
            });
          }}
          onFailed={(message) => {
            setMerging(null);
            notify(message);
          }}
        />
      ) : null}

      <UndoToast
        notice={notice}
        onDismiss={dismissNotice}
        // Above the bar while it is there: two lines, then one from 1280 px.
        className={
          selected.length > 0 ? "lg:bottom-36 xl:bottom-24" : undefined
        }
      />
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
