import { describe, expect, it } from "vitest";

import { windowDates } from "./dates";
import { buildDemoData } from "./demo-data";
import { ROW_SCHEMAS } from "./schema";
import { TABLES, TABLE_NAMES, type ColumnDef, type TableName } from "./tables";

const START = "2026-12-21";
const data = buildDemoData(START);

/**
 * Every demo dish has ingredients: no dish of its own in the list. No default
 * store either: the household chooses it.
 */
const EMPTY_TABLES: TableName[] = [
  "shoppingDishes",
  "shoppingPlaces",
  "shoppingOrders",
  "householdSettings",
];

describe("demo data", () => {
  it.each(TABLE_NAMES)(
    "%s: every row is valid and unchanged by validation",
    (table) => {
      if (!EMPTY_TABLES.includes(table)) {
        expect(data[table].length).toBeGreaterThan(0);
      }
      for (const row of data[table]) {
        expect(ROW_SCHEMAS[table].parse(row)).toEqual(row);
      }
    },
  );

  it("has unique identifiers in every table", () => {
    for (const table of TABLE_NAMES) {
      const ids = data[table].map((row) => row.id);
      expect(new Set(ids).size, table).toBe(ids.length);
    }
  });

  it("only references rows that exist", () => {
    const ids = Object.fromEntries(
      TABLE_NAMES.map((table) => [
        table,
        new Set(data[table].map((row) => row.id)),
      ]),
    ) as Record<TableName, Set<string>>;
    for (const table of TABLE_NAMES) {
      const columns: Record<string, ColumnDef> = TABLES[table].columns;
      for (const row of data[table] as Record<string, unknown>[]) {
        for (const [name, column] of Object.entries(columns)) {
          const value = row[name];
          if (column.references && value !== null) {
            expect(
              ids[column.references as TableName],
              `${table}.${name}`,
            ).toContain(value);
          }
        }
      }
    }
  });

  it("covers what the ticket asks for", () => {
    expect(data.stores.map((store) => store.label)).toEqual([
      "Supermarché",
      "Marché",
      "Boulangerie",
    ]);
    expect(data.dishes).toHaveLength(11);
    // Two starters and a dessert, among mains.
    const ofCourse = (course: string) =>
      data.dishes
        .filter((dish) => dish.course === course)
        .map((dish) => dish.name);
    expect(ofCourse("starter")).toEqual(["Soupe de potiron", "Taboulé"]);
    expect(ofCourse("dessert")).toEqual(["Mousse au chocolat"]);
    expect(data.categories.map((category) => category.label)).toEqual([
      "Rapide",
      "Froid",
      "Au four",
      "Mijoté",
    ]);
    // Every dish has at least one category and one ingredient.
    for (const dish of data.dishes) {
      expect(
        data.dishCategories.some((link) => link.dishId === dish.id),
        dish.name,
      ).toBe(true);
      expect(
        data.dishIngredients.some((item) => item.dishId === dish.id),
        dish.name,
      ).toBe(true);
    }
  });

  it("plans one week of meals from the start date, with history before it", () => {
    const week = windowDates(START);
    const planned = data.mealDishes.filter((mealDish) =>
      week.includes(mealDish.date),
    );
    const plannedDays = new Set(planned.map((mealDish) => mealDish.date));
    // Six days out of seven: one day has no meal, slots are optional.
    expect(plannedDays.size).toBe(6);
    expect(new Set(planned.map((mealDish) => mealDish.slot))).toEqual(
      new Set(["lunch", "dinner"]),
    );
    // One meal has two dishes.
    const dinner = planned.filter(
      (mealDish) => mealDish.date === week[2] && mealDish.slot === "dinner",
    );
    expect(dinner).toHaveLength(2);
    expect(data.mealDishes.some((mealDish) => mealDish.date < START)).toBe(
      true,
    );
  });

  it("is deterministic and follows the start date", () => {
    expect(buildDemoData(START)).toEqual(data);
    const later = buildDemoData("2027-01-04");
    expect(later.dishes).toEqual(data.dishes);
    expect(later.mealDishes.map((mealDish) => mealDish.id)).not.toEqual(
      data.mealDishes.map((mealDish) => mealDish.id),
    );
  });
});
