"use client";

import { cn } from "cn";
import { Check, ChevronDown, Ellipsis, Minus, Store } from "lucide-react";

import { ICON_BUTTON } from "@/components/ui/styles";
import { ConflictFlag, PendingMark } from "@/features/dishes/dish-badges";
import type {
  ShoppingLineView,
  ShoppingSection as Section,
} from "@/lib/local-db/hooks";

import {
  allTakenLabel,
  checkState,
  lineMeta,
  storeName,
  takenLabel,
  toBuyLabel,
} from "./shopping-text";

/** Key of a section: its store, or « none » for the articles without one. */
export const sectionKey = (section: Pick<Section, "store">) =>
  section.store?.id ?? "none";

type ShoppingSectionProps = {
  section: Section;
  /** « Masquer les articles pris » is on. */
  hideTaken: boolean;
  /** Lines just checked, still shown among the articles to buy. */
  settling: ReadonlySet<string>;
  /** A store where everything is taken was opened again. */
  open: boolean;
  onToggle: () => void;
  onCheck: (line: ShoppingLineView, checked: boolean) => void;
  onOptions: (line: ShoppingLineView) => void;
};

/**
 * The articles of one store: those to buy by label, then the taken ones
 * struck through under « Pris ». The name of the store stays at the top of
 * the screen on mobile; a card from 1024 px. A store where everything is
 * taken folds into one line, which opens it again.
 */
export function ShoppingSection({
  section,
  hideTaken,
  settling,
  open,
  onToggle,
  onCheck,
  onOptions,
}: ShoppingSectionProps) {
  const toBuy = section.lines.filter(
    (line) => !line.checked || settling.has(line.key),
  );
  const taken = section.lines.filter(
    (line) => line.checked && !settling.has(line.key),
  );
  const done = toBuy.length === 0;
  const titleId = `magasin-${sectionKey(section)}`;
  const name = storeName(section.store);
  const rows = (lines: ShoppingLineView[], label: string) => (
    <ul aria-label={label} className="divide-y divide-border">
      {lines.map((line) => (
        <ShoppingRow
          key={line.key}
          line={line}
          justChecked={settling.has(line.key)}
          onCheck={(checked) => onCheck(line, checked)}
          onOptions={() => onOptions(line)}
        />
      ))}
    </ul>
  );

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "mt-3 lg:mt-0 lg:mb-6 lg:break-inside-avoid lg:rounded-2xl lg:border lg:border-border lg:bg-card lg:px-4 lg:pt-1 lg:pb-2 lg:shadow-sm",
        done && "lg:pb-1",
      )}
    >
      <h2
        id={titleId}
        className={cn(
          "sticky top-[env(safe-area-inset-top)] z-10 -mx-4 flex min-h-11 items-center justify-between gap-3 border-b border-border bg-background px-4 font-display text-[1.1875rem]/6 font-semibold",
          "lg:static lg:mx-0 lg:bg-transparent lg:px-0",
          done && !open && "lg:border-b-0",
        )}
      >
        {done ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={onToggle}
            className="flex min-h-11 w-full items-center gap-3 text-left focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
          >
            <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
              <Check
                aria-hidden="true"
                className="size-4.5 flex-none text-primary"
              />
              <span className="truncate">{name}</span>
            </span>
            <span className="ml-auto flex-none font-sans text-sm font-medium text-muted-foreground">
              {allTakenLabel(taken.length)}
            </span>
            <ChevronDown
              aria-hidden="true"
              className={cn(
                "size-4.5 flex-none text-muted-foreground transition-transform",
                open && "rotate-180",
              )}
            />
          </button>
        ) : (
          <>
            <span className="flex min-w-0 items-center gap-2">
              <Store
                aria-hidden="true"
                className="size-4.5 flex-none text-muted-foreground"
              />
              <span className="truncate">{name}</span>
            </span>
            <span className="flex-none font-sans text-sm font-medium text-muted-foreground">
              {toBuyLabel(toBuy.length)}
            </span>
          </>
        )}
      </h2>

      {done ? null : rows(toBuy, `À acheter · ${name}`)}

      {taken.length > 0 && (done ? open : !hideTaken) ? (
        <div>
          {done ? null : (
            <h3 className="mt-3 mb-1 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase">
              {takenLabel(taken.length)}
            </h3>
          )}
          {rows(taken, `Pris · ${name}`)}
        </div>
      ) : null}
    </section>
  );
}

type ShoppingRowProps = {
  line: ShoppingLineView;
  /** Checked a moment ago: shown checked before the write is read back. */
  justChecked: boolean;
  onCheck: (checked: boolean) => void;
  onOptions: () => void;
};

/**
 * An article: the whole line checks it, 56 px high; « … » opens its sheet.
 * Checked in part, it shows a dash and what is left to buy; a touch checks
 * what is left.
 */
function ShoppingRow({
  line,
  justChecked,
  onCheck,
  onOptions,
}: ShoppingRowProps) {
  const state = justChecked ? true : checkState(line);
  return (
    <li data-line={line.key} className="-mr-1.5 flex items-center">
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
              state === true &&
                "font-normal text-muted-foreground line-through",
            )}
          >
            <span>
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
