"use client";

import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Check,
  Copy,
  ExternalLink,
  Minus,
  PanelRightOpen,
  Plus,
} from "lucide-react";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import {
  NO_MEAL_USE,
  useLocalStore,
  type Category,
  type CategoryView,
  type DishView,
  type MealUse,
} from "@/lib/local-db/hooks";
import type { DishChanges } from "@/lib/local-db/store";
import { COURSE_LABELS, showsCourse } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { isCategoryIcon } from "@/lib/model/schema";

import {
  CATEGORY_ICON_COMPONENTS,
  HUE_TEXT,
  TAG_COLOR,
} from "@/features/categories/category-style";

import { ConflictFlag, PendingMark } from "./dish-badges";
import {
  DishCellEditor,
  type DishCellEditorKind,
  type EditEnd,
} from "./dish-cell-editors";
import { similarGroupTitle } from "./cleanup-filters";
import { mealDayLabel } from "./dish-text";
import {
  nextSort,
  recipeHost,
  sortDishes,
  type DishSort,
  type DishSortKey,
} from "./dish-table-sort";
import { moveInGrid, type GridCell } from "./grid-keys";
import type { SimilarNameGroup } from "./similar-names";

/** What a cell shows of its dish. */
export interface DishCellContext {
  dish: DishView;
  /** Its meals; `NO_MEAL_USE` for a dish in none. */
  use: MealUse;
  today: CivilDate;
  /** Whether its changes still wait to be sent, and should say so. */
  pending: boolean;
  /** Checked for a bulk action (ticket #107). */
  selected: boolean;
}

/**
 * A column of the table. The table is built from this list: a column of
 * check boxes is one more entry here, not a change of the table.
 */
export interface DishTableColumn {
  key: string;
  header: string;
  /** What a click on its header sorts on; none: a header without sorting. */
  sortKey?: DishSortKey;
  /** The name of the dish: the header of its row (`rowheader`). */
  rowHeader?: boolean;
  /** Width of its `<col>`, at 1024 px then from 1280 px; none: the rest. */
  width?: string;
  /** Figures, on the right of the cell. */
  numeric?: boolean;
  /** Computed from the meals: `aria-readonly`, whatever later tickets edit. */
  readOnly?: boolean;
  /**
   * What edits the cell in place (`DishCellEditor`): a click, Enter, F2, or
   * a letter typed for the name and the link, open it.
   */
  edit?: DishCellEditorKind;
  /**
   * What Enter, and a click on the cell, do: « open » opens the dish in the
   * panel, « select » checks or unchecks it.
   */
  action?: "open" | "select";
  render: (context: DishCellContext) => ReactNode;
}

const MUTED = "text-muted-foreground";

/** A check box of the table (`.dcheck`): a 44 px target, an 18 px box. */
function CheckBox({
  checked,
  label,
}: {
  checked: boolean | "mixed";
  label: string;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      tabIndex={-1}
      className="mx-auto grid size-11 place-items-center outline-none"
    >
      <span
        className={cn(
          "grid size-4.5 place-items-center rounded-[5px] border-2 border-input bg-card text-primary-foreground [&_svg]:size-3.5",
          checked !== false && "border-primary bg-primary",
        )}
      >
        {checked === "mixed" ? (
          <Minus aria-hidden="true" strokeWidth={3} />
        ) : checked ? (
          <Check aria-hidden="true" strokeWidth={3} />
        ) : null}
      </span>
    </button>
  );
}

const SELECT_KEY = "select";

/** The column of check boxes, first when the table has a selection. */
const SELECT_COLUMN: DishTableColumn = {
  key: SELECT_KEY,
  header: "",
  width: "w-11",
  action: "select",
  render: ({ dish, selected }) => (
    <CheckBox checked={selected} label={`Sélectionner ${dish.name}`} />
  ),
};

