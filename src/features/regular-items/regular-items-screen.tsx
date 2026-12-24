"use client";

import { ArrowLeft, CircleAlert, Repeat } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { UndoToast, type UndoNotice } from "@/components/ui/undo-toast";
import {
  useLocalStore,
  useRegularItems,
  useStores,
  type RegularItemView,
} from "@/lib/local-db/hooks";
import { useKeptRows } from "@/lib/use-kept-rows";

import { AddRegularItem } from "./add-regular-item";
import { RegularItemList, type FocusTarget } from "./regular-item-list";
import { removedText, takenText } from "./regular-item-text";

const NO_ITEMS: RegularItemView[] = [];
const idOf = (item: RegularItemView) => item.id;

const DELETE_FAILED =
  "La suppression a échoué : l’article est toujours là. Réessayez.";
const RESTORE_FAILED = "L’article n’a pas pu être remis. Réessayez.";
const EDITED_DELETED =
  "L’article que vous modifiiez a été supprimé entre-temps.";

/**
 * What the household buys again and again (ticket #164), in the order of the
 * tour of the house: added at the top, renamed and given a store in place,
 * moved by their handle, deleted at once with « Annuler ». Nothing here
 * touches the current shopping list.
 */
export function RegularItemsScreen() {
  const items = useRegularItems();
  const stores = useStores();
  const localStore = useLocalStore();
  const [addedId, setAddedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  // What is typed is never lost: the article stays open then (ticket #190).
  const [touched, setTouched] = useState(false);
  const shown = useKeptRows(
    items ?? NO_ITEMS,
    touched && editing !== null ? [editing] : [],
    idOf,
  );
  const [failure, setFailure] = useState<string | null>(null);
  const [notice, setNotice] = useState<UndoNotice | null>(null);
  const noticeId = useRef(0);
  const fieldRef = useRef<HTMLInputElement>(null);
  // The row that takes the focus once it shows (see `RegularItemList`).
  const pendingFocusRef = useRef<FocusTarget | null>(null);

  const dismiss = useCallback(() => setNotice(null), []);

  // Deleted on the other phone while it was open here, nothing typed: said,
  // and not opened again by itself if it comes back.
  if (
    editing !== null &&
    !touched &&
    items &&
    !items.some((row) => row.id === editing)
  ) {
    setEditing(null);
    setFailure(EDITED_DELETED);
  }
  useEffect(() => {
    if (failure === EDITED_DELETED) fieldRef.current?.focus();
  }, [failure]);

  /** Announces the deletion, with its « Annuler ». */
  function showRemoved(item: RegularItemView) {
    noticeId.current += 1;
    setNotice({
      id: noticeId.current,
      message: removedText(item.label),
      onUndo: () => void restore(item),
    });
  }

  async function remove(item: RegularItemView) {
    const index = items?.findIndex((row) => row.id === item.id) ?? -1;
    try {
      await localStore.regularItems.remove(item.id);
    } catch (error) {
      console.error(error);
      setFailure(DELETE_FAILED);
      return;
    }
    // The next article, else the one before, else the field.
    const next = items?.[index + 1] ?? items?.[index - 1];
    if (next) pendingFocusRef.current = { id: next.id, target: "edit" };
    else fieldRef.current?.focus();
    setFailure(null);
    showRemoved(item);
  }

  async function restore(item: RegularItemView) {
    pendingFocusRef.current = { id: item.id, target: "edit" };
    try {
      if (await localStore.regularItems.restore(item.id)) {
        setFailure(null);
        return;
      }
      // Its name was given to another article meanwhile.
      setFailure(takenText(item.label));
    } catch (error) {
      console.error(error);
      setFailure(RESTORE_FAILED);
      showRemoved(item);
    }
    pendingFocusRef.current = null;
    fieldRef.current?.focus();
  }

  return (
    <>
      <Link
        href="/courses"
        className="-mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground [&_svg]:size-4.5"
      >
        <ArrowLeft aria-hidden="true" />
        Liste de courses
      </Link>
      <PageHeader
        title="Articles réguliers"
        description="Ce que vous rachetez souvent. Rangez-les dans l’ordre où vous faites le tour de la maison."
      />

      {items && stores ? (
        <div className="max-w-160">
          <AddRegularItem
            items={items}
            stores={stores}
            inputRef={fieldRef}
            onAdded={(id) => {
              setAddedId(id);
              setFailure(null);
            }}
          />
          {failure ? (
            <p
              role="alert"
              className="mt-4 flex items-center gap-1.5 text-sm text-destructive"
            >
              <CircleAlert aria-hidden="true" className="size-4" />
              {failure}
            </p>
          ) : null}
          {shown.length > 0 ? (
            <RegularItemList
              items={shown}
              stores={stores}
              addedId={addedId}
              editing={editing}
              onEditingChange={(id) => {
                setEditing(id);
                setTouched(false);
                setFailure(null);
              }}
              onTouched={() => setTouched(true)}
              pendingFocusRef={pendingFocusRef}
              onDelete={(item) => void remove(item)}
              onFailure={setFailure}
            />
          ) : (
            <div className="mt-4 flex flex-col items-center gap-2 rounded-2xl border border-dashed border-input px-6 py-10 text-center">
              <span className="mb-1 grid size-14 place-items-center rounded-full bg-accent text-primary">
                <Repeat aria-hidden="true" className="size-6" />
              </span>
              <h2 className="font-display text-xl/7 font-semibold">
                Pas encore d’article régulier
              </h2>
              <p className="max-w-88 text-sm text-muted-foreground">
                Ajoutez ce que vous rachetez souvent : lait, yaourts, céréales…
                Choisissez le magasin de chacun, une fois pour toutes.
              </p>
            </div>
          )}
        </div>
      ) : null}

      <UndoToast notice={notice} onDismiss={dismiss} keepFocus />
    </>
  );
}
