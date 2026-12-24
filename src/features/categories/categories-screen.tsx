"use client";

import { cn } from "cn";
import { ArrowLeft, CircleAlert, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";

import { PageHeader } from "@/components/app-shell/page-header";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import { BUTTON_PRIMARY, FIELD, ICON_BUTTON } from "@/components/ui/styles";
import {
  useCategories,
  useLocalStore,
  type CategoryView,
} from "@/lib/local-db/hooks";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";
import { useKeptRows } from "@/lib/use-kept-rows";

import { ConflictFlag } from "@/features/dishes/dish-badges";

import { CategoryEditor } from "./category-editor";
import { CategoryTag } from "./category-tag";
import {
  carriedByLabel,
  categoryLabelError,
  deletionText,
  deletionTitle,
} from "./category-text";

const NO_CATEGORIES: CategoryView[] = [];
const idOf = (category: CategoryView) => category.id;

const CREATE_FAILED = "La catégorie n’a pas pu être créée. Réessayez.";
const DELETE_FAILED =
  "La suppression a échoué : la catégorie est toujours là. Réessayez.";

/**
 * The categories of the household, under Plats: each one as its tag, with
 * the number of dishes that carry it; changed in place, deleted after a
 * confirmation, created at the bottom. The four initial ones are handled as
 * the others.
 */
export function CategoriesScreen() {
  const categories = useCategories();
  const localStore = useLocalStore();
  const [editing, setEditing] = useState<string | null>(null);
  const shown = useKeptRows(
    categories ?? NO_CATEGORIES,
    editing === null ? [] : [editing],
    idOf,
  );
  const [deleting, setDeleting] = useState<CategoryView | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const removing = useRef(false);
  // The edit button of a category closed in place takes the focus back.
  const [refocus, setRefocus] = useState<string | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  useEffect(() => {
    if (refocus === null) return;
    editButtons.current.get(refocus)?.focus();
  }, [refocus]);

  async function remove(category: CategoryView) {
    if (removing.current) return;
    removing.current = true;
    try {
      await localStore.categories.remove(category.id, category);
      setFailure(null);
    } catch (error) {
      console.error(error);
      setFailure(DELETE_FAILED);
    } finally {
      removing.current = false;
      setDeleting(null);
    }
  }

  return (
    <>
      <Link
        href="/plats"
        className="-mb-1 -ml-1 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-muted-foreground hover:text-foreground [&_svg]:size-4.5"
      >
        <ArrowLeft aria-hidden="true" />
        Plats
      </Link>
      <PageHeader
        title="Catégories"
        description="Pour trier vos plats et choisir plus vite. Un plat peut en porter plusieurs."
      />

      {categories ? (
        <div className="max-w-160">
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
            <ul
              aria-label="Catégories"
              className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
            >
              {shown.map((category) => (
                <li
                  key={category.id}
                  className="border-t border-border first:border-t-0"
                >
                  {editing === category.id ? (
                    <CategoryEditor
                      category={category}
                      categories={categories}
                      onDone={() => {
                        setEditing(null);
                        setRefocus(category.id);
                      }}
                    />
                  ) : (
                    <div
                      className={cn(
                        "flex min-h-14 items-center py-1 pr-1 pl-4",
                        category.conflictKind !== null &&
                          "shadow-[inset_3px_0_0_var(--warning)]",
                      )}
                    >
                      <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                        <CategoryTag category={category} />
                        <ConflictFlag row={category} />
                        <span className="text-sm text-muted-foreground">
                          {carriedByLabel(category.dishCount)}
                        </span>
                      </span>
                      <button
                        type="button"
                        ref={(element) => {
                          if (element) {
                            editButtons.current.set(category.id, element);
                          } else {
                            editButtons.current.delete(category.id);
                          }
                        }}
                        aria-label={`Modifier ${category.label}`}
                        onClick={() => {
                          setRefocus(null);
                          setEditing(category.id);
                        }}
                        className={ICON_BUTTON}
                      >
                        <Pencil aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Supprimer ${category.label}`}
                        onClick={() => setDeleting(category)}
                        className={ICON_BUTTON}
                      >
                        <Trash2 aria-hidden="true" />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              Aucune catégorie pour l’instant : créez la première ci-dessous.
            </p>
          )}

          <AddCategory categories={categories} />
        </div>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          if (deleting) void remove(deleting);
        }}
        title={deleting ? deletionTitle(deleting.label) : ""}
        description={deleting ? deletionText(deleting.dishCount) : ""}
        confirmLabel="Supprimer"
        destructive
      />
    </>
  );
}

/**
 * Creates a category (`.catadd`): the store gives it a hue the others use
 * little, without pictogram. The field stays ready for the next one.
 */
function AddCategory({ categories }: { categories: CategoryView[] }) {
  const localStore = useLocalStore();
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const creating = useRef(false);
  const fieldId = useId();
  const errorId = useId();
  const hintId = useId();

  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating.current) return;
    const nameError = categoryLabelError(label, categories);
    if (nameError) {
      setError(nameError);
      return;
    }
    creating.current = true;
    try {
      await localStore.categories.create({ label: label.trim() });
      setLabel("");
    } catch (failure) {
      console.error(failure);
      setError(CREATE_FAILED);
    } finally {
      creating.current = false;
    }
  }

  return (
    <div className="mt-6">
      <form onSubmit={add} className="flex items-end gap-2">
        <div className="flex flex-1 flex-col gap-1.5">
          <label htmlFor={fieldId} className="text-sm font-semibold">
            Nouvelle catégorie
          </label>
          <Input
            id={fieldId}
            value={label}
            onChange={(event) => {
              setLabel(event.target.value);
              setError(null);
            }}
            placeholder="Ex. Plat du dimanche"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={LABEL_MAX_LENGTH}
            aria-invalid={error !== null || undefined}
            aria-describedby={error ? `${errorId} ${hintId}` : hintId}
            className={cn(
              FIELD,
              error && "border-destructive dark:border-destructive",
            )}
          />
        </div>
        <Button type="submit" className={BUTTON_PRIMARY}>
          <Plus aria-hidden="true" />
          Ajouter
        </Button>
      </form>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="mt-1.5 flex items-center gap-1.5 text-sm text-destructive"
        >
          <CircleAlert aria-hidden="true" className="size-4" />
          {error}
        </p>
      ) : null}
      <p id={hintId} className="mt-2 text-sm text-muted-foreground">
        Une couleur lui est attribuée automatiquement ; vous pourrez la changer
        et choisir un pictogramme.
      </p>
    </div>
  );
}
