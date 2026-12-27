"use client";

import { cn } from "cn";
import {
  Check,
  ChevronDown,
  CircleAlert,
  Merge,
  Store as StoreIcon,
  Trash2,
} from "lucide-react";
import { useId, useRef, useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { BUTTON_OUTLINE, BUTTON_PRIMARY, FIELD } from "@/components/ui/styles";
import {
  useCategories,
  useLocalStore,
  useStores,
  useUpcomingMeals,
} from "@/lib/local-db/hooks";
import type { DishView } from "@/lib/local-db/hooks";
import { COURSE_LABELS, COURSES } from "@/lib/model/courses";
import { toCivilDate } from "@/lib/model/dates";
import { LABEL_MAX_LENGTH } from "@/lib/model/schema";

import { CategoryMark } from "@/features/categories/category-tag";
import { quoted } from "@/lib/quote";

import { ConflictFlag, ConflictNote } from "./dish-badges";
import { RecipeLink } from "./recipe-link";
import {
  commitDraft,
  draftStoreId,
  initialDishFormValues,
  isDirty,
  moveLine,
  removeLine,
  toDishInput,
  toggleCategory,
  updateLine,
  validateDishForm,
  type DishFormErrors,
  type DishFormValues,
} from "./dish-form-state";
import { deletionConsequence } from "./dish-text";
import {
  IngredientLines,
  type IngredientLinesHandle,
  type StoreTarget,
} from "./ingredient-lines";
import { MERGE_WITH_OTHER } from "./merge-text";
import { NewCategory } from "./new-category";
import { StorePicker } from "./store-picker";

const SAVE_FAILED =
  "L’enregistrement a échoué : rien n’a été modifié. Réessayez.";
const DELETE_FAILED =
  "La suppression a échoué : le plat est toujours là. Réessayez.";

type DishFormProps = {
  /** The dish to change; `null` to create one. */
  dish: DishView | null;
  /** Name of a new dish, when it comes from a search without result. */
  initialName?: string;
  /** The form was left without saving. */
  onClose: () => void;
  onSaved: (dishId: string) => void;
  onDeleted: () => void;
  /**
   * Leaves the form to merge the dish with another one (ticket #275); not
   * offered without it.
   */
  onMerge?: (dish: DishView) => void;
  /** Leaves the form for another dish: the original of a conflict copy. */
  onOpenDish: (dishId: string) => void;
  /** Under the title: what happens to the dish once saved. */
  subtitle?: string;
  /** Text of the save button, « Enregistrer » by default. */
  submitLabel?: string;
  /** From 1024 px, on the right of the screen rather than in its middle. */
  side?: boolean;
};

/**
 * Creates or changes a dish: name, categories, ingredients and their store.
 * Nothing is written before "Enregistrer", and leaving with changes asks
 * first. Mount it when the panel opens: it reads `dish` once.
 */
/**
 * A choice among the courses, drawn as a chip (`Chip`): a native radio
 * button, so that the arrows move the choice.
 */
const COURSE_CHOICE = cn(
  "relative isolate inline-flex min-h-11 cursor-pointer items-center px-3 text-sm font-medium whitespace-nowrap",
  "before:absolute before:inset-x-0 before:inset-y-1.5 before:-z-10 before:rounded-full before:border before:border-input before:bg-card before:transition-colors hover:before:bg-accent",
  "has-checked:text-primary-foreground has-checked:before:border-primary has-checked:before:bg-primary has-checked:hover:before:bg-primary",
  "has-focus-visible:before:ring-3 has-focus-visible:before:ring-ring/50",
);

const LINK =
  "min-h-11 px-1 text-sm font-semibold text-primary underline underline-offset-3";

export function DishForm({
  dish,
  initialName,
  onClose,
  onSaved,
  onDeleted,
  onMerge,
  onOpenDish,
  subtitle,
  submitLabel = "Enregistrer",
  side = false,
}: DishFormProps) {
  const localStore = useLocalStore();
  const loadedCategories = useCategories();
  const loadedStores = useStores();
  const categories = loadedCategories ?? [];
  const stores = loadedStores ?? [];

  const [initial] = useState(() => initialDishFormValues(dish, initialName));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<DishFormErrors>({});
  const [saving, setSaving] = useState(false);
  const [picker, setPicker] = useState<{
    /** A line, the adding line, or the dish itself (ticket #124). */
    target: StoreTarget | "dish";
    anchor: HTMLElement;
  } | null>(null);
  /** What leaving the form leads to, while the household is asked. */
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [creatingCategory, setCreatingCategory] = useState(false);
  // Escape drops a line being moved with the keyboard: it must not close the
  // form as well.
  const movingLine = useRef(false);

  const linesRef = useRef<IngredientLinesHandle>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<HTMLInputElement>(null);
  const nameId = useId();
  const nameErrorId = useId();
  const courseName = useId();
  const recipeUrlRef = useRef<HTMLInputElement>(null);
  const recipeUrlId = useId();
  const recipeUrlHintId = useId();
  const recipeUrlErrorId = useId();
  const categoriesHintId = useId();
  const ingredientsHintId = useId();
  const dishStoreLabelId = useId();
  const dishStoreHintId = useId();

  const update = (change: (current: DishFormValues) => DishFormValues) =>
    setValues(change);

  /** Leaves the form, after a confirmation when changes would be lost. */
  function leave(then: () => void) {
    if (saving) return;
    if (isDirty(values, initial)) setLeaving(() => then);
    else then();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = validateDishForm(values);
    setErrors(found);
    if (found.name) {
      nameRef.current?.focus();
      return;
    }
    if (found.recipeUrl) {
      recipeUrlRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      onSaved(
        await localStore.dishes.save(
          toDishInput(values, dish?.id),
          dish ?? undefined,
        ),
      );
    } catch (error) {
      console.error(error);
      setErrors({ save: SAVE_FAILED });
    } finally {
      setSaving(false);
    }
  }

  const pickerLine =
    picker && picker.target !== "draft" && picker.target !== "dish"
      ? values.lines.find(
          (line) => line.key === (picker.target as { key: string }).key,
        )
      : undefined;

  function selectStore(storeId: string | null) {
    if (!picker) return;
    const { target } = picker;
    update((current) =>
      target === "dish"
        ? { ...current, storeId }
        : target === "draft"
          ? { ...current, draftStoreId: storeId }
          : updateLine(current, target.key, { storeId }),
    );
    setPicker(null);
  }

  // The store of the dish is offered while it has no ingredient: a line
  // typed and not yet added counts as one.
  const withoutIngredient =
    values.lines.length === 0 && values.draftLabel.trim() === "";
  const dishStore = stores.find((store) => store.id === values.storeId) ?? null;

  // The lines show the name of their store: wait for the stores, so that no
  // line reads "Sans magasin" for an instant.
  if (loadedCategories === undefined || loadedStores === undefined) {
    return null;
  }

  return (
    <Sheet
      open
      onOpenChange={(open, details) => {
        if (open) return;
        if (details.reason === "escape-key") {
          if (movingLine.current) {
            // The key is for the line: the form stays open, lets it through.
            details.cancel();
            details.allowPropagation();
            return;
          }
          // A picker or a menu opened an instant ago may not listen yet:
          // Escape closes it, never the form under it.
          if (picker !== null) {
            details.cancel();
            setPicker(null);
            return;
          }
          if (linesRef.current?.closeMenu()) {
            details.cancel();
            return;
          }
          // Escape gives up the new category, then the form.
          if (creatingCategory) {
            details.cancel();
            setCreatingCategory(false);
            return;
          }
        }
        leave(onClose);
      }}
    >
      <SheetContent
        variant="full"
        side={side}
        initialFocus={dish ? undefined : nameRef}
      >
        <SheetHeader closeLabel="Fermer sans enregistrer">
          <SheetTitle>{dish ? "Modifier le plat" : "Nouveau plat"}</SheetTitle>
          {subtitle ? <SheetDescription>{subtitle}</SheetDescription> : null}
          {dish?.conflictKind ? (
            <SheetDescription className="mt-1">
              <ConflictFlag row={dish} />
            </SheetDescription>
          ) : null}
        </SheetHeader>
        <form
          noValidate
          onSubmit={save}
          className="flex min-h-0 flex-1 flex-col"
        >
          <SheetBody className="flex flex-col gap-6">
            {dish?.conflictKind ? (
              <ConflictNote
                dish={dish}
                onOpenOriginal={(id) => leave(() => onOpenDish(id))}
              />
            ) : null}

            <div className="flex flex-col gap-1.5">
              <label htmlFor={nameId} className="text-sm font-semibold">
                Nom
              </label>
              <Input
                ref={nameRef}
                id={nameId}
                value={values.name}
                onChange={(event) => {
                  const name = event.target.value;
                  update((current) => ({ ...current, name }));
                  if (errors.name || errors.save) {
                    setErrors(({ recipeUrl }) => ({ recipeUrl }));
                  }
                }}
                onKeyDown={(event) => {
                  // Enter goes on to the ingredients; saving is explicit.
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                    return;
                  }
                  event.preventDefault();
                  draftRef.current?.focus();
                }}
                placeholder="Ex. Gratin dauphinois"
                autoComplete="off"
                enterKeyHint="next"
                maxLength={LABEL_MAX_LENGTH}
                aria-invalid={errors.name ? true : undefined}
                aria-describedby={errors.name ? nameErrorId : undefined}
                className={FIELD}
              />
              {errors.name ? (
                <p
                  id={nameErrorId}
                  role="alert"
                  className="flex items-center gap-1.5 text-sm text-destructive"
                >
                  <CircleAlert aria-hidden="true" className="size-4" />
                  {errors.name}
                </p>
              ) : null}
            </div>

            <fieldset className="flex flex-col gap-1.5">
              <legend className="mb-1.5 text-sm font-semibold">Type</legend>
              <div className="-my-1.5 flex flex-wrap gap-x-2">
                {COURSES.map((course) => (
                  <label key={course} className={COURSE_CHOICE}>
                    <input
                      type="radio"
                      name={courseName}
                      value={course}
                      checked={values.course === course}
                      onChange={() =>
                        update((current) => ({ ...current, course }))
                      }
                      className="sr-only"
                    />
                    {COURSE_LABELS[course]}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="flex flex-col gap-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <label htmlFor={recipeUrlId} className="text-sm font-semibold">
                  Lien de la recette
                </label>
                <RecipeLink url={values.savedRecipeUrl} className={LINK}>
                  Ouvrir la recette
                </RecipeLink>
              </div>
              <Input
                ref={recipeUrlRef}
                id={recipeUrlId}
                type="url"
                inputMode="url"
                value={values.recipeUrl}
                onChange={(event) => {
                  const recipeUrl = event.target.value;
                  update((current) => ({ ...current, recipeUrl }));
                  if (errors.recipeUrl || errors.save) {
                    setErrors(({ name }) => ({ name }));
                  }
                }}
                onKeyDown={(event) => {
                  // As from the name: Enter goes on, saving is explicit.
                  if (event.key !== "Enter" || event.nativeEvent.isComposing) {
                    return;
                  }
                  event.preventDefault();
                  draftRef.current?.focus();
                }}
                placeholder="https://"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="next"
                aria-invalid={errors.recipeUrl ? true : undefined}
                aria-describedby={
                  errors.recipeUrl
                    ? `${recipeUrlErrorId} ${recipeUrlHintId}`
                    : recipeUrlHintId
                }
                className={FIELD}
              />
              <p id={recipeUrlHintId} className="text-sm text-muted-foreground">
                Facultatif. L’adresse de la page où se trouve la recette.
              </p>
              {errors.recipeUrl ? (
                <p
                  id={recipeUrlErrorId}
                  role="alert"
                  className="flex items-center gap-1.5 text-sm text-destructive"
                >
                  <CircleAlert aria-hidden="true" className="size-4" />
                  {errors.recipeUrl}
                </p>
              ) : null}
            </div>

            <div
              role="group"
              aria-label="Catégories"
              aria-describedby={categoriesHintId}
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-semibold">Catégories</span>
              <span
                id={categoriesHintId}
                className="text-sm text-muted-foreground"
              >
                {categories.length > 0
                  ? "Autant que vous voulez, ou aucune."
                  : "Aucune catégorie pour l’instant."}
              </span>
              <div className="flex flex-wrap gap-x-2">
                {categories.map((category) => {
                  const pressed = values.categoryIds.includes(category.id);
                  return (
                    <Chip
                      key={category.id}
                      pressed={pressed}
                      onClick={() =>
                        update((current) =>
                          toggleCategory(current, category.id),
                        )
                      }
                    >
                      {pressed ? (
                        <Check aria-hidden="true" />
                      ) : (
                        <CategoryMark category={category} />
                      )}
                      {category.label}
                    </Chip>
                  );
                })}
                <NewCategory
                  categories={categories}
                  open={creatingCategory}
                  onOpenChange={setCreatingCategory}
                  onAdded={(categoryId) =>
                    update((current) =>
                      current.categoryIds.includes(categoryId)
                        ? current
                        : toggleCategory(current, categoryId),
                    )
                  }
                />
              </div>
            </div>

            <div
              role="group"
              aria-label="Ingrédients"
              aria-describedby={ingredientsHintId}
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-semibold">Ingrédients</span>
              <span
                id={ingredientsHintId}
                className="text-sm text-muted-foreground"
              >
                Un par ligne. Le magasin est facultatif : chaque nouvelle ligne
                reprend celui de la précédente.
              </span>
              <IngredientLines
                ref={linesRef}
                lines={values.lines}
                draftLabel={values.draftLabel}
                draftStoreId={draftStoreId(values)}
                stores={stores}
                draftInputRef={draftRef}
                onLabelChange={(key, label) =>
                  update((current) => updateLine(current, key, { label }))
                }
                onRemove={(key) =>
                  update((current) => removeLine(current, key))
                }
                onMove={(from, to) =>
                  update((current) => moveLine(current, from, to))
                }
                onDraftChange={(draftLabel) =>
                  update((current) => ({ ...current, draftLabel }))
                }
                onCommitDraft={() => update(commitDraft)}
                onPickStore={(target, anchor) => setPicker({ target, anchor })}
                onMovingChange={(moving) => {
                  if (moving) movingLine.current = true;
                  // Released after the key event that ended the move.
                  else window.setTimeout(() => (movingLine.current = false), 0);
                }}
              />
            </div>

            {withoutIngredient ? (
              <div
                role="group"
                aria-labelledby={dishStoreLabelId}
                aria-describedby={dishStoreHintId}
                className="flex flex-col gap-1.5"
              >
                <span id={dishStoreLabelId} className="text-sm font-semibold">
                  Magasin du plat
                </span>
                <span
                  id={dishStoreHintId}
                  className="text-sm text-muted-foreground"
                >
                  Sans ingrédient, le plat lui-même figure dans la liste de
                  courses, rangé dans ce magasin. Sans magasin choisi, il va
                  dans le magasin par défaut.
                </span>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  aria-label={`Magasin du plat : ${dishStore?.label ?? "aucun"}`}
                  onClick={(event) =>
                    setPicker({ target: "dish", anchor: event.currentTarget })
                  }
                  className={cn(
                    FIELD,
                    "flex items-center gap-2 text-left lg:max-w-80",
                    dishStore === null && "text-muted-foreground",
                  )}
                >
                  <StoreIcon
                    aria-hidden="true"
                    className="size-4 flex-none text-muted-foreground"
                  />
                  <span className="truncate">
                    {dishStore?.label ?? "Aucun"}
                  </span>
                  <ChevronDown
                    aria-hidden="true"
                    className="ml-auto size-4 flex-none text-muted-foreground"
                  />
                </button>
              </div>
            ) : null}

            {dish ? (
              <div className="flex flex-col items-start border-t border-border pt-4">
                {onMerge && dish.conflictKind === null ? (
                  <Button
                    variant="ghost"
                    className="-ml-3 h-11 gap-2 rounded-lg px-3 text-sm font-semibold"
                    onClick={() => leave(() => onMerge(dish))}
                  >
                    <Merge aria-hidden="true" />
                    {MERGE_WITH_OTHER}
                  </Button>
                ) : null}
                <Button
                  variant="ghost"
                  className="-ml-3 h-11 gap-2 rounded-lg px-3 text-sm font-semibold text-destructive hover:bg-destructive-soft hover:text-destructive dark:hover:bg-destructive-soft"
                  onClick={() => setDeleting(true)}
                >
                  <Trash2 aria-hidden="true" />
                  Supprimer ce plat
                </Button>
              </div>
            ) : null}
          </SheetBody>
          {errors.save ? (
            <p
              role="alert"
              className="flex flex-none items-center gap-1.5 border-t border-border px-4 pt-3 text-sm text-destructive lg:px-6"
            >
              <CircleAlert aria-hidden="true" className="size-4 flex-none" />
              {errors.save}
            </p>
          ) : null}
          <SheetFooter className={errors.save ? "border-t-0" : undefined}>
            <Button
              variant="outline"
              className={`${BUTTON_OUTLINE} flex-1 lg:min-w-32 lg:flex-none`}
              onClick={() => leave(onClose)}
            >
              Annuler
            </Button>
            <Button
              type="submit"
              className={`${BUTTON_PRIMARY} flex-2 lg:min-w-32 lg:flex-none`}
            >
              {submitLabel}
            </Button>
          </SheetFooter>
        </form>

        {picker ? (
          <StorePicker
            anchor={picker.anchor}
            ingredient={
              picker.target === "dish"
                ? values.name.trim() || "ce plat"
                : picker.target === "draft"
                  ? values.draftLabel.trim() || null
                  : pickerLine?.label.trim() || "cet ingrédient"
            }
            value={
              picker.target === "dish"
                ? values.storeId
                : picker.target === "draft"
                  ? draftStoreId(values)
                  : (pickerLine?.storeId ?? null)
            }
            stores={stores}
            onSelect={selectStore}
            onClose={() => setPicker(null)}
          />
        ) : null}

        <ConfirmDialog
          open={leaving !== null}
          onCancel={() => setLeaving(null)}
          onConfirm={() => {
            const then = leaving;
            setLeaving(null);
            then?.();
          }}
          title="Quitter sans enregistrer ?"
          description={
            dish
              ? "Les modifications de ce plat ne seront pas enregistrées."
              : "Ce nouveau plat ne sera pas enregistré."
          }
          cancelLabel="Continuer la saisie"
          confirmLabel="Quitter"
          destructive
        />

        {dish && deleting ? (
          <DeleteDishDialog
            dish={dish}
            onCancel={() => setDeleting(false)}
            onDeleted={onDeleted}
            onFailed={() => {
              setDeleting(false);
              setErrors({ save: DELETE_FAILED });
            }}
          />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

type DeleteDishDialogProps = {
  dish: DishView;
  onCancel: () => void;
  onDeleted: () => void;
  onFailed: () => void;
};

/** Asks before deleting a dish, and says which coming meals lose it. */
function DeleteDishDialog({
  dish,
  onCancel,
  onDeleted,
  onFailed,
}: DeleteDishDialogProps) {
  const localStore = useLocalStore();
  const [today] = useState(() => toCivilDate(new Date()));
  const meals = useUpcomingMeals(dish.id, today);
  const removing = useRef(false);

  return (
    <ConfirmDialog
      // The question waits for the meals: it must name them.
      open={meals !== undefined}
      onCancel={onCancel}
      onConfirm={async () => {
        if (removing.current) return;
        removing.current = true;
        try {
          await localStore.dishes.remove(dish.id, { today, opened: dish });
        } catch (error) {
          console.error(error);
          removing.current = false;
          onFailed();
          return;
        }
        onDeleted();
      }}
      title={`Supprimer ${quoted(dish.name)} ?`}
      description={deletionConsequence(meals ?? [])}
      confirmLabel="Supprimer"
      destructive
    />
  );
}
