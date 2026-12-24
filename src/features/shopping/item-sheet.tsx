"use client";

import { cn } from "cn";
import {
  ArrowDownToLine,
  ArrowUpToLine,
  Ban,
  Check,
  Repeat,
  Store as StoreIcon,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON, BUTTON_OUTLINE, FIELD } from "@/components/ui/styles";
import type { ShoppingLineView, Store } from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import {
  BACK_TO_BUY_ACTION,
  BACK_TO_BUY_NOTE,
  NOT_URGENT_ACTION,
  NOT_URGENT_NOTE,
} from "./order-text";
import { REGULAR_ITEMS_PATH } from "./regular-panel";
import {
  makeRegularNote,
  MANAGE_REGULAR,
  manageRegularLabel,
  MENU_KEPT_NOTE,
  mealLabel,
  sheetSubtitle,
  storeName,
} from "./shopping-text";

/** Typed by hand only: it can be renamed, and has no dish to name. */
export const isManual = (line: ShoppingLineView) =>
  line.sources.every((source) => source.kind === "manual");

type ItemSheetProps = {
  line: ShoppingLineView;
  stores: Store[];
  onClose: () => void;
  /** Another store for this list (`null`: no store). */
  onMove: (storeId: string | null) => void;
  /** The name of an article typed by hand; null: the line has none. */
  article: { label: string; typed: string | null } | null;
  onType: (name: string) => void;
  onRename: (label: string) => void;
  onDelete: () => void;
  /** « Passer en pas urgent » (true) or « Remettre à acheter » (ticket #138). */
  onNotUrgent: (notUrgent: boolean) => void;
  /** It is among the regular items, by its name (ticket #164). */
  regular: boolean;
  /** « Ajouter aux articles réguliers », to this store (null: none). */
  onMakeRegular: (storeId: string | null) => void;
};

const SECTION_LABEL =
  "mt-4 mb-1 text-xs/4 font-semibold tracking-[0.08em] text-muted-foreground uppercase first:mt-0";

/**
 * The sheet of an article (« … »): for which dishes and meals, with the
 * state of each, and its store for this list only. An article typed by hand
 * can also be renamed or deleted here.
 */
