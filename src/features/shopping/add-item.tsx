"use client";

import { cn } from "cn";
import { Check, Plus, Store as StoreIcon } from "lucide-react";
import {
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import { StoreButton, StorePicker } from "@/features/dishes/store-picker";
import {
  type ShoppingLineView,
  type Store,
  useDeviceSetting,
  useLocalStore,
  useRememberedItems,
} from "@/lib/local-db/hooks";
import { suggestItems, type RememberedItem } from "@/lib/model/item-memory";
import { normalizeLabel } from "@/lib/model/labels";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import {
  SUGGESTIONS_LABEL,
  suggestionCount,
  suggestionName,
} from "./suggestion-text";

const ADD_FAILED = "L’article n’a pas pu être ajouté. Réessayez.";

/** Key of the device setting that remembers the store of the last article. */
export const LAST_STORE = "shopping.last-store";

/**
 * Adds an article by hand, at the top of the list: a label and its store,
 * like a line of ingredient. Enter adds and keeps the cursor in the field to
 * go on; the store offered is the last one used on this device.
 *
 * While a label is typed, the articles added by hand before that match it are
 * offered under the field (ticket #139), each with the store it was last
 * added to; choosing one adds it there at once. A store just chosen in the
 * picker counts instead. An article with a line of `lines` still to buy is
 * not offered: adding it would only merge it into that line.
 */
export function AddItem({
  stores,
  lines,
  onAdd,
}: {
  stores: Store[];
  lines: ShoppingLineView[];
  /** An article is being added to this store, null: none. */
  onAdd: (storeId: string | null) => void;
}) {
  const localStore = useLocalStore();
  const memory = useRememberedItems();
  const [label, setLabel] = useState("");
  const [lastStore, setLastStore] = useDeviceSetting(LAST_STORE);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();

  // The store picked here counts at once, before the setting is written.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const storeId = picked === undefined ? lastStore : picked;
  // A store deleted since is no longer offered.
  const store = stores.find((item) => item.id === storeId) ?? null;
  const text = label.trim();

  // A store chosen in the picker since the last article added goes to the
  // suggestions too, instead of their own.
  const [storeChosen, setStoreChosen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // The option Enter adds: moved by the arrows only. A pointer resting where
  // the list opens must not change what Enter adds.
  const [active, setActive] = useState<number | null>(null);

  const listed = useMemo(
    () =>
      new Set(
        lines
          .filter((line) => !line.checked)
          .map((line) => normalizeLabel(line.label)),
      ),
    [lines],
  );
  const suggestions = useMemo(
    () => (memory ? suggestItems(memory, label, listed) : []),
    [memory, label, listed],
  );
  const open = focused && !dismissed && suggestions.length > 0;
  // The list may change under the cursor (a sync): never past its end.
  const current = open && active !== null && active < suggestions.length;
  const optionId = (index: number) => `${listId}-${index}`;
  const storeOf = (item: RememberedItem) =>
    storeChosen
      ? store
      : (stores.find((candidate) => candidate.id === item.storeId) ?? null);

  async function save(added: string, addedStore: Store | null) {
    input.current?.focus();
    const typed = label;
    // Emptied at once, before the write: Enter pressed again right away finds
    // nothing to add, and the next article can be typed meanwhile.
    setLabel("");
    setActive(null);
    setStoreChosen(false);
    setFailed(false);
    onAdd(addedStore?.id ?? null);
    try {
      await localStore.shopping.addItem({
        label: added,
        storeId: addedStore?.id ?? null,
      });
    } catch (error) {
      console.error(error);
      // The text comes back, unless another one is being typed.
      setLabel((now) => (now === "" ? typed : now));
      setFailed(true);
    }
  }

  function add(event: FormEvent) {
    event.preventDefault();
    input.current?.focus();
    if (current) return void choose(suggestions[active!]!);
    if (text === "") return;
    void save(text, store);
  }

  function choose(item: RememberedItem) {
    void save(item.label, storeOf(item));
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing) return;
    const last = suggestions.length - 1;
    if (event.key === "ArrowDown" && last >= 0) {
      event.preventDefault();
      if (!open) {
        setDismissed(false);
        setActive(0);
      } else setActive(current ? Math.min(active! + 1, last) : 0);
    } else if (event.key === "ArrowUp" && open) {
      event.preventDefault();
      // Up from the first one goes back to the text typed.
      setActive(current && active! > 0 ? active! - 1 : null);
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      setDismissed(true);
      setActive(null);
    }
  }

  return (
    <form
      aria-label="Ajouter un article"
      noValidate
      onSubmit={add}
      className="-mx-1.5 mt-3 lg:mt-5 lg:max-w-xl"
    >
      <div className="relative grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center lg:grid-cols-[2.75rem_minmax(0,1fr)_11rem_2.75rem]">
        <span className="grid size-11 place-items-center text-muted-foreground">
          <Plus aria-hidden="true" className="size-5" />
        </span>
        <Input
          ref={input}
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
            setFailed(false);
            setDismissed(false);
            setActive(null);
          }}
          onKeyDown={onKeyDown}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          placeholder="Ajouter un article"
          aria-label="Nouvel article"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={current ? optionId(active!) : undefined}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          className={cn(FIELD, text === "" && "border-dashed")}
        />
        <StoreButton
          store={store}
          label="Magasin du nouvel article"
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

      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label={SUGGESTIONS_LABEL}
          // A press on an option is not a press out of the field: the
          // keyboard stays open for the next article.
          onMouseDown={(event) => event.preventDefault()}
          className="mt-1 mr-11 ml-11 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-sm lg:mr-[13.75rem]"
        >
          {suggestions.map((item, index) => {
            const itemStore = storeOf(item);
            return (
              <li
                key={item.key}
                id={optionId(index)}
                role="option"
                aria-selected={current && index === active}
                aria-label={suggestionName(item.label, itemStore)}
                onClick={() => choose(item)}
                className={cn(
                  "flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 py-1.5 hover:bg-accent",
                  current && index === active && "bg-accent",
                )}
              >
                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                <span className="flex max-w-[45%] flex-none items-center gap-1.5 text-[0.8125rem] text-muted-foreground">
                  <StoreIcon aria-hidden="true" className="size-4 flex-none" />
                  <span className="truncate">
                    {itemStore?.label ?? "Sans magasin"}
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p role="status" className="sr-only">
        {open ? suggestionCount(suggestions.length) : ""}
      </p>

      {failed ? (
        <p role="alert" className="mt-1 pl-11 text-sm text-destructive">
          {ADD_FAILED}
        </p>
      ) : null}

      {picking ? (
        <StorePicker
          anchor={picking}
          ingredient={text || null}
          newItem="article"
          value={store?.id ?? null}
          stores={stores}
          onSelect={(id) => {
            // Should the setting not be written, the store still counts here.
            setPicked(id);
            setStoreChosen(true);
            setLastStore(id).catch(() => undefined);
            setPicking(null);
            input.current?.focus();
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </form>
  );
}
