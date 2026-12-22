/**
 * State of the dish form, as pure functions: nothing is written to the local
 * database until the form is saved.
 */
import type { DishView } from "@/lib/local-db/hooks";
import type { DishInput } from "@/lib/local-db/hooks";
import { DEFAULT_COURSE, type Course } from "@/lib/model/courses";
import {
  parseRecipeUrlInput,
  RECIPE_URL_MAX_LENGTH,
} from "@/lib/model/recipe-url";
import { labelSchema, LABEL_MAX_LENGTH } from "@/lib/model/schema";

export interface IngredientLine {
  /** Identity of the line in the form; survives reordering. */
  key: string;
  /** Identifier of the stored ingredient; absent for a new line. */
  id?: string;
  label: string;
  storeId: string | null;
}

export interface DishFormValues {
  name: string;
  course: Course;
  /** Text of the field « Lien de la recette ». */
  recipeUrl: string;
  /** The link the dish had when the form opened. */
  savedRecipeUrl: string | null;
  /**
   * Store of the dish, chosen while it has no ingredient (ticket #124).
   * A deleted store reads as none.
   */
  storeId: string | null;
  /** The store the form showed when it opened. */
  savedStoreId: string | null;
  categoryIds: string[];
  lines: IngredientLine[];
  /** Text typed in the line that adds an ingredient. */
  draftLabel: string;
  /**
   * Store chosen for the line that adds an ingredient. `undefined` until the
   * household chooses one: the line then takes the store of the last line.
   */
  draftStoreId?: string | null;
}

let lastKey = 0;

export function newLineKey(): string {
  lastKey += 1;
  return `line-${lastKey}`;
}

export function initialDishFormValues(
  dish: DishView | null,
  name = "",
): DishFormValues {
  return {
    name: dish?.name ?? name,
    course: dish?.course ?? DEFAULT_COURSE,
    recipeUrl: dish?.recipeUrl ?? "",
    savedRecipeUrl: dish?.recipeUrl ?? null,
    storeId: dish?.defaultStore?.id ?? null,
    savedStoreId: dish?.defaultStore?.id ?? null,
    categoryIds: dish?.categories.map((category) => category.id) ?? [],
    lines:
      dish?.ingredients.map((ingredient) => ({
        key: newLineKey(),
        id: ingredient.id,
        label: ingredient.label,
        // A deleted store reads as no store.
        storeId: ingredient.defaultStore?.id ?? null,
      })) ?? [],
    draftLabel: "",
  };
}

/** Store of the next ingredient: the chosen one, else that of the last line. */
export function draftStoreId(values: DishFormValues): string | null {
  if (values.draftStoreId !== undefined) return values.draftStoreId;
  return values.lines.at(-1)?.storeId ?? null;
}

/** Turns the text of the adding line into a line. No-op when it is blank. */
export function commitDraft(values: DishFormValues): DishFormValues {
  const label = values.draftLabel.trim();
  if (label === "") return values;
  return {
    ...values,
    lines: [
      ...values.lines,
      { key: newLineKey(), label, storeId: draftStoreId(values) },
    ],
    draftLabel: "",
    // The next line follows the one just added.
    draftStoreId: undefined,
  };
}

export function toggleCategory(
  values: DishFormValues,
  categoryId: string,
): DishFormValues {
  const categoryIds = values.categoryIds.includes(categoryId)
    ? values.categoryIds.filter((id) => id !== categoryId)
    : [...values.categoryIds, categoryId];
  return { ...values, categoryIds };
}

export function updateLine(
  values: DishFormValues,
  key: string,
  changes: Partial<Pick<IngredientLine, "label" | "storeId">>,
): DishFormValues {
  return {
    ...values,
    lines: values.lines.map((line) =>
      line.key === key ? { ...line, ...changes } : line,
    ),
  };
}

export function removeLine(
  values: DishFormValues,
  key: string,
): DishFormValues {
  return { ...values, lines: values.lines.filter((line) => line.key !== key) };
}