/** The columns of the table, in their order (`design/README.md`). */
export const DISH_TABLE_COLUMNS: readonly DishTableColumn[] = [
  {
    key: "name",
    sortKey: "name",
    rowHeader: true,
    header: "Nom",
    edit: "name",
    render: ({ dish, pending }) => (
      <span className="flex min-w-0 items-center gap-1.5">
        <span title={dish.name} className="truncate">
          {dish.name}
        </span>
        {pending ? <PendingMark /> : null}
        <ConflictFlag row={dish} compact />
      </span>
    ),
  },
  {
    key: "course",
    sortKey: "course",
    header: "Type",
    width: "w-22 xl:w-23",
    edit: "course",
    // « Plat », the default, in grey: a starter and a dessert stand out.
    render: ({ dish }) => (
      <span className={showsCourse(dish.course) ? undefined : MUTED}>
        {COURSE_LABELS[dish.course]}
      </span>
    ),
  },
  {
    key: "categories",
    sortKey: "categories",
    header: "Catégories",
    width: "w-20 xl:w-42",
    edit: "categories",
    render: ({ dish }) =>
      dish.categories.length === 0 ? (
        <span className={MUTED}>Aucune</span>
      ) : (
        <span className="flex gap-1 overflow-hidden">
          {dish.categories.map((category) => (
            <CompactCategoryTag key={category.id} category={category} />
          ))}
        </span>
      ),
  },
  {
    key: "ingredients",
    sortKey: "ingredients",
    header: "Ingrédients",
    width: "w-24",
    action: "open",
    render: ({ dish }) => (
      <span className="flex items-center gap-1.5">
        {dish.ingredients.length === 0 ? (
          <span className={MUTED}>Aucun</span>
        ) : (
          <span className="tabular-nums">{dish.ingredients.length}</span>
        )}
        <PanelRightOpen
          aria-hidden="true"
          className="size-4 flex-none text-muted-foreground opacity-0 group-hover/row:opacity-100 group-focus/cell:opacity-100"
        />
      </span>
    ),
  },
  {
    key: "recipe",
    sortKey: "recipe",
    header: "Recette",
    width: "w-19 xl:w-35",
    edit: "recipe",
    render: ({ dish }) => {
      const host = recipeHost(dish.recipeUrl);
      if (host === null) {
        return (
          <>
            <span className={cn(MUTED, "group-hover/cell:hidden")}>
              <span aria-hidden="true">—</span>
              <span className="sr-only">Aucun lien</span>
            </span>
            {/* What a click does, under the pointer. */}
            <span
              aria-hidden="true"
              className="hidden items-center gap-1 font-medium text-primary group-hover/cell:inline-flex"
            >
              <Plus className="size-3.5 flex-none" />
              <span className="truncate">Ajouter un lien</span>
            </span>
          </>
        );
      }
      return (
        <span className="flex max-w-full items-center" title={dish.recipeUrl!}>
          {/* Only the icon opens the recipe: a click on the rest of the cell
              edits the link. */}
          <a
            href={dish.recipeUrl!}
            target="_blank"
            rel="noopener noreferrer"
            // The cell holds the focus, and Enter edits it: the link opens
            // with the mouse.
            tabIndex={-1}
            aria-label={`Recette sur ${host}, dans un nouvel onglet`}
            className="-my-1 -ml-1.5 grid size-7 flex-none cursor-pointer place-items-center rounded-md text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          >
            <ExternalLink aria-hidden="true" className="size-3.5" />
          </a>
          {/* At 1024 px, « Lien »; the site from 1280 px. */}
          <span className="truncate xl:hidden">Lien</span>
          <span className="hidden truncate xl:inline">{host}</span>
        </span>
      );
    },
  },
  {
    key: "meals",
    sortKey: "meals",
    header: "Repas",
    width: "w-20",
    numeric: true,
    readOnly: true,
    render: ({ use }) => <span className="tabular-nums">{use.count}</span>,
  },
  {
    key: "last",
    sortKey: "last",
    header: "Dernier",
    width: "w-23 xl:w-26",
    readOnly: true,
    render: ({ use, today }) => {
      if (use.lastDate !== null) return mealDayLabel(use.lastDate, today);
      if (use.nextDate !== null) {
        return (
          <span className={cn("inline-flex items-center gap-1", MUTED)}>
            <CalendarDays aria-hidden="true" className="size-3.5 flex-none" />
            <span className="sr-only">Prévu le </span>
            {mealDayLabel(use.nextDate, today)}
          </span>
        );
      }
      return <span className={MUTED}>Jamais</span>;
    },
  },
];

