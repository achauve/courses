import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mealDishId, plannedShoppingItemId } from "@/lib/model/ids";
import { newRowDefaults } from "@/lib/model/schema";
import type { MealItem } from "./queries";

import type { LocalDb } from "./db";
import { DeviceLockedError, markSignedOut } from "./meta";
import { listPendingMutations } from "./mutations";
import { readSnapshot, selectMeals, selectShoppingList } from "./queries";
import { createLocalStore, type LocalStore, type MealRef } from "./store";
import { createTestDb, readDataset, replayMutations } from "./testing";

const START = "2026-12-21";
const THURSDAY: MealRef = { date: "2026-12-24", slot: "dinner" };
const FRIDAY: MealRef = { date: "2026-12-25", slot: "dinner" };
const SATURDAY: MealRef = { date: "2026-12-26", slot: "lunch" };
const at = (time: string) => `2026-12-20T${time}:00.000Z`;

let db: LocalDb;
let store: LocalStore;
let clock: string;

beforeEach(() => {
  db = createTestDb();
  clock = at("08:00");
  store = createLocalStore(db, { now: () => new Date(clock) });
});

afterEach(async () => {
  await db.delete();
});

const newDish = (name: string, ...labels: string[]) =>
  store.dishes.save({
    name,
    categoryIds: [],
    ingredients: labels.map((label) => ({ label, defaultStoreId: null })),
  });

const nameOf = (item: MealItem) =>
  item.kind === "dish" ? item.dish.name : item.note.label;

/** What a meal shows, in order. */
async function shown({ date, slot }: MealRef): Promise<string[]> {
  const [day] = selectMeals(await readSnapshot(db), date, 1);
  return day.items[slot].map(nameOf);
}

const list = async () =>
  selectShoppingList(await readSnapshot(db), START).lines;

const lineOf = async (label: string) =>
  (await list()).find((line) => line.label === label);

/** What the list shows, without the meals the articles are for. */
const listed = async () =>
  (await list()).map(({ label, storeId, checked, notUrgent }) => ({
    label,
    storeId,
    checked,
    notUrgent,
  }));

const byLabel = (lines: Awaited<ReturnType<typeof listed>>) =>
  [...lines].sort((a, b) => a.label.localeCompare(b.label));

/** The meals an article of the list is for. */
const mealsOf = async (label: string) =>
  (await lineOf(label))!.sources.map((source) =>
    source.kind === "manual" ? null : { date: source.date, slot: source.slot },
  );

const count = async () => (await listPendingMutations(db)).length;
const since = async (queued: number) =>
  (await listPendingMutations(db)).slice(queued);

/**
 * Thursday: a gratin whose cream is taken, cheese « pas urgent » in another
 * store, nutmeg taken out of the list, and a salad without ingredient, taken;
 * then a free text.
 */
async function thursday() {
  const market = await store.stores.create({ label: "Marché" });
  const gratin = await newDish("Gratin", "Crème", "Fromage", "Muscade", "Sel");
  const salad = await newDish("Salade");
  await store.meals.addDishes(THURSDAY, [gratin, salad]);
  const text = await store.meals.addNote(THURSDAY, "Pain");
  clock = at("09:00");
  await store.shopping.setChecked((await lineOf("Crème"))!, true);
  await store.shopping.setChecked((await lineOf("Salade"))!, true);
  await store.shopping.moveToStore((await lineOf("Fromage"))!, market);
  await store.shopping.setNotUrgent((await lineOf("Fromage"))!, true);
  await store.shopping.removeLine((await lineOf("Muscade"))!);
  clock = at("10:00");
  return { market, gratin, salad, text };
}

