"use client";

import { cn } from "cn";
import { Ban, Check, ChevronDown, Store as StoreIcon } from "lucide-react";
import {
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent } from "@/components/ui/popover";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON_OUTLINE, FIELD } from "@/components/ui/styles";
import { useLocalStore, type Store } from "@/lib/local-db/hooks";
import { normalizeLabel } from "@/lib/model/labels";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { useIsDesktop } from "@/lib/use-media-query";

type StorePickerProps = {
  /** The button the picker was opened from; the menu is anchored to it. */
  anchor: HTMLElement | null;
  /** The ingredient the store is chosen for; `null` for the one being added. */
  ingredient: string | null;
  /**
   * What is being added, when `ingredient` is null: an ingredient by
   * default, an article, or the articles of an imported list.
   */
  newItem?: "ingredient" | "article" | "import";
  value: string | null;
  stores: Store[];
  /** Called with the chosen store (`null`: no store); the picker then closes. */
  onSelect: (storeId: string | null) => void;
  onClose: () => void;
};

/**
 * Chooses the store of an ingredient among those of the household, or creates
 * one on the spot. A panel at the bottom on mobile, a menu anchored to the
 * line from 1024 px.
 */
export function StorePicker({
  anchor,
  ingredient,
  newItem = "ingredient",
  value,
  stores,
  onSelect,
  onClose,
}: StorePickerProps) {
  const isDesktop = useIsDesktop();
  const localStore = useLocalStore();
  const [newLabel, setNewLabel] = useState("");
  const checkedRef = useRef<HTMLButtonElement>(null);
  const newLabelRef = useRef<HTMLInputElement>(null);
  const creating = useRef(false);
  const [createFailed, setCreateFailed] = useState(false);

  const newName = newItem === "ingredient" ? "ingrédient" : "article";
  const subject =
    ingredient ??
    (newItem === "import" ? "Articles importés" : `Nouvel ${newName}`);
  const groupLabel = ingredient
    ? `Magasin de ${ingredient}`
    : newItem === "import"
      ? "Magasin des articles importés"
      : `Magasin du nouvel ${newName}`;
  const trimmedLabel = newLabel.trim();

  async function createStore(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (creating.current) return;
    if (trimmedLabel === "") {
      newLabelRef.current?.focus();
      return;
    }
    // A store that already exists is chosen rather than created twice.
    const existing = stores.find(
      (store) => normalizeLabel(store.label) === normalizeLabel(trimmedLabel),
    );
    if (existing) {
      onSelect(existing.id);
      return;
    }
    creating.current = true;
    try {
      onSelect(await localStore.stores.create({ label: trimmedLabel }));
    } catch (error) {
      console.error(error);
      setCreateFailed(true);
    } finally {
      creating.current = false;
    }
  }

  /** Arrows, Home and End move the focus among the stores; a press chooses. */
  function moveFocus(event: KeyboardEvent<HTMLDivElement>) {
    const options = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]'),
    ];
    const current = options.indexOf(document.activeElement as HTMLElement);
    let next: number;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") {
      next = (current + 1) % options.length;
    } else if (event.key === "ArrowUp" || event.key === "ArrowLeft") {
      next = (current - 1 + options.length) % options.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = options.length - 1;
    } else {
      return;
    }
    event.preventDefault();
    options[next]?.focus();
  }

  // One stop in the tab order for the whole group: the chosen store.
  const hasChecked =
    value === null || stores.some((store) => store.id === value);

  const option = (
    storeId: string | null,
    icon: ReactNode,
    label: string,
  ): ReactNode => {
    const checked = storeId === value;
    return (
      <button
        key={storeId ?? "none"}
        ref={checked ? checkedRef : undefined}
        type="button"
        role="radio"
        aria-checked={checked}
        tabIndex={checked || (!hasChecked && storeId === null) ? 0 : -1}
        onClick={() => onSelect(storeId)}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-md px-3 text-left text-sm font-medium hover:bg-accent aria-checked:font-semibold [&_svg]:size-5 [&_svg]:flex-none [&_svg]:text-muted-foreground"
      >
        {icon}
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {checked ? (
          <Check aria-hidden="true" className="text-primary!" />
        ) : null}
      </button>
    );
  };

  const content = (
    <>
      <div role="radiogroup" aria-label={groupLabel} onKeyDown={moveFocus}>
        {option(null, <Ban aria-hidden="true" />, "Sans magasin")}
        {stores.map((store) =>
          option(store.id, <StoreIcon aria-hidden="true" />, store.label),
        )}
      </div>
      <form
        noValidate
        onSubmit={createStore}
        className="mt-2 flex items-center gap-2 border-t border-border px-2 pt-3 lg:mt-1 lg:px-1 lg:pt-2 lg:pb-1"
      >
        <Input
          ref={newLabelRef}
          value={newLabel}
          onChange={(event) => {
            setNewLabel(event.target.value);
            setCreateFailed(false);
          }}
          placeholder="Nouveau magasin"
          aria-label="Nouveau magasin"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          className={`${FIELD} flex-1`}
        />
        <Button type="submit" variant="outline" className={BUTTON_OUTLINE}>
          Ajouter
        </Button>
      </form>
      {createFailed ? (
        <p role="alert" className="px-2 pt-2 text-sm text-destructive lg:px-1">
          Le magasin n’a pas pu être créé. Réessayez.
        </p>
      ) : null}
    </>
  );

  const onOpenChange = (open: boolean) => {
    if (!open) onClose();
  };

  if (isDesktop) {
    return (
      <Popover open onOpenChange={onOpenChange}>
        <PopoverContent
          anchor={anchor}
          side="bottom"
          align="end"
          aria-label={groupLabel}
          initialFocus={checkedRef}
          className="w-76 gap-0 rounded-lg border border-border p-1 shadow-md ring-0"
        >
          {content}
        </PopoverContent>
      </Popover>
    );
  }

  return (
    <Sheet open onOpenChange={onOpenChange}>
      <SheetContent
        initialFocus={checkedRef}
        className="px-2 pb-[calc(0.75rem+env(safe-area-inset-bottom))]"
      >
        <SheetHeader closeLabel="Fermer" className="px-2 pt-3 pr-0 pb-2">
          <SheetTitle>Magasin</SheetTitle>
          <SheetDescription>{subject}</SheetDescription>
        </SheetHeader>
        {content}
      </SheetContent>
    </Sheet>
  );
}

