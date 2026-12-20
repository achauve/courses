/**
 * State of the dish form, as pure functions: nothing is written to the local
 * database until the form is saved.
 */
import type { DishView } from "@/lib/local-db/queries";
import type { DishInput } from "@/lib/local-db/store";
import { dishFieldsSchema, LABEL_MAX_LENGTH } from "@/lib/model/schema";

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
  /** The local database refused the dish: nothing was written. */
  save?: string;
}

export function validateDishForm(values: DishFormValues): DishFormErrors {
  if (values.name.trim() === "") {
    return { name: "Donnez un nom au plat." };
  }
  if (!dishFieldsSchema.safeParse({ name: values.name }).success) {
    return {
      name: `Le nom ne peut pas dépasser ${LABEL_MAX_LENGTH} caractères.`,
    };
  }
  return {};
}