describe("moving a meal to an empty slot", () => {
  it("moves its dishes and its texts, and keeps what was done in the list", async () => {
    const { market } = await thursday();
    const before = byLabel(await listed());
    expect(before).toEqual([
      { label: "Crème", storeId: null, checked: true, notUrgent: false },
      { label: "Fromage", storeId: market, checked: false, notUrgent: true },
      { label: "Salade", storeId: null, checked: true, notUrgent: false },
      { label: "Sel", storeId: null, checked: false, notUrgent: false },
    ]);

    const move = await store.meals.move(THURSDAY, FRIDAY);

    expect(move).toMatchObject({ from: THURSDAY, to: FRIDAY, swapped: false });
    expect(await shown(THURSDAY)).toEqual([]);
    // A text keeps its row, older than the new ones of the dishes.
    expect(await shown(FRIDAY)).toEqual(["Pain", "Gratin", "Salade"]);
    expect(byLabel(await listed())).toEqual(before);
    expect(await mealsOf("Crème")).toEqual([FRIDAY]);
  });

  it("keeps the times of the gestures, and writes nothing for an article never touched", async () => {
    const { gratin } = await thursday();
    const queued = await count();
    await store.meals.move(THURSDAY, FRIDAY);

    const created = (await since(queued)).filter(
      (mutation) => mutation.table === "shoppingItems",
    );
    expect(created.map((mutation) => mutation.type)).toEqual([
      "create",
      "create",
      "create",
    ]);
    const to = mealDishId(FRIDAY.date, FRIDAY.slot, gratin);
    for (const { fields } of created) {
      expect(fields).toMatchObject({ mealDishId: to });
      const times = [fields.checkedAt, fields.notUrgentAt, fields.removedAt];
      expect(times.filter((time) => time !== null)).toEqual([at("09:00")]);
    }
  });

  it("is one gesture: each dish arrives before it leaves, and says where it went", async () => {
    const { gratin, salad, text } = await thursday();
    const queued = await count();
    await store.meals.move(THURSDAY, FRIDAY);

    const written = await since(queued);
    expect(new Set(written.map((mutation) => mutation.batchId)).size).toBe(1);
    const id = (meal: MealRef, dish: string) =>
      mealDishId(meal.date, meal.slot, dish);
    expect(
      written
        .filter((mutation) => mutation.table === "mealDishes")
        .map(({ type, rowId, movedTo }) => [type, rowId, movedTo]),
    ).toEqual([
      ["create", id(FRIDAY, gratin), undefined],
      ["delete", id(THURSDAY, gratin), id(FRIDAY, gratin)],
      ["create", id(FRIDAY, salad), undefined],
      ["delete", id(THURSDAY, salad), id(FRIDAY, salad)],
    ]);
    // The day and the slot go together, even when only one changes.
    expect(written.at(-1)).toMatchObject({
      table: "mealNotes",
      type: "update",
      rowId: text,
      fields: FRIDAY,
    });
    // The queue alone gives the server the same rows.
    const server = replayMutations(
      await readDataset(createTestDb()),
      await listPendingMutations(db),
    );
    const local = await readDataset(db);
    for (const row of [...local.mealDishes, ...local.shoppingItems]) {
      const { createdAt, updatedAt, serverVersion, createdVersion, ...sent } =
        row;
      expect([createdAt, updatedAt, serverVersion]).toEqual([null, null, null]);
      expect(createdVersion ?? null).toBeNull();
      expect(server.get(row.id)).toEqual(sent);
    }
  });

  it("moves a meal that has only free texts", async () => {
    await store.meals.addNote(THURSDAY, "Restaurant");
    await store.meals.move(THURSDAY, SATURDAY);
    expect(await shown(THURSDAY)).toEqual([]);
    expect(await shown(SATURDAY)).toEqual(["Restaurant"]);
  });

  it("does nothing for an empty meal, or towards the same slot", async () => {
    await thursday();
    const queued = await count();
    expect(await store.meals.move(FRIDAY, THURSDAY)).toBeNull();
    expect(await store.meals.move(THURSDAY, THURSDAY)).toBeNull();
    expect(await count()).toBe(queued);
  });

  it("writes nothing at all when it fails on the way", async () => {
    await thursday();
    const before = await readDataset(db);
    const queued = await count();
    // The text comes last: its row can no longer be validated.
    const [note] = await db.mealNotes.toArray();
    await db.mealNotes.put({ ...note, label: "" });

    await expect(store.meals.move(THURSDAY, FRIDAY)).rejects.toThrow();

    await db.mealNotes.put(note);
    expect(await readDataset(db)).toEqual(before);
    expect(await count()).toBe(queued);
  });

  it("writes nothing on a locked device", async () => {
    await thursday();
    const queued = await count();
    await markSignedOut(db, { revocationPending: false });
    await expect(store.meals.move(THURSDAY, FRIDAY)).rejects.toThrow(
      DeviceLockedError,
    );
    expect(await count()).toBe(queued);
  });
});

