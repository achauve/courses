"use client";

import { cn } from "cn";
import { Check, Plus } from "lucide-react";
import { useRef, useState, type FormEvent } from "react";

import { Input } from "@/components/ui/input";
import { FIELD, ICON_BUTTON } from "@/components/ui/styles";
import { StoreButton, StorePicker } from "@/features/dishes/store-picker";
import {
  type Store,
  useDeviceSetting,
  useLocalStore,
} from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

const ADD_FAILED = "L’article n’a pas pu être ajouté. Réessayez.";

/** Key of the device setting that remembers the store of the last article. */
export const LAST_STORE = "shopping.last-store";

/**
 * Adds an article by hand, at the top of the list: a label and its store,
 * like a line of ingredient. Enter adds and keeps the cursor in the field to
 * go on; the store offered is the last one used on this device.
 */
export function AddItem({ stores }: { stores: Store[] }) {
  const localStore = useLocalStore();
  const [label, setLabel] = useState("");
  const [lastStore, setLastStore] = useDeviceSetting(LAST_STORE);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const [failed, setFailed] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  // The store picked here counts at once, before the setting is written.
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const storeId = picked === undefined ? lastStore : picked;
  // A store deleted since is no longer offered.
  const store = stores.find((item) => item.id === storeId) ?? null;
  const text = label.trim();

  async function add(event: FormEvent) {
    event.preventDefault();
    input.current?.focus();
    if (text === "") return;
    // Emptied at once, before the write: Enter pressed again right away finds
    // nothing to add, and the next article can be typed meanwhile.
    setLabel("");
    setFailed(false);
    try {
      await localStore.shopping.addItem({
        label: text,
        storeId: store?.id ?? null,
      });
    } catch (error) {
      console.error(error);
      // The text comes back, unless another one is being typed.
      setLabel((current) => (current === "" ? text : current));
      setFailed(true);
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
          }}
          placeholder="Ajouter un article"
          aria-label="Nouvel article"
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
