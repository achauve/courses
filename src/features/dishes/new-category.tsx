"use client";

import { cn } from "cn";
import { CircleAlert, Plus, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { BUTTON_PRIMARY, FIELD, ICON_BUTTON } from "@/components/ui/styles";
import { useLocalStore, type CategoryView } from "@/lib/local-db/hooks";
import { normalizeLabel } from "@/lib/model/labels";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

const CREATE_FAILED = "La catégorie n’a pas pu être créée. Réessayez.";
const NAME_MISSING = "Donnez un nom à la catégorie.";

type NewCategoryProps = {
  categories: CategoryView[];
  /** The category created, or the existing one of the same name. */
  onAdded: (categoryId: string) => void;
  /** Whether the field is open, for Escape to close it before the form. */
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

/**
 * Creates a category without leaving the dish form (`.chip--new`, then
 * `.inline-create`). It is written at once, available to every dish; its hue
 * is given by the store, its pictogram is chosen in the categories screen.
 * It sits inside the dish form: Enter adds the category, it never submits
 * the dish.
 */
export function NewCategory({
  categories,
  onAdded,
  open,
  onOpenChange,
}: NewCategoryProps) {
  const chipRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);

  // Closed (added, cancelled, Escape): the focus goes back to the chip.
  useEffect(() => {
    if (wasOpen.current && !open) chipRef.current?.focus();
    wasOpen.current = open;
  }, [open]);

  if (!open) {
    return (
      <Chip
        ref={chipRef}
        onClick={() => onOpenChange(true)}
        className="text-primary before:border-dashed before:bg-transparent"
      >
        <Plus aria-hidden="true" />
        Nouvelle catégorie
      </Chip>
    );
  }
  return (
    <NewCategoryField
      categories={categories}
      onAdded={(categoryId) => {
        onAdded(categoryId);
        onOpenChange(false);
      }}
      onCancel={() => onOpenChange(false)}
    />
  );
}

type NewCategoryFieldProps = {
  categories: CategoryView[];
  onAdded: (categoryId: string) => void;
  onCancel: () => void;
};

function NewCategoryField({
  categories,
  onAdded,
  onCancel,
}: NewCategoryFieldProps) {
  const localStore = useLocalStore();
  const [label, setLabel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const creating = useRef(false);
  const hintId = useId();
  const errorId = useId();

  async function add() {
    if (creating.current) return;
    const trimmed = label.trim();
    if (trimmed === "") {
      setError(NAME_MISSING);
      return;
    }
    // A category of the same name is checked rather than created twice.
    const existing = categories.find(
      (category) => normalizeLabel(category.label) === normalizeLabel(trimmed),
    );
    if (existing) {
      onAdded(existing.id);
      return;
    }
    creating.current = true;
    try {
      onAdded(await localStore.categories.create({ label: trimmed }));
    } catch (failure) {
      console.error(failure);
      setError(CREATE_FAILED);
    } finally {
      creating.current = false;
    }
  }
  return (
    <div className="flex basis-full flex-col gap-1.5 pt-1">
      <div className="flex items-center gap-2">
        <Input
          autoFocus
          value={label}
          onChange={(event) => {
            setLabel(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              void add();
            }
          }}
          aria-label="Nom de la nouvelle catégorie"
          aria-describedby={error ? `${errorId} ${hintId}` : hintId}
          aria-invalid={error !== null || undefined}
          autoComplete="off"
          enterKeyHint="done"
          maxLength={LABEL_MAX_LENGTH}
          className={cn(
            FIELD,
            "flex-1",
            error && "border-destructive dark:border-destructive",
          )}
        />
        <Button
          type="button"
          className={BUTTON_PRIMARY}
          onClick={() => void add()}
        >
          Ajouter
        </Button>
        <button
          type="button"
          aria-label="Annuler la nouvelle catégorie"
          onClick={onCancel}
          className={ICON_BUTTON}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {error ? (
        <p
          id={errorId}
          role="alert"
          className="flex items-center gap-1.5 text-sm text-destructive"
        >
          <CircleAlert aria-hidden="true" className="size-4" />
          {error}
        </p>
      ) : null}
      <span id={hintId} className="text-sm text-muted-foreground">
        Elle sera cochée pour ce plat et proposée pour tous les autres. Sa
        couleur et son pictogramme se règlent dans Plats › Catégories.
      </span>
    </div>
  );
}