describe("swapping two meals", () => {
  it("crosses the dishes, the texts and the state of their articles", async () => {
    await thursday();
    const omelette = await newDish("Omelette", "Œufs", "Ciboulette");
    await store.meals.addDishes(FRIDAY, [omelette]);
    await store.meals.addNote(FRIDAY, "Fruits");
    await store.shopping.setChecked((await lineOf("Œufs"))!, true);
    const before = byLabel(await listed());

    const move = await store.meals.move(THURSDAY, FRIDAY);

    expect(move).toMatchObject({ swapped: true });
    expect(await shown(THURSDAY)).toEqual(["Fruits", "Omelette"]);
    expect(await shown(FRIDAY)).toEqual(["Pain", "Gratin", "Salade"]);
    expect(byLabel(await listed())).toEqual(before);
    expect(await mealsOf("Œufs")).toEqual([THURSDAY]);
  });

  it("writes nothing for a dish that is in both meals", async () => {
    const { gratin } = await thursday();
    const tart = await newDish("Tarte", "Pommes");
    await store.meals.addDishes(FRIDAY, [gratin, tart]);
    const before = byLabel(await listed());
    const queued = await count();

    await store.meals.move(THURSDAY, FRIDAY);

    expect(await shown(THURSDAY)).toEqual(["Gratin", "Tarte"]);
    expect(await shown(FRIDAY)).toEqual(["Pain", "Gratin", "Salade"]);
    expect(byLabel(await listed())).toEqual(before);
    const ids = [THURSDAY, FRIDAY].map((meal) =>
      mealDishId(meal.date, meal.slot, gratin),
    );
    for (const { rowId, fields } of await since(queued)) {
      expect(ids).not.toContain(rowId);
      expect(ids).not.toContain(fields.mealDishId);
    }
  });

  it("swapped twice, both meals are back as they were", async () => {
    await thursday();
    const omelette = await newDish("Omelette", "Œufs");
    await store.meals.addDishes(FRIDAY, [omelette]);
    const before = byLabel(await listed());
    await store.meals.move(THURSDAY, FRIDAY);
    clock = at("10:01");
    await store.meals.move(THURSDAY, FRIDAY);
    expect(await shown(THURSDAY)).toEqual(["Gratin", "Salade", "Pain"]);
    expect(await shown(FRIDAY)).toEqual(["Omelette"]);
    expect(byLabel(await listed())).toEqual(before);
  });

  it("leaves a dish deleted from the list of dishes where it is", async () => {
    const { gratin } = await thursday();
    const row = (await db.dishes.get(gratin))!;
    await db.dishes.put({ ...row, deletedAt: at("09:30") });
    const move = await store.meals.move(THURSDAY, FRIDAY);
    expect(move!.dishes).toHaveLength(1);
    expect(
      await db.mealDishes.get(mealDishId(FRIDAY.date, FRIDAY.slot, gratin)),
    ).toBeUndefined();
  });
});