/**
 * The store of a line (`.storebtn`): under the label on mobile, beside it
 * from 1024 px, in a grid of the ingredient row. Opens the `StorePicker`.
 */
export function StoreButton({
  store,
  label,
  onClick,
}: {
  store: Store | null;
  label: string;
  onClick: (anchor: HTMLElement) => void;
}) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={`${label} : ${store?.label ?? "aucun"}`}
      onClick={(event) => onClick(event.currentTarget)}
      className={cn(
        "col-start-2 row-start-2 inline-flex min-h-11 max-w-full items-start gap-1.5 justify-self-start rounded-lg pt-[0.3125rem] pr-2 pl-1 text-left text-sm/5 font-medium",
        "lg:col-start-3 lg:row-start-1 lg:ml-2 lg:items-center lg:justify-self-stretch lg:border lg:border-input lg:bg-card lg:py-0 lg:pr-2.5 lg:pl-3",
        store === null && "font-normal text-muted-foreground",
      )}
    >
      <StoreIcon
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground lg:mt-0"
      />
      <span className="truncate">{store?.label ?? "Sans magasin"}</span>
      <ChevronDown
        aria-hidden="true"
        className="mt-0.5 size-4 flex-none text-muted-foreground lg:mt-0 lg:ml-auto"
      />
    </button>
  );
}
