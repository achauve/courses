"use client";

import { cn } from "cn";
import { Check, Plus, Repeat, ShoppingBasket } from "lucide-react";
import Link from "next/link";
import { useMemo, useRef, useState } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON, BUTTON_PRIMARY } from "@/components/ui/styles";
import {
  type ShoppingLineView,
  type Store,
  useLocalStore,
  useRegularChecks,
  useRegularItems,
} from "@/lib/local-db/hooks";
import type { CivilDate } from "@/lib/model/dates";

import {
  checkRegularItems,
  pickedItems,
  regularNote,
  type RegularCheck,
} from "./regular-check";
import {
  addRegularLabel,
  MANAGE_REGULAR,
  manageRegularLabel,
  REGULAR_TITLE,
  regularCountLabel,
} from "./shopping-text";

/** Where the regular items are managed (#164). */
export const REGULAR_ITEMS_PATH = "/courses/reguliers";

const ADD_FAILED = "Les articles n’ont pas pu être ajoutés. Réessayez.";
const TICK_FAILED = "L’article n’a pas pu être coché. Réessayez.";

type RegularPanelProps = {
  today: CivilDate;
  /** The lines of the shopping list, live. */
  lines: ShoppingLineView[];
  stores: Store[];
  onClose: () => void;
  /** The articles were added: their ids, and what they were made from. */
  onAdded: (ids: string[], items: RegularCheck[]) => void;
};

/**
 * « Faire le point » (ticket #164): the regular items in the order of the
 * household, ticked when missing at home, then added to the list in one go.
 * Nothing is written in the list before « Ajouter »; closed without it, the
 * ticks stay on this device until the end of the day.
 */
export function RegularPanel({
  today,
  lines,
  stores,
  onClose,
  onAdded,
}: RegularPanelProps) {
  const localStore = useLocalStore();
  const items = useRegularItems();
  // Past midnight, a new day begins without any tick.
  const [ticked, tick] = useRegularChecks(today);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);

  const checks = useMemo(
    () => (items ? checkRegularItems(items, lines, stores) : undefined),
    [items, lines, stores],
  );
  const picked = checks && ticked ? pickedItems(checks, ticked) : [];
  const empty = checks?.length === 0;

  async function add() {
    if (picked.length === 0 || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const ids = await localStore.shopping.addRegularItems(
        picked.map(({ label, store }) => ({
          label,
          storeId: store?.id ?? null,
        })),
      );
      onAdded(ids, picked);
    } catch (error) {
      console.error(error);
      setFailure(ADD_FAILED);
      setBusy(false);
    }
  }

  function toggle(id: string, checked: boolean) {
    setFailure(null);
    tick(id, checked).catch((error: unknown) => {
      console.error(error);
      setFailure(TICK_FAILED);
    });
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent
        initialFocus={titleRef}
        className={cn(
          !empty &&
            "h-[calc(100dvh-2.5rem)] lg:h-[min(42rem,calc(100dvh-4rem))]",
        )}
      >
        <SheetHeader
          closeLabel="Fermer"
          action={
            empty ? null : (
              <Link
                href={REGULAR_ITEMS_PATH}
                aria-label={manageRegularLabel}
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  BUTTON,
                  "flex-none px-3 text-primary",
                )}
              >
                {MANAGE_REGULAR}
              </Link>
            )
          }
        >
          <SheetTitle ref={titleRef} tabIndex={-1} className="outline-none">
            {REGULAR_TITLE}
          </SheetTitle>
          <SheetDescription>
            {empty
              ? "Ce que vous rachetez souvent."
              : "Cochez ce qui manque à la maison."}
          </SheetDescription>
        </SheetHeader>

        <SheetBody>
          {empty ? (
            <div className="flex flex-col items-center gap-2 px-4 py-6 text-center">
              <span className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-primary">
                <Repeat aria-hidden="true" className="size-6" />
              </span>
              <h3 className="font-display text-xl/7 font-semibold">
                Pas encore d’article régulier
              </h3>
              <p className="max-w-88 text-sm text-muted-foreground">
                Notez une fois ce que vous rachetez souvent : lait, yaourts,
                céréales… Avant les courses, vous n’aurez plus qu’à cocher ce
                qui manque.
              </p>
              <Link
                href={REGULAR_ITEMS_PATH}
                className={cn(buttonVariants(), BUTTON_PRIMARY, "mt-3")}
              >
                <Plus aria-hidden="true" />
                Créer ma liste
              </Link>
            </div>
          ) : null}
          {checks && ticked && !empty ? (
            <ul aria-label={REGULAR_TITLE} className="-mx-2">
              {checks.map((item) => (
                <RegularRow
                  key={item.id}
                  item={item}
                  ticked={ticked.has(item.id)}
                  onToggle={(checked) => toggle(item.id, checked)}
                />
              ))}
            </ul>
          ) : null}
        </SheetBody>

        {empty ? null : (
          <SheetFooter className="flex-col lg:flex-row lg:items-center">
            {failure ? (
              <p
                role="alert"
                className="text-sm text-destructive lg:mr-auto lg:self-center"
              >
                {failure}
              </p>
            ) : null}
            <p role="status" className="sr-only">
              {regularCountLabel(picked.length)}
            </p>
            <Button
              aria-disabled={picked.length === 0 || busy || undefined}
              onClick={() => void add()}
              className={cn(
                BUTTON_PRIMARY,
                "w-full aria-disabled:opacity-50 lg:w-auto lg:min-w-48",
              )}
            >
              {addRegularLabel(picked.length)}
            </Button>
          </SheetFooter>
        )}
      </SheetContent>
    </Sheet>
  );
}

const ROW = "flex min-h-14 w-full items-center gap-3 rounded-md p-2 text-left";

/**
 * A regular item: the whole line ticks it, 56 px high. One already to buy
 * keeps its place, without a box: it is only told.
 */
function RegularRow({
  item,
  ticked,
  onToggle,
}: {
  item: RegularCheck;
  ticked: boolean;
  onToggle: (checked: boolean) => void;
}) {
  const note = regularNote(item, ticked);
  const name = [item.label, ...note].join(", ");
  const text = (
    <span aria-hidden="true" className="flex min-w-0 flex-1 flex-col">
      <span
        className={cn(
          "font-medium",
          item.state === "toBuy" && "font-normal text-muted-foreground",
        )}
      >
        {item.label}
      </span>
      <span className="text-sm/5 text-muted-foreground">
        {note.join(" · ")}
      </span>
    </span>
  );

  if (item.state === "toBuy") {
    return (
      <li className={ROW}>
        <span
          aria-hidden="true"
          className="grid size-6 flex-none place-items-center text-muted-foreground"
        >
          <ShoppingBasket className="size-5" />
        </span>
        {text}
        <span className="sr-only">{name}</span>
      </li>
    );
  }
  return (
    <li>
      <button
        type="button"
        role="checkbox"
        aria-checked={ticked}
        aria-label={name}
        onClick={() => onToggle(!ticked)}
        className={cn(
          ROW,
          "transition-colors hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:bg-accent",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-6 flex-none place-items-center rounded-[0.5rem] border-[1.5px] border-input bg-card text-transparent transition-colors duration-150",
            ticked && "border-primary bg-primary text-primary-foreground",
          )}
        >
          <Check className="size-4" />
        </span>
        {text}
      </button>
    </li>
  );
}