/**
 * A category in a cell: its pictogram (or a dot of its hue), and its name
 * from 1280 px. At 1024 px the name shows on hover and is still read.
 */
function CompactCategoryTag({ category }: { category: Category }) {
  const Icon = isCategoryIcon(category.icon)
    ? CATEGORY_ICON_COMPONENTS[category.icon]
    : null;
  return (
    <span
      title={category.label}
      className={cn(
        "inline-flex h-6 flex-none items-center gap-1 rounded-full border border-current/22 px-1.5 text-xs/none font-semibold whitespace-nowrap xl:pr-2",
        TAG_COLOR[category.color],
      )}
    >
      {Icon ? (
        <Icon aria-hidden="true" className="size-3.5" />
      ) : (
        <span
          aria-hidden="true"
          className={cn(
            "size-2.5 rounded-full bg-current xl:hidden",
            HUE_TEXT[category.color],
          )}
        />
      )}
      <span className="sr-only xl:not-sr-only">{category.label}</span>
    </span>
  );
}

/** The cell that holds the focus: a dish (null: the header) and a column. */
interface ActiveCell {
  dishId: string | null;
  column: number;
  /** Its row when it was last met, for a dish since filtered out. */
  row: number;
}

const START: ActiveCell = { dishId: null, column: 0, row: 0 };

/** `data-cell` of the element that takes the focus in a cell. */
const cellKey = (row: number, column: number) => `${row}:${column}`;

function readCell(element: Element | null): GridCell | null {
  const key = element?.closest("[data-cell]")?.getAttribute("data-cell");
  if (!key) return null;
  const [row, column] = key.split(":").map(Number);
  return { row: row!, column: column! };
}

type DishTableProps = {
  /** The dishes left by the search and the filters, in any order. */
  dishes: DishView[];
  uses: Map<string, MealUse>;
  today: CivilDate;
  /** Every category of the household, for the cell of the categories. */
  categories: readonly CategoryView[];
  sort: DishSort;
  onSortChange: (sort: DishSort) => void;
  /** Show which dishes still wait to be sent (offline, sync error). */
  showPending: boolean;
  /** Opens the form of the dish, in the panel on the right. */
  onOpen: (dish: DishView) => void;
  columns?: readonly DishTableColumn[];
  /**
   * « Noms proches » (ticket #108): the dishes in these groups, each under
   * its title, in this order and without sort. `dishes` is then not read.
   */
  groups?: readonly SimilarNameGroup<DishView>[];
  /**
   * The dishes checked for a bulk action (ticket #107): adds the column of
   * check boxes, first. `onChange` receives the new set.
   */
  selection?: {
    selected: ReadonlySet<string>;
    onChange: (selected: Set<string>) => void;
  };
};

/** The cell being edited, and the letter that opened it, if any. */
interface EditingCell {
  dishId: string;
  column: number;
  typed?: string;
}

/** A letter, a digit, a sign: what starts the edit of a text cell. */
const isTyping = (event: KeyboardEvent) =>
  event.key.length === 1 &&
  event.key !== " " &&
  !event.ctrlKey &&
  !event.metaKey &&
  !event.altKey;

/**
 * The dishes as a table, from 1024 px: one row per dish, sorted by a click on
 * a header. It is an ARIA grid: one stop of the Tab key for the whole table,
 * then the arrows from cell to cell (`moveInGrid`), headers included; Enter
 * sorts on a header, or does the action of a cell.
 *
 * The name, the course, the categories and the link edit in place, as in a
 * spreadsheet: one field written at a time (`dishes.change`). A row changed
 * here keeps its place until the focus leaves it: the order is computed
 * again then, not under the fingers in the middle of a series of changes.
 */
