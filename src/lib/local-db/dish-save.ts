/**
 * What saving the form of a dish writes. Creating a dish writes everything;
 * changing one writes only what differs from what the form showed (ticket
 * #190): the rest may have changed on the other device while it was open.
 */
import { DEFAULT_COURSE } from "@/lib/model/courses";
import { dishCategoryId, newId } from "@/lib/model/ids";
import { assignPositions } from "@/lib/model/positions";
import type { DishCategory, DishIngredient } from "@/lib/model/schema";

import type { DishView } from "./queries";
import type { DishInput } from "./store";
import { RowNotFoundError, type WriteContext } from "./write";

const isLive = (row: { deletedAt: string | null }) => row.deletedAt === null;
const isEmpty = (changes: object) => Object.keys(changes).length === 0;

/**
 * Puts a category on a dish: one link per category, with a deterministic
 * identifier. A link removed earlier is restored, not created again.
 * Returns whether anything was written.
 */
export async function linkCategory(
  tx: WriteContext,
  links: DishCategory[],
  dishId: string,
  categoryId: string,
): Promise<boolean> {
  const linkId = dishCategoryId(dishId, categoryId);
  const link = links.find((row) => row.id === linkId);
  if (link === undefined) {
    await tx.create("dishCategories", linkId, { dishId, categoryId });
    return true;
  }
  if (!isLive(link)) {
    return tx.update("dishCategories", linkId, { deletedAt: null });
  }
  return false;
}

export async function createDish(
  tx: WriteContext,
  input: DishInput,
): Promise<string> {
  const id = newId();
  await tx.create("dishes", id, {
    name: input.name,
    recipeUrl: input.recipeUrl ?? null,
    course: input.course ?? DEFAULT_COURSE,
    defaultStoreId: input.defaultStoreId ?? null,
    mergedInto: null,
  });
  for (const categoryId of new Set(input.categoryIds)) {
    await linkCategory(tx, [], id, categoryId);
  }
  for (const [index, line] of input.ingredients.entries()) {
    await tx.create("dishIngredients", newId(), {
      dishId: id,
      label: line.label,
      defaultStoreId: line.defaultStoreId,
      position: index + 1,
    });
  }
  return id;
}

/** What the form showed of a dish, in the terms of what it writes. */
interface Shown {
  name?: string;
  recipeUrl?: string | null;
  course?: string;
  categoryIds: Set<string>;
  /** In display order. */
  lines: {
    id: string;
    label: string;
    /** A deleted store shows as none. */
    storeId: string | null;
    position: number;
  }[];
}

function shownBy(opened: DishView): Shown {
  return {
    name: opened.name,
    recipeUrl: opened.recipeUrl,
    course: opened.course,
    categoryIds: new Set(opened.categories.map((category) => category.id)),
    lines: opened.ingredients.map((line) => ({
      id: line.id,
      label: line.label,
      storeId: line.defaultStore?.id ?? null,
      position: line.position,
    })),
  };
}

/** Without a form: the rows as they are now. */
function shownByRows(links: DishCategory[], lines: DishIngredient[]): Shown {
  return {
    categoryIds: new Set(links.filter(isLive).map((link) => link.categoryId)),
    lines: lines
      .filter(isLive)
      .map((line) => ({ ...line, storeId: line.defaultStoreId })),
  };
}

/**
 * The lines the household moved: those that would take another position,
 * among the lines the form showed.
 */
function movedLines(shown: Shown, keptIds: string[]): Set<string> {
  const kept = new Set(keptIds);
  const before = shown.lines.filter((line) => kept.has(line.id));
  if (before.every((line, index) => line.id === keptIds[index])) {
    return new Set();
  }
  const position = new Map(before.map((line) => [line.id, line.position]));
  const after = assignPositions(
    keptIds.map((id) => ({ id, position: position.get(id)! })),
  );
  return new Set(keptIds.filter((id) => after.get(id) !== position.get(id)));
}