export function ItemSheet({
  line,
  stores,
  onClose,
  onMove,
  article,
  onType,
  onRename,
  onDelete,
  onNotUrgent,
  regular,
  onMakeRegular,
}: ItemSheetProps) {
  const store = stores.find((item) => item.id === line.storeId) ?? null;
  const manual = isManual(line);
  // A dish to plan is not an article.
  const canBeRegular = line.sources.some((source) => source.kind !== "dish");
  // Its usual store, not the one chosen for this time only.
  const regularStore = line.sources.some((source) => source.kind === "planned")
    ? (stores.find((item) => item.id === line.usualStoreId) ?? null)
    : store;
  const storeGroupId = `magasin-${line.key}`;

  const option = (storeId: string | null, icon: ReactNode, label: string) => {
    const checked = storeId === line.storeId;
    return (
      <button
        key={storeId ?? "none"}
        type="button"
        role="radio"
        aria-checked={checked}
        onClick={() => (checked ? onClose() : onMove(storeId))}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm font-medium hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none aria-checked:font-semibold [&_svg]:size-5 [&_svg]:flex-none [&_svg]:text-muted-foreground"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">
          {label}
          {storeId === line.usualStoreId ? (
            <span className="ml-2 font-normal text-muted-foreground">
              habituel
            </span>
          ) : null}
        </span>
        {checked ? (
          <Check aria-hidden="true" className="text-primary!" />
        ) : null}
      </button>
    );
  };

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent>
        <SheetHeader closeLabel="Fermer">
          <SheetTitle>{line.label}</SheetTitle>
          <SheetDescription>
            {line.notUrgent
              ? `${storeName(store)} · pas urgent`
              : sheetSubtitle(line, store)}
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          {line.checked ? null : (
            <div className="mb-4">
              <Button
                variant="outline"
                className={cn(BUTTON_OUTLINE, "w-full")}
                onClick={() => onNotUrgent(!line.notUrgent)}
              >
                {line.notUrgent ? (
                  <ArrowUpToLine aria-hidden="true" />
                ) : (
                  <ArrowDownToLine aria-hidden="true" />
                )}
                {line.notUrgent ? BACK_TO_BUY_ACTION : NOT_URGENT_ACTION}
              </Button>
              <p className="mt-2 text-sm text-muted-foreground">
                {line.notUrgent ? BACK_TO_BUY_NOTE : NOT_URGENT_NOTE}
              </p>
            </div>
          )}
          {article ? (
            <RenameItem {...article} onType={onType} onRename={onRename} />
          ) : null}
          {manual ? null : (
            <>
              <h3 className={SECTION_LABEL}>Pour</h3>
              <ul className="divide-y divide-border">
                {line.sources.map((source) =>
                  source.kind === "planned" ? (
                    <li
                      key={source.itemId}
                      className="flex items-baseline justify-between gap-4 py-2.5"
                    >
                      <span>
                        {source.dishName}
                        <small className="block text-sm text-muted-foreground">
                          {mealLabel(source.date, source.slot)}
                        </small>
                      </span>
                      <span className="flex-none text-sm text-muted-foreground">
                        {source.checked
                          ? "Déjà pris"
                          : source.notUrgent
                            ? "Pas urgent"
                            : "À acheter"}
                      </span>
                    </li>
                  ) : source.kind === "dish" ? (
                    <li
                      key={source.itemId}
                      className="flex items-baseline justify-between gap-4 py-2.5"
                    >
                      <span>
                        Plat à prévoir
                        <small className="block text-sm text-muted-foreground">
                          {mealLabel(source.date, source.slot)}
                        </small>
                      </span>
                      <span className="flex-none text-sm text-muted-foreground">
                        {source.checked
                          ? "Déjà pris"
                          : source.notUrgent
                            ? "Pas urgent"
                            : "À acheter"}
                      </span>
                    </li>
                  ) : (
                    <li key={source.itemId} className="py-2.5">
                      Ajouté à la main
                    </li>
                  ),
                )}
              </ul>
            </>
          )}

          <h3 id={storeGroupId} className={SECTION_LABEL}>
            {manual ? "Magasin" : "Magasin, pour cette fois"}
          </h3>
          <div
            role="radiogroup"
            aria-labelledby={storeGroupId}
            className="-mx-3"
          >
            {stores.map((item) =>
              option(item.id, <StoreIcon aria-hidden="true" />, item.label),
            )}
            {option(null, <Ban aria-hidden="true" />, "Sans magasin")}
          </div>
          {manual ? null : (
            <p className="mt-2 text-sm text-muted-foreground">
              {line.sources.every((source) => source.kind === "dish")
                ? "Le déplacement vaut pour cette liste seulement. Pour changer le magasin habituel, choisissez-le dans le plat ; sans magasin choisi, c’est le magasin par défaut de l’écran Magasins."
                : "Le déplacement vaut pour cette liste seulement. Pour changer le magasin habituel, modifiez l’ingrédient dans le plat."}
            </p>
          )}

          {canBeRegular ? (
            <>
              <h3 className={SECTION_LABEL}>Article régulier</h3>
              {regular ? (
                <div className="flex min-h-11 items-center gap-2.5 text-sm">
                  <Repeat
                    aria-hidden="true"
                    className="size-5 flex-none text-primary"
                  />
                  <span className="min-w-0 flex-1">
                    Déjà dans vos articles réguliers
                  </span>
                  <Link
                    href={REGULAR_ITEMS_PATH}
                    aria-label={manageRegularLabel}
                    className={cn(
                      buttonVariants({ variant: "ghost" }),
                      BUTTON,
                      "-mr-3 flex-none px-3 text-primary",
                    )}
                  >
                    {MANAGE_REGULAR}
                  </Link>
                </div>
              ) : (
                <>
                  <Button
                    variant="outline"
                    className={cn(BUTTON_OUTLINE, "w-full")}
                    onClick={() => onMakeRegular(regularStore?.id ?? null)}
                  >
                    <Repeat aria-hidden="true" />
                    Ajouter aux articles réguliers
                  </Button>
                  <p className="mt-2 text-sm text-muted-foreground">
                    {makeRegularNote(regularStore)}
                  </p>
                </>
              )}
            </>
          ) : null}

          {/* Every line, an article of the menu too (ticket #159). */}
          <Button
            variant="outline"
            className={cn(
              BUTTON_OUTLINE,
              "mt-5 w-full border-destructive text-destructive hover:bg-destructive/10 hover:text-destructive lg:w-auto dark:border-destructive dark:hover:bg-destructive/10",
            )}
            onClick={onDelete}
          >
            Supprimer l’article
          </Button>
          {manual ? null : (
            <p className="mt-2 text-sm text-muted-foreground">
              {MENU_KEPT_NOTE}
            </p>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

/** The label of an article typed by hand, changed in place. */
function RenameItem({
  label,
  typed,
  onType,
  onRename,
}: {
  label: string;
  /** What was typed; null: nothing, the field shows the label. */
  typed: string | null;
  onType: (name: string) => void;
  onRename: (label: string) => void;
}) {
  const value = typed ?? label;
  const text = value.trim();
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (text !== "" && text !== label) onRename(text);
      }}
    >
      <label htmlFor="article-nom" className={cn(SECTION_LABEL, "block")}>
        Nom de l’article
      </label>
      <div className="flex gap-2">
        <Input
          id="article-nom"
          value={value}
          onChange={(event) => onType(event.target.value)}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          className={cn(FIELD, "flex-1")}
        />
        <Button
          type="submit"
          variant="outline"
          aria-disabled={text === "" || text === label || undefined}
          className={cn(BUTTON_OUTLINE, "aria-disabled:text-muted-foreground")}
        >
          Renommer
        </Button>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">Ajouté à la main.</p>
    </form>
  );
}