export function DishTable({
  dishes,
  uses,
  today,
  categories,
  sort,
  onSortChange,
  showPending,
  onOpen,
  columns: baseColumns = DISH_TABLE_COLUMNS,
  groups,
  selection,
}: DishTableProps) {
  const store = useLocalStore();
  const selectable = selection !== undefined;
  const columns = useMemo(
    () => (selectable ? [SELECT_COLUMN, ...baseColumns] : baseColumns),
    [selectable, baseColumns],
  );
  const tableRef = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<ActiveCell>(START);
  const [editing, setEditing] = useState<EditingCell | null>(null);
  // The dish changed here, as it was before: it is sorted as such while the
  // focus stays on its row.
  const [held, setHeld] = useState<DishView | null>(null);
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeCount = useRef(0);

  const rows = useMemo(() => {
    // « Noms proches »: the groups in their order, never sorted.
    if (groups !== undefined) return groups.flatMap((group) => group.dishes);
    if (held === null) return sortDishes(dishes, uses, sort);
    const live = new Map(dishes.map((dish) => [dish.id, dish]));
    const placed = dishes.map((dish) => (dish.id === held.id ? held : dish));
    return sortDishes(placed, uses, sort).map((dish) => live.get(dish.id)!);
  }, [dishes, uses, sort, held, groups]);

  // Selection: the dish last checked starts a range checked with Shift.
  const anchor = useRef<string | null>(null);
  const checkedCount =
    selection === undefined
      ? 0
      : rows.filter((dish) => selection.selected.has(dish.id)).length;
  const allChecked: boolean | "mixed" =
    checkedCount === 0 ? false : checkedCount === rows.length ? true : "mixed";
  const check = (ids: readonly string[], checked: boolean) => {
    if (selection === undefined) return;
    const next = new Set(selection.selected);
    for (const id of ids) {
      if (checked) next.add(id);
      else next.delete(id);
    }
    selection.onChange(next);
  };
  const toggle = (dish: DishView, range: boolean) => {
    if (selection === undefined) return;
    const checked = !selection.selected.has(dish.id);
    const to = rows.findIndex((row) => row.id === dish.id);
    const from =
      range && anchor.current !== null
        ? rows.findIndex((row) => row.id === anchor.current)
        : -1;
    if (checked && from !== -1) {
      const [low, high] = from < to ? [from, to] : [to, from];
      check(
        rows.slice(low, high + 1).map((row) => row.id),
        true,
      );
    } else {
      check([dish.id], checked);
    }
    if (checked) anchor.current = dish.id;
  };
  /** The header box: checks the whole filtered result, or unchecks it. */
  const toggleAll = () =>
    check(
      rows.map((dish) => dish.id),
      allChecked !== true,
    );

  // The active cell follows its dish when the order changes; a dish filtered
  // out leaves it on the row where it was.
  let activeRow = 0;
  if (active.dishId !== null) {
    const index = rows.findIndex((dish) => dish.id === active.dishId);
    activeRow = index === -1 ? Math.min(active.row, rows.length) : index + 1;
  }
  const activeColumn = Math.min(active.column, columns.length - 1);

  const cellElement = (cell: GridCell) =>
    tableRef.current?.querySelector<HTMLElement>(
      `[data-cell="${cellKey(cell.row, cell.column)}"]`,
    ) ?? null;

  // A button of the mouse is down on the table; the dish to sort again once
  // it is released.
  const pressing = useRef(false);
  const releaseAfterPress = useRef<string | null>(null);

  // Whatever takes the focus in the table (a key, a click) becomes the active
  // cell, so that Tab comes back to it. Leaving the row of a dish changed
  // here sorts it again.
  const onFocus = (event: FocusEvent<HTMLTableElement>) => {
    const cell = readCell(event.target);
    if (cell === null) return;
    const dishId = cell.row === 0 ? null : (rows[cell.row - 1]?.id ?? null);
    setActive({ dishId, column: cell.column, row: cell.row });
    if (held === null || held.id === dishId) return;
    // A press of the mouse sorts again once released: the rows do not move
    // under the pointer between the press and the release, which would send
    // the click to another cell, or to none.
    if (pressing.current) releaseAfterPress.current = held.id;
    else setHeld(null);
  };

  useEffect(() => {
    const release = () => {
      pressing.current = false;
      const id = releaseAfterPress.current;
      if (id === null) return;
      releaseAfterPress.current = null;
      // After the click that ends the press, dispatched in this same task.
      setTimeout(() =>
        setHeld((current) => (current?.id === id ? null : current)),
      );
    };
    window.addEventListener("pointerup", release);
    window.addEventListener("pointercancel", release);
    return () => {
      window.removeEventListener("pointerup", release);
      window.removeEventListener("pointercancel", release);
    };
  }, []);

  const onBlur = (event: FocusEvent<HTMLTableElement>) => {
    // Another window is not leaving the table.
    if (!document.hasFocus()) return;
    if (!event.currentTarget.contains(event.relatedTarget)) setHeld(null);
  };

  // The rows keep the same handlers, so that they render again only when
  // their dish changes; they read the values of the time.
  const latest = useRef({ columns, editing, onOpen, rows, store, toggle });
  useLayoutEffect(() => {
    latest.current = { columns, editing, onOpen, rows, store, toggle };
  });

  const notify = useCallback((message: string, onUndo?: () => void) => {
    noticeCount.current += 1;
    setNotice({ id: noticeCount.current, message, onUndo });
  }, []);
  const dismissNotice = useCallback(() => setNotice(null), []);

  const startEdit = useCallback(
    (dish: DishView, column: number, typed?: string) => {
      if (latest.current.columns[column]?.edit === undefined) return;
      setEditing((current) =>
        current?.dishId === dish.id && current.column === column
          ? current
          : { dishId: dish.id, column, typed },
      );
    },
    [],
  );

  const commit = useCallback(async (dish: DishView, changes: DishChanges) => {
    // Keeps its place, as it was, until the focus leaves the row.
    setHeld((current) => (current?.id === dish.id ? current : dish));
    await latest.current.store.dishes.change(dish.id, changes);
  }, []);

  const endEdit = useCallback(
    (dishId: string, column: number, end: EditEnd) => {
      setEditing((current) =>
        current?.dishId === dishId && current.column === column
          ? null
          : current,
      );
      if (end === "away") return;
      const { columns: current, rows: shown } = latest.current;
      const row = shown.findIndex((dish) => dish.id === dishId) + 1;
      if (row === 0) return;
      let to = column;
      if (end !== "stay") {
        const step = end === "next" ? 1 : -1;
        for (let index = column + step; current[index]; index += step) {
          if (current[index]!.edit !== undefined) {
            to = index;
            break;
          }
        }
      }
      tableRef.current
        ?.querySelector<HTMLElement>(`[data-cell="${cellKey(row, to)}"]`)
        ?.focus();
    },
    [],
  );

  // Delete or Backspace on the cell of a link: never a dish, only its link.
  const removeLink = async (dish: DishView) => {
    const previous = dish.recipeUrl;
    if (previous === null) return;
    try {
      await commit(dish, { recipeUrl: null });
      notify(`Lien de la recette retiré de « ${dish.name} ».`, () => {
        void store.dishes
          .change(dish.id, { recipeUrl: previous })
          .catch(console.error);
      });
    } catch (failure) {
      console.error(failure);
      notify("Le lien n’a pas pu être retiré. Réessayez.");
    }
  };

  const act = useCallback((dish: DishView, column: number, range = false) => {
    const { columns: current, onOpen: open, toggle: select } = latest.current;
    const action = current[column]?.action;
    if (action === "open") open(dish);
    if (action === "select") select(dish, range);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    // Only the element of a cell itself: what a cell holds (a field being
    // edited, a list) keeps its keys.
    const target = event.target as HTMLElement;
    if (!target.hasAttribute("data-cell")) return;
    const from = readCell(target)!;
    const dish = from.row > 0 ? rows[from.row - 1]! : null;
    const edit = columns[from.column]?.edit;
    const onCheckBox = columns[from.column]?.key === SELECT_KEY;

    if (selection !== undefined) {
      const command = event.ctrlKey || event.metaKey;
      if (command && event.key.toLowerCase() === "a") {
        event.preventDefault();
        check(
          rows.map((row) => row.id),
          true,
        );
        return;
      }
      if (event.key === "Escape" && selection.selected.size > 0) {
        event.preventDefault();
        selection.onChange(new Set());
        return;
      }
      if (
        dish === null &&
        onCheckBox &&
        (event.key === " " || event.key === "Enter")
      ) {
        event.preventDefault();
        toggleAll();
        return;
      }
      // Space on a box, or Shift + Space anywhere on the row.
      if (
        dish !== null &&
        event.key === " " &&
        (onCheckBox || event.shiftKey)
      ) {
        event.preventDefault();
        toggle(dish, false);
        return;
      }
    }

    if (dish !== null && (event.key === "Enter" || event.key === "F2")) {
      event.preventDefault();
      if (edit !== undefined) startEdit(dish, from.column);
      else act(dish, from.column);
      return;
    }
    if (dish !== null && (edit === "name" || edit === "recipe")) {
      if (isTyping(event)) {
        event.preventDefault();
        startEdit(dish, from.column, event.key);
        return;
      }
      if (
        edit === "recipe" &&
        (event.key === "Delete" || event.key === "Backspace")
      ) {
        event.preventDefault();
        void removeLink(dish);
        return;
      }
    }
    const to = moveInGrid(
      from,
      { key: event.key, command: event.ctrlKey || event.metaKey },
      { rows: rows.length + 1, columns: columns.length },
    );
    if (to === null) return;
    event.preventDefault();
    cellElement(to)?.focus();
  };

  // One click edits a cell. A press on the cell being edited closes its
  // editor (the focus leaves it) and its click opens nothing again.
  const pressedWhileEditing = useRef(false);
  // The second click of the double click that opened an editor does nothing:
  // it neither selects a word of the field, nor closes the list, nor picks
  // the option the list, brought into view, has put under the pointer.
  const openedByClick = useRef<string | null>(null);
  const swallowClick = useRef(false);
  const onCellMouseDown = useCallback(
    (dish: DishView, column: number, event: MouseEvent<HTMLElement>) => {
      const { editing: current } = latest.current;
      const here = current?.dishId === dish.id && current.column === column;
      pressedWhileEditing.current = here;
      const opener = openedByClick.current === `${dish.id}:${column}`;
      openedByClick.current = null;
      swallowClick.current = here && opener && event.detail > 1;
      if (swallowClick.current) event.preventDefault();
    },
    [],
  );

  const onCellClickCapture = useCallback((event: MouseEvent<HTMLElement>) => {
    if (!swallowClick.current) return;
    swallowClick.current = false;
    event.stopPropagation();
  }, []);

  const onCellClick = useCallback(
    (dish: DishView, column: number, event: MouseEvent<HTMLElement>) => {
      const target = event.target as Element;
      // The link opens by itself; what an editor holds is its own.
      if (target.closest("a, [data-cell-editor]")) return;
      if (latest.current.columns[column]?.edit !== undefined) {
        if (pressedWhileEditing.current) return;
        openedByClick.current = `${dish.id}:${column}`;
        startEdit(dish, column);
        return;
      }
      act(dish, column, event.shiftKey);
    },
    [act, startEdit],
  );

  const handlers = useMemo(
    () => ({
      onCellMouseDown,
      onCellClickCapture,
      onCellClick,
      onCommit: commit,
      onEditEnd: endEdit,
    }),
    [onCellMouseDown, onCellClickCapture, onCellClick, commit, endEdit],
  );

  /** A dish at `row` of the grid; `ariaRowIndex` counts the group titles. */
  const renderRow = (dish: DishView, row: number, ariaRowIndex = row + 1) => {
    const editingHere = editing?.dishId === dish.id ? editing : undefined;
    return (
      <DishTableRow
        key={dish.id}
        dish={dish}
        row={row}
        ariaRowIndex={ariaRowIndex}
        use={uses.get(dish.id) ?? NO_MEAL_USE}
        today={today}
        pending={showPending && dish.pending}
        selected={selection ? selection.selected.has(dish.id) : undefined}
        columns={columns}
        categories={categories}
        activeColumn={activeRow === row ? activeColumn : null}
        editingColumn={editingHere?.column ?? null}
        typed={editingHere?.typed}
        handlers={handlers}
      />
    );
  };

  return (
    <>
      <table
        ref={tableRef}
        role="grid"
        aria-label="Plats"
        aria-rowcount={rows.length + 1 + (groups?.length ?? 0)}
        aria-multiselectable={selectable ? true : undefined}
        onFocus={onFocus}
        onBlur={onBlur}
        onKeyDown={onKeyDown}
        onPointerDownCapture={() => {
          pressing.current = true;
        }}
        className="mt-3 w-full table-fixed border-separate border-spacing-0 rounded-xl border border-border bg-card text-sm/5 shadow-sm"
      >
        <colgroup>
          {columns.map((column) => (
            <col key={column.key} className={column.width} />
          ))}
        </colgroup>
        <thead>
          <tr role="row" aria-rowindex={1}>
            {columns.map((column, index) => {
              const { sortKey } = column;
              const sorted = sortKey !== undefined && sort.key === sortKey;
              const Arrow = !sorted
                ? ArrowUpDown
                : sort.direction === "ascending"
                  ? ArrowUp
                  : ArrowDown;
              const focus = {
                "data-cell": cellKey(0, index),
                tabIndex: activeRow === 0 && activeColumn === index ? 0 : -1,
              };
              return (
                <th
                  key={column.key}
                  role="columnheader"
                  scope="col"
                  aria-sort={sorted ? sort.direction : undefined}
                  // A header without sorting is a cell of the grid itself.
                  {...(sortKey === undefined ? focus : {})}
                  onClick={column.key === SELECT_KEY ? toggleAll : undefined}
                  className={cn(
                    "sticky top-0 z-10 h-11 border-b border-border bg-muted p-0 text-left text-[0.8125rem] font-semibold text-muted-foreground outline-none first:rounded-tl-xl last:rounded-tr-xl focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
                    sorted && "text-foreground",
                    // Without a sort button, the header keeps its margin.
                    sortKey === undefined && "px-2",
                    column.key === SELECT_KEY && "cursor-pointer px-0",
                    sortKey === undefined && column.numeric && "text-right",
                  )}
                >
                  {column.key === SELECT_KEY ? (
                    <CheckBox
                      checked={allChecked}
                      label={`Sélectionner les ${rows.length} plats affichés`}
                    />
                  ) : sortKey === undefined ? (
                    column.header
                  ) : (
                    <button
                      type="button"
                      {...focus}
                      onClick={() => onSortChange(nextSort(sort, sortKey))}
                      className={cn(
                        "group/sort flex h-11 w-full items-center gap-1 px-2 whitespace-nowrap outline-none hover:text-foreground focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
                        index === 0 && "rounded-tl-xl",
                        index === columns.length - 1 && "rounded-tr-xl",
                        column.numeric && "justify-end",
                      )}
                    >
                      {column.header}
                      <Arrow
                        aria-hidden="true"
                        className={cn(
                          "size-3.5 flex-none",
                          sorted
                            ? "text-primary"
                            : "opacity-0 group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100",
                        )}
                      />
                    </button>
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        {groups === undefined ? (
          <tbody>{rows.map((dish, index) => renderRow(dish, index + 1))}</tbody>
        ) : (
          groups.map((group, index) => {
            // Rows of the dishes before this group, and before its title the
            // titles of the groups before (the header row is the first).
            const before = groups
              .slice(0, index)
              .reduce((count, other) => count + other.dishes.length, 0);
            return (
              <tbody key={group.dishes[0]?.id ?? index}>
                <tr role="row" aria-rowindex={before + index + 2}>
                  <th
                    role="rowheader"
                    scope="rowgroup"
                    colSpan={columns.length}
                    className={cn(
                      "h-9 border-b border-border bg-warning-soft px-3 text-left text-[0.8125rem] font-semibold text-warning",
                      index > 0 && "border-t",
                    )}
                  >
                    <Copy
                      aria-hidden="true"
                      className="mr-1.5 inline size-4 align-[-0.1875rem]"
                    />
                    {similarGroupTitle(group)}
                  </th>
                </tr>
                {group.dishes.map((dish, rank) =>
                  renderRow(dish, before + rank + 1, before + rank + index + 3),
                )}
              </tbody>
            );
          })
        )}
      </table>
      <UndoToast notice={notice} onDismiss={dismissNotice} keepFocus />
    </>
  );
}

type CellHandler = (
  dish: DishView,
  column: number,
  event: MouseEvent<HTMLElement>,
) => void;

type DishTableRowProps = {
  dish: DishView;
  /** Its place in the grid, the header row being 0. */
  row: number;
  /** Its place among all the rows, from 1: the titles of groups count. */
  ariaRowIndex: number;
  use: MealUse;
  today: CivilDate;
  pending: boolean;
  /** Checked or not; undefined for a table without selection. */
  selected: boolean | undefined;
  columns: readonly DishTableColumn[];
  categories: readonly CategoryView[];
  /** The column of the active cell, when it is on this row. */
  activeColumn: number | null;
  /** The column of the cell being edited, when it is on this row. */
  editingColumn: number | null;
  typed: string | undefined;
  handlers: {
    onCellMouseDown: CellHandler;
    onCellClickCapture: (event: MouseEvent<HTMLElement>) => void;
    onCellClick: CellHandler;
    onCommit: (dish: DishView, changes: DishChanges) => Promise<void>;
    onEditEnd: (dishId: string, column: number, end: EditEnd) => void;
  };
};

/**
 * One dish. Kept apart and memoized: typing in the search or moving the
 * active cell renders again the rows that change only.
 */
const DishTableRow = memo(function DishTableRow({
  dish,
  row,
  ariaRowIndex,
  use,
  today,
  pending,
  selected,
  columns,
  categories,
  activeColumn,
  editingColumn,
  typed,
  handlers,
}: DishTableRowProps) {
  const context = { dish, use, today, pending, selected: selected === true };
  return (
    <tr
      role="row"
      aria-rowindex={ariaRowIndex}
      aria-selected={selected}
      className={cn(
        "group/row [&:hover>*]:bg-muted [&:last-child>*]:border-b-0",
        selected && "[&:hover>*]:bg-accent [&>*]:bg-accent",
      )}
    >
      {columns.map((column, index) => {
        const Cell = column.rowHeader ? "th" : "td";
        const { edit } = column;
        const editingHere = edit !== undefined && editingColumn === index;
        const content = column.render(context);
        return (
          <Cell
            key={column.key}
            role={column.rowHeader ? "rowheader" : "gridcell"}
            scope={column.rowHeader ? "row" : undefined}
            data-cell={cellKey(row, index)}
            tabIndex={activeColumn === index ? 0 : -1}
            aria-readonly={column.readOnly ? true : undefined}
            aria-haspopup={
              column.action === "open"
                ? "dialog"
                : edit === "course"
                  ? "listbox"
                  : undefined
            }
            aria-expanded={
              edit === "course" || edit === "categories"
                ? editingHere
                : undefined
            }
            onMouseDown={
              edit !== undefined
                ? (event) => handlers.onCellMouseDown(dish, index, event)
                : undefined
            }
            onClickCapture={
              edit !== undefined ? handlers.onCellClickCapture : undefined
            }
            onClick={
              column.action || edit
                ? (event) => handlers.onCellClick(dish, index, event)
                : undefined
            }
            className={cn(
              "group/cell h-11 scroll-mt-11 overflow-hidden border-b border-border px-2 text-left font-normal text-ellipsis whitespace-nowrap outline-none focus:shadow-[inset_0_0_0_2px_var(--ring)]",
              column.rowHeader && "font-medium",
              index === 0 &&
                dish.conflictKind !== null &&
                "shadow-[inset_3px_0_0_var(--warning)]",
              column.numeric && "text-right",
              column.action && "cursor-pointer",
              column.key === SELECT_KEY && "px-0",
              edit &&
                "hover:shadow-[inset_0_0_0_1px_var(--input)] focus:hover:shadow-[inset_0_0_0_2px_var(--ring)]",
              (edit === "name" || edit === "recipe") && "cursor-text",
              (edit === "course" || edit === "categories") && "cursor-pointer",
              editingHere && "relative z-5 overflow-visible bg-card!",
            )}
          >
            {editingHere ? (
              <span data-cell-editor="" className="contents">
                <DishCellEditor
                  kind={edit}
                  dish={dish}
                  categories={categories}
                  typed={typed}
                  onCommit={(changes) => handlers.onCommit(dish, changes)}
                  onEnd={(end) => handlers.onEditEnd(dish.id, index, end)}
                >
                  {content}
                </DishCellEditor>
              </span>
            ) : (
              content
            )}
          </Cell>
        );
      })}
    </tr>
  );
});
