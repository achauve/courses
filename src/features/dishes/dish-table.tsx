"use client";

import { cn } from "cn";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CalendarDays,
  Copy,
  ExternalLink,
  PanelRightOpen,
} from "lucide-react";
import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";

import {
  NO_MEAL_USE,
  type Category,
  type DishView,
  type MealUse,
} from "@/lib/local-db/hooks";
import { COURSE_LABELS, showsCourse } from "@/lib/model/courses";
import type { CivilDate } from "@/lib/model/dates";
import { isCategoryIcon } from "@/lib/model/schema";

import {
  CATEGORY_ICON_COMPONENTS,
  HUE_TEXT,
  TAG_COLOR,
} from "@/features/categories/category-style";

import { ConflictFlag, PendingMark } from "./dish-badges";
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
}

/**
 * A column of the table. The table is built from this list: a column of
 * check boxes, or a cell that edits in place, is one more entry or one more
 * field here, not a change of the table.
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
   * What Enter, and a click on the cell, do. « open » opens the dish in the
   * panel (`onOpen`); « link » follows the link of the cell.
   */
  action?: "open" | "link";
  render: (context: DishCellContext) => ReactNode;
}

const MUTED = "text-muted-foreground";

/** The columns of the table, in their order (`design/README.md`). */
export const DISH_TABLE_COLUMNS: readonly DishTableColumn[] = [
  {
    key: "name",
    sortKey: "name",
    rowHeader: true,
    header: "Nom",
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
    action: "link",
    render: ({ dish }) => {
      const host = recipeHost(dish.recipeUrl);
      if (host === null) {
        return (
          <span className={MUTED}>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Aucun lien</span>
          </span>
        );
      }
      return (
        <a
          href={dish.recipeUrl!}
          target="_blank"
          rel="noopener noreferrer"
          // The cell holds the focus: Enter on it follows the link.
          tabIndex={-1}
          title={dish.recipeUrl!}
          aria-label={`Recette sur ${host}, dans un nouvel onglet`}
          className="inline-flex max-w-full items-center gap-1.5 hover:underline"
        >
          <ExternalLink
            aria-hidden="true"
            className="size-3.5 flex-none text-muted-foreground"
          />
          {/* At 1024 px, « Lien »; the site from 1280 px. */}
          <span className="truncate xl:hidden">Lien</span>
          <span className="hidden truncate xl:inline">{host}</span>
        </a>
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
};

/**
 * The dishes as a table, from 1024 px: one row per dish, sorted by a click on
 * a header. It is an ARIA grid: one stop of the Tab key for the whole table,
 * then the arrows from cell to cell (`moveInGrid`), headers included; Enter
 * sorts on a header, or does the action of a cell.
 */
export function DishTable({
  dishes,
  uses,
  today,
  sort,
  onSortChange,
  showPending,
  onOpen,
  columns = DISH_TABLE_COLUMNS,
  groups,
}: DishTableProps) {
  const tableRef = useRef<HTMLTableElement>(null);
  const [active, setActive] = useState<ActiveCell>(START);

  const rows = useMemo(
    () =>
      groups === undefined
        ? sortDishes(dishes, uses, sort)
        : groups.flatMap((group) => group.dishes),
    [dishes, uses, sort, groups],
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

  // Whatever takes the focus in the table (a key, a click) becomes the active
  // cell, so that Tab comes back to it.
  const onFocus = (event: FocusEvent<HTMLTableElement>) => {
    const cell = readCell(event.target);
    if (cell === null) return;
    setActive({
      dishId: cell.row === 0 ? null : (rows[cell.row - 1]?.id ?? null),
      column: cell.column,
      row: cell.row,
    });
  };

  // The rows keep the same click handler, so that they render again only
  // when their dish changes; it reads the columns and `onOpen` of the time.
  const latest = useRef({ columns, onOpen });
  useLayoutEffect(() => {
    latest.current = { columns, onOpen };
  });
  const act = useCallback((dish: DishView, column: number, cell: Element) => {
    const { columns: current, onOpen: open } = latest.current;
    const action = current[column]?.action;
    if (action === "open") open(dish);
    if (action === "link") cell.querySelector("a")?.click();
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLTableElement>) => {
    // Only the element of a cell itself: what a cell holds (a field being
    // edited, a menu) keeps its keys.
    const target = event.target as HTMLElement;
    if (!target.hasAttribute("data-cell")) return;
    const from = readCell(target)!;

    if ((event.key === "Enter" || event.key === "F2") && from.row > 0) {
      event.preventDefault();
      act(rows[from.row - 1]!, from.column, target);
      return;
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

  const onRowClick = useCallback(
    (dish: DishView, column: number, event: MouseEvent<HTMLElement>) => {
      // A click on the link opens it by itself.
      if ((event.target as Element).closest("a")) return;
      act(dish, column, event.currentTarget);
    },
    [act],
  );

  /** A dish at `row` of the grid; `ariaRowIndex` counts the group titles. */
  const renderRow = (dish: DishView, row: number, ariaRowIndex = row + 1) => (
    <DishTableRow
      key={dish.id}
      dish={dish}
      row={row}
      ariaRowIndex={ariaRowIndex}
      use={uses.get(dish.id) ?? NO_MEAL_USE}
      today={today}
      pending={showPending && dish.pending}
      columns={columns}
      activeColumn={activeRow === row ? activeColumn : null}
      onCellClick={onRowClick}
    />
  );

  return (
    <table
      ref={tableRef}
      role="grid"
      aria-label="Plats"
      aria-rowcount={rows.length + 1 + (groups?.length ?? 0)}
      onFocus={onFocus}
      onKeyDown={onKeyDown}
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
                className={cn(
                  "sticky top-0 z-10 h-11 border-b border-border bg-muted p-0 text-left text-[0.8125rem] font-semibold text-muted-foreground outline-none first:rounded-tl-xl last:rounded-tr-xl focus-visible:shadow-[inset_0_0_0_2px_var(--ring)]",
                  sorted && "text-foreground",
                  // Without a sort button, the header keeps its margin.
                  sortKey === undefined && "px-2",
                  sortKey === undefined && column.numeric && "text-right",
                )}
              >
                {sortKey === undefined ? (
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
  );
}

type DishTableRowProps = {
  dish: DishView;
  /** Its place in the grid, the header row being 0. */
  row: number;
  /** Its place among all the rows, from 1: the titles of groups count. */
  ariaRowIndex: number;
  use: MealUse;
  today: CivilDate;
  pending: boolean;
  columns: readonly DishTableColumn[];
  /** The column of the active cell, when it is on this row. */
  activeColumn: number | null;
  onCellClick: (
    dish: DishView,
    column: number,
    event: MouseEvent<HTMLElement>,
  ) => void;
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
  columns,
  activeColumn,
  onCellClick,
}: DishTableRowProps) {
  const context = { dish, use, today, pending };
  return (
    <tr
      role="row"
      aria-rowindex={ariaRowIndex}
      className="group/row [&:hover>*]:bg-muted [&:last-child>*]:border-b-0"
    >
      {columns.map((column, index) => {
        const Cell = column.rowHeader ? "th" : "td";
        return (
          <Cell
            key={column.key}
            role={column.rowHeader ? "rowheader" : "gridcell"}
            scope={column.rowHeader ? "row" : undefined}
            data-cell={cellKey(row, index)}
            tabIndex={activeColumn === index ? 0 : -1}
            aria-readonly={column.readOnly ? true : undefined}
            aria-haspopup={column.action === "open" ? "dialog" : undefined}
            onClick={
              column.action
                ? (event) => onCellClick(dish, index, event)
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
            )}
          >
            {column.render(context)}
          </Cell>
        );
      })}
    </tr>
  );
});