describe("the note of a meal (ticket #179)", () => {
  const notes = async ({ date, slot }: MealRef) => {
    const [day] = selectMeals(await readSnapshot(db), date, 1);
    return day.remarks[slot].map(({ remark }) => remark.label);
  };

  it("goes with its meal, keeps its row, and comes back with « Annuler »", async () => {
    await thursday();
    const id = await store.meals.addRemark(THURSDAY, "6 personnes");
    const queued = await count();

    const move = await store.meals.move(THURSDAY, FRIDAY);

    expect(await notes(THURSDAY)).toEqual([]);
    expect(await notes(FRIDAY)).toEqual(["6 personnes"]);
    expect(
      (await since(queued)).filter(({ table }) => table === "mealRemarks"),
    ).toMatchObject([{ type: "update", rowId: id, fields: FRIDAY }]);

    await store.meals.undoMove(move!);
    expect(await notes(THURSDAY)).toEqual(["6 personnes"]);
    expect(await notes(FRIDAY)).toEqual([]);
  });

  it("is swapped with that of the other meal", async () => {
    await thursday();
    await store.meals.addRemark(THURSDAY, "6 personnes");
    await store.meals.addRemark(FRIDAY, "Sans gluten");
    const move = await store.meals.move(THURSDAY, FRIDAY);
    expect(move).toMatchObject({ swapped: true });
    expect(await notes(THURSDAY)).toEqual(["Sans gluten"]);
    expect(await notes(FRIDAY)).toEqual(["6 personnes"]);
  });

  it("moves alone, and a slot that has only a note counts as taken", async () => {
    await store.meals.addRemark(THURSDAY, "6 personnes");
    expect(await store.meals.move(THURSDAY, FRIDAY)).toMatchObject({
      swapped: false,
      dishes: [],
      notes: [],
    });
    expect(await notes(FRIDAY)).toEqual(["6 personnes"]);

    await store.meals.addNote(SATURDAY, "Restaurant");
    const move = await store.meals.move(SATURDAY, FRIDAY);
    expect(move).toMatchObject({ swapped: true });
    expect(await notes(SATURDAY)).toEqual(["6 personnes"]);
    expect(await shown(FRIDAY)).toEqual(["Restaurant"]);
  });

  it("a version set aside, which Menus does not show, makes no slot taken", async () => {
    await thursday();
    const id = await store.meals.addRemark(THURSDAY, "6 personnes");
    const note = (await db.mealRemarks.get(id))!;
    const copy = {
      ...note,
      ...FRIDAY,
      id: "6f9c1a2e-0000-4000-8000-000000000001",
      conflictOf: id,
      conflictKind: "edit" as const,
    };
    await db.mealRemarks.add(copy);

    expect(await store.meals.move(FRIDAY, SATURDAY)).toBeNull();
    const move = await store.meals.move(THURSDAY, FRIDAY);
    expect(move).toMatchObject({ swapped: false, remarks: [{ id }] });
    expect(await db.mealRemarks.get(copy.id)).toMatchObject(FRIDAY);
  });

  it("leaves its first meal free for another note, which « Annuler » does not take", async () => {
    await store.meals.addRemark(THURSDAY, "6 personnes");
    const move = await store.meals.move(THURSDAY, FRIDAY);
    await store.meals.addRemark(THURSDAY, "Apéritif");
    expect(await notes(THURSDAY)).toEqual(["Apéritif"]);
    expect(await notes(FRIDAY)).toEqual(["6 personnes"]);
    await store.meals.undoMove(move!);
    expect((await notes(THURSDAY)).sort()).toEqual(["6 personnes", "Apéritif"]);
  });
});

describe("« Annuler » of a move", () => {
  it("brings back every row of both meals exactly, the state of the articles included", async () => {
    await thursday();
    const omelette = await newDish("Omelette", "Œufs");
    await store.meals.addDishes(FRIDAY, [omelette]);
    await store.shopping.setChecked((await lineOf("Œufs"))!, true);
    const before = await readDataset(db);
    const list = await listed();

    const move = await store.meals.move(THURSDAY, FRIDAY);
    clock = at("10:01");
    await store.meals.undoMove(move!);

    const after = await readDataset(db);
    // Beside the rows the move created, all of them now on dishes deleted.
    const kept = <Row extends { id: string }>(rows: Row[], old: Row[]) =>
      rows.filter((row) => old.some(({ id }) => id === row.id));
    expect(kept(after.mealDishes, before.mealDishes)).toEqual(
      before.mealDishes,
    );
    expect(kept(after.shoppingItems, before.shoppingItems)).toEqual(
      before.shoppingItems,
    );
    expect(kept(after.shoppingDishes, before.shoppingDishes)).toEqual(
      before.shoppingDishes,
    );
    expect(after.mealNotes).toEqual(before.mealNotes);
    // The same list, in the same order.
    expect(await listed()).toEqual(list);
    expect(await shown(THURSDAY)).toEqual(["Gratin", "Salade", "Pain"]);
    expect(await shown(FRIDAY)).toEqual(["Omelette"]);
  });

  it("keeps what was done on the articles since, and a dish added since", async () => {
    await thursday();
    const move = await store.meals.move(THURSDAY, FRIDAY);
    clock = at("10:01");
    await store.shopping.setChecked((await lineOf("Sel"))!, true);
    await store.shopping.setChecked((await lineOf("Crème"))!, false);
    await store.meals.addDishes(FRIDAY, [await newDish("Tarte")]);

    await store.meals.undoMove(move!);

    expect(await shown(THURSDAY)).toEqual(["Gratin", "Salade", "Pain"]);
    expect(await shown(FRIDAY)).toEqual(["Tarte"]);
    expect(await lineOf("Sel")).toMatchObject({ checked: true });
    expect(await lineOf("Crème")).toMatchObject({ checked: false });
  });

  it("leaves alone a text taken out or moved again since", async () => {
    const gone = await store.meals.addNote(THURSDAY, "Pain");
    const elsewhere = await store.meals.addNote(THURSDAY, "Vin");
    const move = await store.meals.move(THURSDAY, FRIDAY);
    await store.meals.removeNote(gone);
    await store.meals.move(FRIDAY, SATURDAY);

    await store.meals.undoMove(move!);

    expect(await shown(THURSDAY)).toEqual([]);
    expect(await shown(SATURDAY)).toEqual(["Vin"]);
    expect(await db.mealNotes.get(elsewhere)).toMatchObject(SATURDAY);
  });

  it("does not touch a dish planned again in its first meal since", async () => {
    const { gratin } = await thursday();
    const move = await store.meals.move(THURSDAY, FRIDAY);
    clock = at("10:01");
    await store.meals.addDishes(THURSDAY, [gratin]);
    await store.meals.undoMove(move!);
    expect(await shown(FRIDAY)).toEqual([]);
    // « à acheter » as when it was planned again.
    expect(await lineOf("Crème")).toMatchObject({ checked: false });
  });
});

