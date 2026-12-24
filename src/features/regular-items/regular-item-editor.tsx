"use client";

import { cn } from "cn";
import { ChevronDown, CircleAlert, Store as StoreIcon } from "lucide-react";
import { useId, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, FIELD } from "@/components/ui/styles";
import { StorePicker } from "@/features/dishes/store-picker";
import {
  useLocalStore,
  type RegularItemView,
  type Store,
} from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import { NAME_MISSING, takenLabel, takenText } from "./regular-item-text";

const SAVE_FAILED =
  "L’enregistrement a échoué : rien n’a été modifié. Réessayez.";

type RegularItemEditorProps = {
  item: RegularItemView;
  items: RegularItemView[];
  stores: Store[];
  /** Something was typed or chosen: from then on, it must stay open. */
  onTouched: () => void;
  /** Saved or cancelled. */
  onDone: () => void;
};

/**
 * A regular item opened in place (`.cateditor`): its name and its store.
 * Nothing is written before « Enregistrer »; Escape cancels.
 *
 * It follows the other phone until something is typed or chosen here, then
 * shows the article as it was at that time: the change is made from that
 * version, and only what was changed is written (ticket #190).
 */
export function RegularItemEditor({
  item: current,
  items,
  stores,
  onTouched,
  onDone,
}: RegularItemEditorProps) {
  const localStore = useLocalStore();
  const [opened, setOpened] = useState<RegularItemView | null>(null);
  const item = opened ?? current;
  const touch = () => {
    if (opened !== null) return;
    setOpened(item);
    onTouched();
  };
  // Undefined until typed or chosen here.
  const [typed, setTyped] = useState<string | undefined>(undefined);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const nameId = useId();
  const errorId = useId();

  const store =
    picked === undefined
      ? item.store
      : (stores.find((candidate) => candidate.id === picked) ?? null);
  const label = typed ?? item.label;
  const text = label.trim();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    if (text === "") {
      setError(NAME_MISSING);
      return;
    }
    const taken = text === item.label ? null : takenLabel(text, items, item);
    if (taken !== null) {
      setError(takenText(taken));
      return;
    }
    const changes = {
      ...(text === item.label ? {} : { label: text }),
      ...(picked === undefined || picked === item.storeId
        ? {}
        : { storeId: picked }),
    };
    if (Object.keys(changes).length === 0) {
      onDone();
      return;
    }
    setSaving(true);
    try {
      if (!(await localStore.regularItems.update(item.id, changes, item))) {
        setSaving(false);
        setError(takenText(text));
        return;
      }
    } catch (failure) {
      console.error(failure);
      setSaving(false);
      setError(SAVE_FAILED);
      return;
    }
    onDone();
  }

  return (
    <>
      <form
        aria-label={`Modifier ${item.label}`}
        noValidate
        onSubmit={save}
        onKeyDown={(event) => {
          // The choice of the store takes its own Escape, even before the
          // focus has moved into it.
          if (event.key === "Escape" && picking === null) {
            event.preventDefault();
            onDone();
          }
        }}
        className="flex flex-col gap-4 bg-muted p-4"
      >
        <div className="flex flex-col gap-1.5">
          <label htmlFor={nameId} className="text-sm font-semibold">
            Nom
          </label>
          <Input
            id={nameId}
            autoFocus
            value={label}
            onChange={(event) => {
              touch();
              setTyped(event.target.value);
              setError(null);
            }}
            autoComplete="off"
            enterKeyHint="done"
            maxLength={LABEL_MAX_LENGTH}
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? errorId : undefined}
            className={cn(
              FIELD,
              error && "border-destructive dark:border-destructive",
            )}
          />
          {error ? (
            <p
              id={errorId}
              role="alert"
              className="flex items-center gap-1.5 text-sm text-destructive"
            >
              <CircleAlert aria-hidden="true" className="size-4 flex-none" />
              {error}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col gap-1.5">
          <span aria-hidden="true" className="text-sm font-semibold">
            Magasin
          </span>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={`Magasin de ${item.label} : ${store?.label ?? "aucun"}`}
            onClick={(event) => setPicking(event.currentTarget)}
            className={cn(
              FIELD,
              "flex w-full items-center gap-2 border text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:flex-none [&_svg]:text-muted-foreground",
            )}
          >
            <StoreIcon aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">
              {store?.label ?? "Sans magasin"}
            </span>
            <ChevronDown aria-hidden="true" />
          </button>
        </div>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={onDone}
            className={BUTTON_OUTLINE}
          >
            Annuler
          </Button>
          <Button type="submit" disabled={saving} className={BUTTON_PRIMARY}>
            Enregistrer
          </Button>
        </div>
      </form>

      {/* Out of the form: Escape in the picker closes the picker only. */}
      {picking ? (
        <StorePicker
          anchor={picking}
          ingredient={text || item.label}
          value={store?.id ?? null}
          stores={stores}
          onSelect={(id) => {
            touch();
            setPicked(id);
            setPicking(null);
          }}
          onClose={() => setPicking(null)}
        />
      ) : null}
    </>
  );
}
