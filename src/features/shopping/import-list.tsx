"use client";

import { cn } from "cn";
import { ChevronDown, Store as StoreIcon } from "lucide-react";
import { useId, useMemo, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON_PRIMARY, FIELD } from "@/components/ui/styles";
import { StorePicker } from "@/features/dishes/store-picker";
import {
  type Store,
  useDeviceSetting,
  useLocalStore,
} from "@/lib/local-db/hooks";
import { quoted } from "@/lib/quote";

import { LAST_STORE } from "./add-item";
import { readPastedList } from "./pasted-list";
import {
  importButtonLabel,
  importCountLabel,
  importNotes,
} from "./shopping-text";

const IMPORT_FAILED = "La liste n’a pas pu être importée. Réessayez.";

type ImportListProps = {
  stores: Store[];
  onClose: () => void;
  /** The articles were added: their ids, and the store they went to. */
  onImported: (ids: string[], store: Store | null) => void;
};

/**
 * Imports a list pasted as text (ticket #136): one article per line, all to
 * the same store, the last one used on this device by default. The text is
 * read as it is typed, and kept nowhere: it goes with the panel.
 */
export function ImportList({ stores, onClose, onImported }: ImportListProps) {
  const localStore = useLocalStore();
  const [text, setText] = useState("");
  const [lastStore, setLastStore] = useDeviceSetting(LAST_STORE);
  const [picked, setPicked] = useState<string | null | undefined>(undefined);
  const [picking, setPicking] = useState<HTMLElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const fieldId = useId();

  const storeId = picked === undefined ? lastStore : picked;
  // A store deleted since is no longer offered.
  const store = stores.find((item) => item.id === storeId) ?? null;
  const list = useMemo(() => readPastedList(text), [text]);
  const count = list.labels.length;
  const notes = importNotes(list);

  async function importList(event: FormEvent) {
    event.preventDefault();
    if (count === 0 || busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const ids = await localStore.shopping.addItems(
        list.labels,
        store?.id ?? null,
      );
      onImported(ids, store);
    } catch (error) {
      console.error(error);
      setFailed(true);
      setBusy(false);
    }
  }

  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <SheetContent>
        <SheetHeader closeLabel="Fermer">
          <SheetTitle>Importer une liste</SheetTitle>
          <SheetDescription>
            Un article par ligne. Les cases {quoted("- [ ]")} et les puces sont
            retirées, les lignes déjà cochées ignorées.
          </SheetDescription>
        </SheetHeader>
        <SheetBody>
          <form
            noValidate
            onSubmit={importList}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-1.5">
              <label htmlFor={fieldId} className="text-sm font-semibold">
                Liste à importer
              </label>
              <textarea
                id={fieldId}
                value={text}
                onChange={(event) => {
                  setText(event.target.value);
                  setFailed(false);
                }}
                rows={6}
                placeholder={"- [ ] Pain\n- [ ] Beurre"}
                autoComplete="off"
                spellCheck={false}
                className={cn(
                  FIELD,
                  "h-auto max-h-64 min-h-36 w-full resize-y border py-2.5 outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
                )}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <span aria-hidden="true" className="text-sm font-semibold">
                Magasin
              </span>
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={`Magasin des articles importés : ${store?.label ?? "aucun"}`}
                onClick={(event) => setPicking(event.currentTarget)}
                className={cn(
                  FIELD,
                  "flex items-center gap-2 border text-left lg:max-w-80",
                  store === null && "text-muted-foreground",
                )}
              >
                <StoreIcon
                  aria-hidden="true"
                  className="size-4 flex-none text-muted-foreground"
                />
                <span className="truncate">
                  {store?.label ?? "Sans magasin"}
                </span>
                <ChevronDown
                  aria-hidden="true"
                  className="ml-auto size-4 flex-none text-muted-foreground"
                />
              </button>
            </div>

            <div role="status" className="text-sm">
              <p className="font-semibold">{importCountLabel(count)}</p>
              {notes.map((note) => (
                <p key={note} className="text-muted-foreground">
                  {note}
                </p>
              ))}
            </div>

            {failed ? (
              <p role="alert" className="text-sm text-destructive">
                {IMPORT_FAILED}
              </p>
            ) : null}

            <Button
              type="submit"
              disabled={count === 0 || busy}
              className={cn(BUTTON_PRIMARY, "w-full lg:w-auto lg:self-end")}
            >
              {importButtonLabel(count)}
            </Button>
          </form>
        </SheetBody>

        {picking ? (
          <StorePicker
            anchor={picking}
            ingredient={null}
            newItem="import"
            value={store?.id ?? null}
            stores={stores}
            onSelect={(id) => {
              // Should the setting not be written, the store still counts here.
              setPicked(id);
              setLastStore(id).catch(() => undefined);
              setPicking(null);
            }}
            onClose={() => setPicking(null)}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}