describe("a slot where the dish was before", () => {
  /** A dish of Friday, its article taken at `time`, then taken out. */
  async function leftover(time: string) {
    const dish = await newDish("Soupe", "Poireaux");
    await store.meals.addDishes(FRIDAY, [dish]);
    clock = at(time);
    await store.shopping.setChecked((await lineOf("Poireaux"))!, true);
    await store.meals.removeDish(FRIDAY, dish);
    await store.meals.addDishes(THURSDAY, [dish]);
    return dish;
  }

  it("takes the state of the meal that arrives, not what was left there", async () => {
    await leftover("09:00");
    clock = at("10:00");
    expect(await lineOf("Poireaux")).toMatchObject({ checked: false });
    await store.meals.move(THURSDAY, FRIDAY);
    expect(await lineOf("Poireaux")).toMatchObject({ checked: false });
  });

  it.each([
    ["« pas urgent » after a check", "setNotUrgent"],
    ["taken out of the list after a check", "removeLine"],
  ] as const)(
    "gives new times to older gestures, in the same order: %s",
    async (_, gesture) => {
      const dish = await newDish("Soupe", "Poireaux", "Oignons");
      await store.meals.addDishes(THURSDAY, [dish]);
      clock = at("08:30");
      await store.shopping.setChecked((await lineOf("Poireaux"))!, true);
      clock = at("08:31");
      await store.shopping.setChecked((await lineOf("Poireaux"))!, false);
      clock = at("08:32");
      const line = (await lineOf("Poireaux"))!;
      if (gesture === "removeLine") await store.shopping.removeLine(line);
      else await store.shopping.setNotUrgent(line, true);
      const before = byLabel(await listed());

      // Friday holds a later check of the same dish.
      const id = mealDishId(FRIDAY.date, FRIDAY.slot, dish);
      await store.meals.addDishes(FRIDAY, [dish]);
      clock = at("09:30");
      const [state] = (await db.shoppingItems.toArray()).filter(
        (row) => row.mealDishId !== id,
      );
      await store.shopping.setChecked(
        {
          ...line,
          sources: line.sources.map((source) => ({
            ...source,
            mealDishId: id,
          })),
        } as typeof line,
        true,
      );
      await store.meals.removeDish(FRIDAY, dish);

      // Even with a clock behind the time of that check.
      clock = at("09:00");
      const queued = await count();
      await store.meals.move(THURSDAY, FRIDAY);

      expect(byLabel(await listed())).toEqual(before);
      const [written] = (await since(queued)).filter(
        (mutation) => mutation.table === "shoppingItems",
      );
      const { checkedAt, notUrgentAt, removedAt } = written.fields as Record<
        string,
        string
      >;
      for (const time of [checkedAt, notUrgentAt, removedAt]) {
        expect(time > at("09:30")).toBe(true);
      }
      expect(state).toMatchObject({ checkedAt: at("08:31") });
    },
  );

  it("planned again, every article is to buy, whatever its marks and the order of their times", async () => {
    // Later than the clock too: a phone behind the time of the other.
    const times = ["09:00", "09:01", "11:00"].map(at);
    const marks = [
      null,
      ...times.flatMap((time) => [
        [true, time] as const,
        [false, time] as const,
      ]),
    ];
    const states = marks.flatMap((checked) =>
      marks.flatMap((notUrgent) =>
        marks.map((removed) => ({
          checked: checked?.[0] ?? false,
          checkedAt: checked?.[1] ?? null,
          notUrgent: notUrgent?.[0] ?? null,
          notUrgentAt: notUrgent?.[1] ?? null,
          removed: removed?.[0] ?? null,
          removedAt: removed?.[1] ?? null,
        })),
      ),
    );
    const labels = states.map((_, index) => `Article ${index}`);
    const dish = await newDish("Banquet", ...labels);
    await store.meals.addDishes(THURSDAY, [dish]);
    // As the server would give them.
    const planned = mealDishId(THURSDAY.date, THURSDAY.slot, dish);
    const ingredients = await db.dishIngredients.toArray();
    await db.shoppingItems.bulkPut(
      states.map((state, index) => ({
        ...newRowDefaults(),
        ...state,
        id: plannedShoppingItemId(planned, ingredients[index].id),
        kind: "planned",
        label: null,
        mealDishId: planned,
        dishIngredientId: ingredients[index].id,
        storeId: null,
        storeOverridden: false,
      })),
    );

    clock = at("10:00");
    await store.meals.removeDish(THURSDAY, dish);
    await store.meals.addDishes(THURSDAY, [dish]);
    const lines = await list();
    expect(lines).toHaveLength(states.length);
    expect(lines.filter((line) => line.checked || line.notUrgent)).toEqual([]);
  });

  it("planned again with the picker, a dish that left comes back to buy; the store stays", async () => {
    const { gratin, salad, market } = await thursday();
    await store.meals.move(THURSDAY, FRIDAY);
    clock = at("10:01");
    await store.meals.addDishes(THURSDAY, [gratin, salad]);

    const states = Object.fromEntries(
      (await list()).map((line) => [
        line.label,
        line.sources.map((source) =>
          source.kind === "manual"
            ? null
            : [source.date, source.checked, source.notUrgent],
        ),
      ]),
    );
    const [first, second] = [THURSDAY.date, FRIDAY.date];
    expect(states).toEqual({
      Crème: [
        [first, false, false],
        [second, true, false],
      ],
      Fromage: [
        [first, false, false],
        [second, false, true],
      ],
      Muscade: [[first, false, false]],
      Salade: [
        [first, false, false],
        [second, true, false],
      ],
      Sel: [
        [first, false, false],
        [second, false, false],
      ],
    });
    expect((await lineOf("Fromage"))!.storeId).toBe(market);
  });

  it("taken out then back by « Annuler », its articles are as they were", async () => {
    const { gratin } = await thursday();
    const before = await listed();
    await store.meals.removeDish(THURSDAY, gratin);
    await store.meals.restoreDish(THURSDAY, gratin);
    expect(await listed()).toEqual(before);
  });
});

describe("the order of a meal moved", () => {
  it("keeps the order of addition once the server gave one time to the whole push", async () => {
    const zest = await newDish("Zeste");
    const apricot = await newDish("Abricot");
    await store.meals.addDishes(THURSDAY, [zest, apricot]);
    await store.meals.move(THURSDAY, FRIDAY);
    // As the server answers: one `createdAt`, a version for each.
    let version = 0;
    for (const dish of [zest, apricot]) {
      const id = mealDishId(FRIDAY.date, FRIDAY.slot, dish);
      const row = (await db.mealDishes.get(id))!;
      version += 1;
      await db.mealDishes.put({
        ...row,
        createdAt: at("11:00"),
        createdVersion: version,
      });
    }
    await db.mutations.clear();
    expect(await shown(FRIDAY)).toEqual(["Zeste", "Abricot"]);
  });
});
