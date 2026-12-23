"use client";

import { cn } from "cn";
import { Check, CircleAlert, Plus } from "lucide-react";
import { useId, useState, type FormEvent, type RefObject } from "react";

import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import { StoreButton, StorePicker } from "@/features/dishes/store-picker";
import {
  useLocalStore,
  type RegularItemView,
  type Store,
} from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import { addedText, takenLabel, takenText } from "./regular-item-text";

const ADD_FAILED = "L’article n’a pas pu être ajouté. Réessayez.";

type AddRegularItemProps = {
  items: RegularItemView[];
  stores: Store[];
  inputRef: RefObject<HTMLInputElement | null>;
  onAdded: (id: string) => void;
};

/**
 * Adds a regular item at the end of the list: a name and its store, like the
 * field of the shopping list. Enter adds and keeps the cursor in the field,
 * to type the whole list in one go; the store stays that of the last one.
 */
export function AddRegularItem({
  items,
  stores,
  inputRef,
  onAdded,
}: AddRegularItemProps) {
  const localStore = useLocalStore();
  const [label, setLabel] = useState("");
  const [storeId, setStoreId] = useState<string | null>(null);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const errorId = useId();

  // A store deleted since is no longer offered.
  const store = stores.find((item) => item.id === storeId) ?? null;
  const text = label.trim();

  async function add(event: FormEvent) {
    event.preventDefault();
    inputRef.current?.focus();
    if (text === "") return;
    setAdded(null);
    const taken = takenLabel(text, items);
    if (taken !== null) {
      setError(takenText(taken));
      return;
    }
    // Emptied at once, before the write: Enter pressed again right away finds
    // nothing to add, and the next article can be typed meanwhile.
    setLabel("");
    setError(null);
    let failure: string;
    try {
      const id = await localStore.regularItems.create({
        label: text,
        storeId: store?.id ?? null,
      });
      if (id !== null) {
        setAdded(text);
        onAdded(id);
        return;
      }
      // It came meanwhile, from the other phone.
      failure = takenText(text);
    } catch (cause) {
      console.error(cause);
      failure = ADD_FAILED;
    }
    // The text comes back, unless another one is being typed.
    setLabel((now) => (now === "" ? text : now));
    setError(failure);
  }

  return (
    <form
      aria-label="Ajouter un article régulier"
      noValidate
      onSubmit={add}
      className="-mx-1.5 mt-3 lg:mt-5"
    >
      <div className="relative grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center lg:grid-cols-[2.75rem_minmax(0,1fr)_11rem_2.75rem]">
        <span className="grid size-11 place-items-center text-muted-foreground">
          <Plus aria-hidden="true" className="size-5" />
        </span>
        <Input
          ref={inputRef}
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
            setError(null);
            setAdded(null);
          }}
          placeholder="Ajouter un article régulier"
          aria-label="Nouvel article régulier"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          aria-invalid={error !== null || undefined}
          aria-describedby={error ? errorId : undefined}
          className={cn(
            FIELD,
            text === "" && "border-dashed",
            error && "border-destructive dark:border-destructive",
          )}
        />
        <StoreButton
          store={store}
          label="Magasin du nouvel article régulier"
          onClick={setPicking}
        />
        {text !== "" ? (
          <button
            type="submit"
            aria-label={`Ajouter ${text}`}
            className={cn(
              ICON_BUTTON,
              "col-start-3 row-start-1 text-primary before:bg-today-border/28 hover:before:bg-today-border/55 lg:col-start-4",
            )}
          >
            <Check aria-hidden="true" />
          </button>
        ) : null}
      </div>

      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-center gap-1.5 pl-11 text-sm text-destructive lg:mt-1"
        >
          <CircleAlert aria-hidden="true" className="size-4 flex-none" />
          {error}
        </p>
      ) : null}
      {/* Always in the page, so that each article added is announced. */}
      <p role="status" className="pl-11 text-sm text-muted-foreground lg:mt-1">
        {added === null ? null : addedText(added)}
      </p>

      {picking ? (
        <StorePicker
          anchor={picking}
          ingredient={text || null}
          newItem="article"
          value={store?.id ?? null}
          stores={stores}
          onSelect={(id) => {
            setStoreId(id);
            setPicking(null);
            inputRef.current?.focus();
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </form>
  );
}