export async function changeDish(
  tx: WriteContext,
  id: string,
  input: DishInput,
  opened?: DishView,
): Promise<string> {
  const links = await tx.where("dishCategories", "dishId", id);
  const rows = (await tx.where("dishIngredients", "dishId", id)).sort(
    (a, b) => a.position - b.position,
  );
  const shown = opened ? shownBy(opened) : shownByRows(links, rows);

  const changes = {
    ...(input.name === shown.name ? {} : { name: input.name }),
    ...(input.recipeUrl === undefined || input.recipeUrl === shown.recipeUrl
      ? {}
      : { recipeUrl: input.recipeUrl }),
    ...(input.course === undefined || input.course === shown.course
      ? {}
      : { course: input.course }),
    ...(input.defaultStoreId === undefined
      ? {}
      : { defaultStoreId: input.defaultStoreId }),
  };
  // What was changed or added here is kept, in a dish deleted meanwhile too:
  // it comes back. Taking something out of it is no reason to.
  let revives = !isEmpty(changes);

  const wanted = new Set(input.categoryIds);
  for (const categoryId of wanted) {
    if (!shown.categoryIds.has(categoryId)) {
      await linkCategory(tx, links, id, categoryId);
      revives = true;
    }
  }
  for (const { id: linkId, categoryId } of links) {
    if (shown.categoryIds.has(categoryId) && !wanted.has(categoryId)) {
      await tx.remove("dishCategories", linkId);
    }
  }

  const shownById = new Map(shown.lines.map((line) => [line.id, line]));
  const lines = input.ingredients.map((line) => {
    const before = line.id === undefined ? undefined : shownById.get(line.id);
    // A line of another dish, or one the form did not show, is not ours to
    // change.
    if (line.id !== undefined && before === undefined) {
      throw new RowNotFoundError("dishIngredients", line.id);
    }
    return {
      id: line.id ?? newId(),
      isNew: before === undefined,
      changes: {
        ...(line.label === before?.label ? {} : { label: line.label }),
        ...(line.defaultStoreId === before?.storeId
          ? {}
          : { defaultStoreId: line.defaultStoreId }),
      },
      input: line,
    };
  });
  const keptIds = new Set(lines.map((line) => line.id));
  for (const line of shown.lines) {
    if (!keptIds.has(line.id)) await tx.remove("dishIngredients", line.id);
  }

  // The order wanted, among the lines there will be: one deleted meanwhile
  // comes back if it was changed here, not for its place alone.
  const rowsById = new Map(rows.map((row) => [row.id, row]));
  const staying = lines.filter((line) => {
    const row = rowsById.get(line.id);
    return (
      line.isNew || (row !== undefined && isLive(row)) || !isEmpty(line.changes)
    );
  });
  const order = staying.map((line) => line.id);
  // A line added meanwhile stays after the one it follows.
  const present = rows.filter(isLive);
  for (const [index, { id: lineId }] of present.entries()) {
    if (shownById.has(lineId)) continue;
    const previous = present
      .slice(0, index)
      .findLast((row) => order.includes(row.id));
    order.splice(
      previous === undefined ? 0 : order.indexOf(previous.id) + 1,
      0,
      lineId,
    );
  }
  const moved = movedLines(
    shown,
    lines.filter((line) => !line.isNew).map((line) => line.id),
  );
  const positions = assignPositions(
    order.map((lineId) => ({
      id: lineId,
      position: moved.has(lineId)
        ? null
        : (rowsById.get(lineId)?.position ?? null),
    })),
  );
  for (const line of staying) {
    if (line.isNew) {
      await tx.create("dishIngredients", line.id, {
        dishId: id,
        label: line.input.label,
        defaultStoreId: line.input.defaultStoreId,
        position: positions.get(line.id)!,
      });
      revives = true;
    } else if (
      await tx.update("dishIngredients", line.id, {
        ...line.changes,
        ...(moved.has(line.id) ? { position: positions.get(line.id)! } : {}),
        ...(isEmpty(line.changes) ? {} : { deletedAt: null }),
      })
    ) {
      revives = true;
    }
  }
  await tx.update("dishes", id, {
    ...changes,
    ...(revives ? { deletedAt: null } : {}),
  });
  return id;
}