/** Moves the line at `from` to `to`; out-of-range moves change nothing. */
export function moveLine(
  values: DishFormValues,
  from: number,
  to: number,
): DishFormValues {
  const { lines } = values;
  if (from === to || !lines[from] || to < 0 || to >= lines.length) {
    return values;
  }
  const moved = [...lines];
  const [line] = moved.splice(from, 1);
  moved.splice(to, 0, line);
  return { ...values, lines: moved };
}

/**
 * What saving the form writes. Blank lines are dropped, and a text left in
 * the adding line counts as a line: forgetting Enter loses nothing.
 */
export function toDishInput(values: DishFormValues, id?: string): DishInput {
  const { lines } = commitDraft(values);
  return {
    ...(id ? { id } : {}),
    name: values.name.trim(),
    course: values.course,
    recipeUrl: recipeUrlOf(values),
    // Left as the form showed it, the store of the dish is not written: a
    // store deleted then put back is the dish's again.
    ...(values.storeId === values.savedStoreId
      ? {}
      : { defaultStoreId: values.storeId }),
    categoryIds: values.categoryIds,
    ingredients: lines
      .map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        label: line.label.trim(),
        defaultStoreId: line.storeId,
      }))
      .filter((line) => line.label !== ""),
  };
}

/**
 * The link saving the form writes. Left as it was, the link the dish had is
 * kept as is: rewriting it in its parsed form would be a change. An address
 * the form refuses never gets this far (`validateDishForm`).
 */
function recipeUrlOf(values: DishFormValues): string | null {
  const text = values.recipeUrl.trim();
  if (text === (values.savedRecipeUrl ?? "")) return values.savedRecipeUrl;
  const parsed = parseRecipeUrlInput(text);
  return parsed.ok ? parsed.value : text;
}

/** Whether saving `values` would change anything compared with `initial`. */
export function isDirty(
  values: DishFormValues,
  initial: DishFormValues,
): boolean {
  const comparable = (form: DishFormValues) => {
    const input = toDishInput(form);
    return JSON.stringify({
      ...input,
      categoryIds: [...input.categoryIds].sort(),
    });
  };
  return comparable(values) !== comparable(initial);
}

export interface DishFormErrors {
  name?: string;
  recipeUrl?: string;
  /** The local database refused the dish: nothing was written. */
  save?: string;
}

const RECIPE_URL_ERRORS = {
  scheme: "Seules les adresses web en http:// ou https:// sont acceptées.",
  invalid:
    "Cette adresse n’est pas valide : collez l’adresse de la page de la recette.",
  tooLong: `Cette adresse est trop longue (${RECIPE_URL_MAX_LENGTH.toLocaleString("fr")} caractères au plus).`,
} as const;

/** Why a name is refused, as the form says it; nothing for a valid one. */
export function nameError(name: string): string | undefined {
  if (name.trim() === "") return "Donnez un nom au plat.";
  if (!labelSchema.safeParse(name).success) {
    return `Le nom ne peut pas dépasser ${LABEL_MAX_LENGTH} caractères.`;
  }
  return undefined;
}

/**
 * The link typed for a dish, as stored (null: none), or why it is refused,
 * as the form says it.
 */
export function readRecipeUrl(
  text: string,
): { ok: true; value: string | null } | { ok: false; error: string } {
  const parsed = parseRecipeUrlInput(text);
  return parsed.ok
    ? parsed
    : { ok: false, error: RECIPE_URL_ERRORS[parsed.error] };
}

/** What the form refuses, field by field: nothing is saved while any is. */
export function validateDishForm(values: DishFormValues): DishFormErrors {
  const errors: DishFormErrors = {};
  const name = nameError(values.name);
  if (name) errors.name = name;
  const text = values.recipeUrl.trim();
  if (text !== (values.savedRecipeUrl ?? "")) {
    const parsed = parseRecipeUrlInput(text);
    if (!parsed.ok) errors.recipeUrl = RECIPE_URL_ERRORS[parsed.error];
  }
  return errors;
}
