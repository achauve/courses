"use client";

import { cn } from "cn";
import {
  ArrowDownToLine,
  ArrowUpDown,
  ArrowUpToLine,
  Check,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  Minus,
  Store,
} from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { BUTTON, BUTTON_PRIMARY, ICON_BUTTON } from "@/components/ui/styles";
import { ConflictFlag, PendingMark } from "@/features/dishes/dish-badges";
import type {
  ShoppingLineView,
  ShoppingSection as Section,
} from "@/lib/local-db/hooks";

import type { Arrangement } from "./order-moves";
import {
  backToBuyLabel,
  DONE_ACTION,
  laterLabel,
  linesPreview,
  notUrgentCountLabel,
  ORDER_ACTION,
  orderButtonLabel,
  orderingTitle,
} from "./order-text";
import { OrderingList } from "./ordering-list";
import { resultsLabel } from "./search-list";
import {
  allTakenLabel,
  checkState,
  CLEAR_ACTION,
  clearTakenLabel,
  lineMeta,
  storeName,
  takenLabel,
  toBuyLabel,
} from "./shopping-text";

/** Key of a section: its store, or « none » for the articles without one. */
export const sectionKey = (section: Pick<Section, "store">) =>
  section.store?.id ?? "none";

/** Something urgent is left to buy, or was checked a moment ago. */
export const hasToBuy = (
  { lines }: Section,
  settling: ReadonlySet<string>,
): boolean =>
  lines.some(
    (line) => settling.has(line.key) || (!line.checked && !line.notUrgent),
  );

/**
 * How far its header is from the top of a card, in pixels, and a little more:
 * beyond, the header is held at the top of the screen.
 */
const HEADER_OFFSET = 8;

type ShoppingSectionProps = {
  section: Section;
  /**
   * The section holds the results of a search only (ticket #274): all of them
   * show, taken and « Pas urgent » unfolded, and what speaks of or acts on the
   * whole store is left out.
   */
  searching: boolean;
  /** « Masquer les articles pris » is on. */
  hideTaken: boolean;
  /** Lines just checked, still shown among the articles to buy. */
  settling: ReadonlySet<string>;
  /** The store folds into one line: not when it is alone (ticket #276). */
  foldable: boolean;
  /** Folded by hand: counts while something is left to buy. */
  folded: boolean;
  /**
   * Opened again while everything was taken: it stays so until it is folded,
   * whatever comes in.
   */
  open: boolean;
  /** `done`: nothing is left to buy, the store had folded by itself. */
  onFold: (fold: boolean, done: boolean) => void;
  onCheck: (line: ShoppingLineView, checked: boolean) => void;
  onOptions: (line: ShoppingLineView) => void;
  /** « Vider »: takes the lines shown under « Pris » out of the list. */
  onClear: (taken: ShoppingLineView[]) => void;
  /** « Pas urgent » is unfolded: a setting of the device, per store. */
  laterOpen: boolean;
  onLaterToggle: () => void;
  /** « Remettre à acheter », on a line « Pas urgent ». */
  onBackToBuy: (line: ShoppingLineView) => void;
  /** Lines just put back to buy: their background shows it a moment. */
  arrived?: ReadonlySet<string>;
  /** The store is in the mode « Ordonner » (one store at a time). */
  ordering: boolean;
  onOrder: () => void;
  onDone: () => void;
  onArrange: (before: Arrangement, after: Arrangement) => Promise<boolean>;
  onReset: () => void;
};

/**
 * The articles of one store: those to buy in the order of the store (or A to
 * Z), then « Pas urgent » under a dotted line, then the taken ones struck
 * through under « Pris » (ticket #138). The name of the store stays at the
 * top of the screen on mobile; a card from 1024 px.
 *
 * Its header folds it into one line, with its first articles and what is left
 * to buy (ticket #276). A store where nothing is left to buy, but what is
 * « Pas urgent », folds by itself.
 */
export function ShoppingSection({
  section,
  searching,
  hideTaken,
  settling,
  foldable,
  folded,
  open,
  onFold,
  onCheck,
  onOptions,
  onClear,
  laterOpen,
  onLaterToggle,
  onBackToBuy,
  arrived,
  ordering: orderingStore,
  onOrder,
  onDone,
  onArrange,
  onReset,
}: ShoppingSectionProps) {
  // The mode « Ordonner » needs the whole store: it comes back after a search.
  const ordering = orderingStore && !searching;
  // A line just checked stays a moment where it was, « Pas urgent » or not.
  const [laterKeys, setLaterKeys] = useState<ReadonlySet<string>>(new Set());
  const nowLater = new Set(
    section.lines
      .filter((line) =>
        settling.has(line.key)
          ? laterKeys.has(line.key)
          : !line.checked && line.notUrgent,
      )
      .map((line) => line.key),
  );
  if (!sameKeys(nowLater, laterKeys)) setLaterKeys(nowLater);
  const zoneOf = (line: ShoppingLineView) =>
    nowLater.has(line.key)
      ? "later"
      : line.checked && !settling.has(line.key)
        ? "taken"
        : "toBuy";
  const toBuy = section.lines.filter((line) => zoneOf(line) === "toBuy");
  const later = section.lines.filter((line) => zoneOf(line) === "later");
  const taken = section.lines.filter((line) => zoneOf(line) === "taken");
  const done = toBuy.length === 0 && !ordering && !searching;
  const expanded =
    !foldable || searching || ordering || open || (!done && !folded);
  const titleId = `magasin-${sectionKey(section)}`;
  const laterId = `pas-urgent-${sectionKey(section)}`;
  const bodyId = `articles-${sectionKey(section)}`;
  const name = storeName(section.store);
  const rows = (lines: ShoppingLineView[], label: string, isLater = false) => (
    <ul aria-label={label} className="divide-y divide-border">
      {lines.map((line) => (
        <ShoppingRow
          key={line.key}
          line={line}
          justChecked={settling.has(line.key)}
          later={isLater}
          arrived={arrived?.has(line.key) ?? false}
          onCheck={(checked) => onCheck(line, checked)}
          onOptions={() => onOptions(line)}
          onBackToBuy={() => onBackToBuy(line)}
        />
      ))}
    </ul>
  );
  const canOrder = !searching && !done && toBuy.length + later.length > 1;

  // Folded from its header held at the top of the screen, the store would
  // leave the page on what comes after it: the header stays under the finger.
  const header = useRef<HTMLDivElement>(null);
  const heldAt = useRef<number | null>(null);
  const toggle = () => {
    const { top } = header.current!.getBoundingClientRect();
    const start = header.current!.parentElement!.getBoundingClientRect().top;
    heldAt.current = expanded && top - start > HEADER_OFFSET ? top : null;
    onFold(expanded, done);
  };
  useLayoutEffect(() => {
    if (heldAt.current === null) return;
    const { top } = header.current!.getBoundingClientRect();
    window.scrollBy({ top: top - heldAt.current, behavior: "instant" });
    heldAt.current = null;
  }, [expanded]);

  const Chevron = expanded ? ChevronDown : ChevronRight;
  const count = searching
    ? resultsLabel(section.lines.length)
    : !done
      ? toBuyLabel(toBuy.length)
      : later.length > 0
        ? notUrgentCountLabel(later.length)
        : allTakenLabel(taken.length);

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "lg:mt-0 lg:mb-6 lg:break-inside-avoid lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:px-4 lg:pt-1 lg:pb-2 lg:shadow-sm",
        // Lines that fold follow one another; a store alone keeps its space.
        foldable && !searching ? "max-lg:first:mt-3" : "mt-3",
        !expanded && "lg:pb-1",
        ordering && "lg:border-today-border",
      )}
    >
      <div
        ref={header}
        className={cn(
          "sticky top-[env(safe-area-inset-top)] z-10 -mx-4 flex min-h-11 items-center justify-between gap-2 border-b border-border bg-background px-4 font-display text-[1.1875rem]/6 font-semibold",
          "lg:static lg:mx-0 lg:bg-transparent lg:px-0",
          !expanded && "lg:border-b-0",
          ordering &&
            "gap-3 border-today-border bg-today lg:-mx-4 lg:-mt-1 lg:rounded-t-[calc(var(--radius)+3px)] lg:bg-today lg:px-4 lg:py-1",
        )}
      >
        {ordering ? (
          <>
            <h2 id={titleId} className="flex min-w-0 flex-1 items-center gap-2">
              <ArrowUpDown
                aria-hidden="true"
                className="size-4.5 flex-none text-primary"
              />
              <span className="truncate">{orderingTitle(name)}</span>
            </h2>
            <Button
              className={cn(BUTTON_PRIMARY, "min-w-24 flex-none font-sans")}
              onClick={onDone}
            >
              {DONE_ACTION}
            </Button>
          </>
        ) : foldable && !searching ? (
          <>
            <h2 id={titleId} className="min-w-0 flex-1">
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={bodyId}
                onClick={toggle}
                className={cn(
                  "flex w-full items-center gap-2 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none",
                  expanded ? "min-h-11" : "min-h-14",
                )}
              >
                <Chevron
                  aria-hidden="true"
                  className="size-4.5 flex-none text-muted-foreground"
                />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={cn("truncate", done && "text-muted-foreground")}
                  >
                    {name}
                  </span>
                  {expanded || done ? null : (
                    <span
                      aria-hidden="true"
                      className="truncate font-sans text-sm/5 font-normal text-muted-foreground"
                    >
                      {linesPreview(toBuy)}
                    </span>
                  )}
                </span>
                <span className="flex-none font-sans text-sm font-medium text-muted-foreground">
                  {count}
                </span>
              </button>
            </h2>
            {canOrder && expanded ? (
              <button
                type="button"
                aria-label={orderButtonLabel(name)}
                onClick={onOrder}
                className={cn(ICON_BUTTON, "-mr-1.5")}
              >
                <ArrowUpDown aria-hidden="true" />
              </button>
            ) : null}
          </>
        ) : (
          <>
            <h2
              id={titleId}
              className="flex min-w-0 flex-1 items-center justify-between gap-2"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Store
                  aria-hidden="true"
                  className="size-4.5 flex-none text-muted-foreground"
                />
                <span className="truncate">{name}</span>
              </span>
              <span className="flex-none font-sans text-sm font-medium text-muted-foreground">
                {count}
              </span>
            </h2>
            {canOrder ? (
              <Button
                variant="ghost"
                aria-label={orderButtonLabel(name)}
                className={cn(
                  BUTTON,
                  "-mr-2 flex-none gap-1.5 px-2 font-sans text-muted-foreground hover:text-foreground",
                )}
                onClick={onOrder}
              >
                <ArrowUpDown aria-hidden="true" />
                {ORDER_ACTION}
              </Button>
            ) : null}
          </>
        )}
      </div>

      <div
        id={bodyId}
        hidden={!expanded}
        className={cn(foldable && !searching && "max-lg:pb-3")}
      >
        {!expanded ? null : ordering ? (
          <OrderingList
            lines={section.lines}
            name={name}
            onArrange={onArrange}
            onReset={onReset}
          />
        ) : (
          <>
            {toBuy.length === 0 ? null : rows(toBuy, `À acheter · ${name}`)}
            {later.length === 0 ? null : (
              <div className="mt-2 border-t border-dashed border-input">
                {searching ? (
                  <>
                    <h3 className="flex min-h-11 items-center gap-1.5 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                      <ArrowDownToLine aria-hidden="true" className="size-4" />
                      {laterLabel(later.length)}
                    </h3>
                    {rows(later, `Pas urgent · ${name}`, true)}
                  </>
                ) : (
                  <>
                    <h3 className="font-[inherit]">
                      <button
                        type="button"
                        aria-expanded={laterOpen}
                        aria-controls={laterId}
                        onClick={onLaterToggle}
                        className="grid min-h-11 w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <span className="flex items-center gap-1.5 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                          <ArrowDownToLine
                            aria-hidden="true"
                            className="size-4"
                          />
                          {laterLabel(later.length)}
                        </span>
                        <span
                          aria-hidden="true"
                          className={cn(
                            "truncate text-sm text-muted-foreground",
                            laterOpen && "invisible",
                          )}
                        >
                          {linesPreview(later)}
                        </span>
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "size-4.5 text-muted-foreground transition-transform",
                            laterOpen && "rotate-180",
                          )}
                        />
                      </button>
                    </h3>
                    <div id={laterId} hidden={!laterOpen}>
                      {laterOpen
                        ? rows(later, `Pas urgent · ${name}`, true)
                        : null}
                    </div>
                  </>
                )}
              </div>
            )}
            {taken.length > 0 && (searching || done || !hideTaken) ? (
              <div>
                <div className="mt-1 flex min-h-11 items-center justify-between gap-3">
                  <h3 className="text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
                    {takenLabel(taken.length)}
                  </h3>
                  {searching ? null : (
                    <Button
                      variant="ghost"
                      aria-label={clearTakenLabel(section.store)}
                      className={cn(
                        BUTTON,
                        "-mr-2 flex-none px-2 text-muted-foreground hover:text-foreground",
                      )}
                      onClick={() => onClear(taken)}
                    >
                      {CLEAR_ACTION}
                    </Button>
                  )}
                </div>
                {rows(taken, `Pris · ${name}`)}
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}

type ShoppingRowProps = {
  line: ShoppingLineView;
  /** Checked a moment ago: shown checked before the write is read back. */
  justChecked: boolean;
  /** In « Pas urgent »: not struck through, with « Remettre à acheter ». */
  later: boolean;
  /** Just put back to buy: a background a moment (`.shoprow--new`). */
  arrived: boolean;
  onCheck: (checked: boolean) => void;
  onOptions: () => void;
  onBackToBuy: () => void;
};

/**
 * An article: the whole line checks it, 56 px high; « … » opens its sheet.
 * Checked in part, it shows a dash and what is left to buy; a touch checks
 * what is left.
 */
function ShoppingRow({
  line,
  justChecked,
  later,
  arrived,
  onCheck,
  onOptions,
  onBackToBuy,
}: ShoppingRowProps) {
  const state = justChecked ? true : checkState(line);
  return (
    <li
      data-line={line.key}
      className={cn(
        "-mr-1.5 flex items-center transition-colors duration-700",
        arrived && "-ml-2 rounded-lg bg-today pl-2",
      )}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={state}
        onClick={() => onCheck(state !== true)}
        className="group/row flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-md py-2 pr-1 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6 flex-none place-items-center rounded-[0.5rem] border-[1.5px] border-input bg-card text-transparent transition-colors duration-150",
            state === "mixed" && "border-primary text-primary",
            state === true && "bg-muted text-muted-foreground",
          )}
        >
          {state === "mixed" ? (
            <Minus className="size-4" />
          ) : (
            <Check className="size-4" />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span
            className={cn(
              "flex flex-wrap items-center gap-x-2 gap-y-0.5 font-medium",
              later && "font-normal",
              state === true &&
                "font-normal text-muted-foreground line-through",
            )}
          >
            <span className="wrap-anywhere">
              {line.label}
              {line.pending ? (
                <span className="ml-1 inline-flex align-[-0.1875rem] no-underline">
                  <PendingMark />
                </span>
              ) : null}
            </span>
            {line.manualItem ? <ConflictFlag row={line.manualItem} /> : null}
          </span>
          {lineMeta(line).map((text) => (
            <span
              key={text}
              className={cn(
                "truncate text-sm/5 text-muted-foreground",
                state === "mixed" && "whitespace-normal",
              )}
            >
              {text}
            </span>
          ))}
        </span>
      </button>
      {later && state !== true ? (
        <button
          type="button"
          aria-label={backToBuyLabel(line.label)}
          onClick={onBackToBuy}
          className={ICON_BUTTON}
        >
          <ArrowUpToLine aria-hidden="true" />
        </button>
      ) : null}
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`Options pour ${line.label}`}
        onClick={onOptions}
        className={ICON_BUTTON}
      >
        <Ellipsis aria-hidden="true" />
      </button>
    </li>
  );
}

function sameKeys(a: ReadonlySet<string>, b: ReadonlySet<string>): boolean {
  return a.size === b.size && [...a].every((key) => b.has(key));
}
