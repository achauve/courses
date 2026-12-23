import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addDays } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";

import type { LocalDb } from "./db";
import { mondayOf, selectHistory } from "./history";
import { readSnapshot, type DayMeals } from "./queries";
import { seedLocalDb } from "./seed";
import { createLocalStore, type LocalStore } from "./store";
import { createTestDb } from "./testing";

// A Wednesday: this week has Monday and Tuesday behind it.
const TODAY = "2026-12-23";
let db: LocalDb;
let store: LocalStore;
let data: Dataset;

beforeEach(async () => {
  db = createTestDb();
  store = createLocalStore(db);
  // The dishes of the demo, without its meals: each test plans its own.
  data = {
    ...buildDemoData(TODAY),
    mealDishes: [],
    mealNotes: [],
    mealRemarks: [],
  };
  await seedLocalDb(db, data);
});

afterEach(async () => {
  await db.delete();
});

const dishId = (name: string) =>
  data.dishes.find((dish) => dish.name === name)!.id;
const history = async (weekCount = 10) =>
  selectHistory(await readSnapshot(db), TODAY, weekCount);
const lines = (day: DayMeals) =>
  (["lunch", "dinner"] as const).map((slot) =>
    day.items[slot].map((item) =>
      item.kind === "dish" ? item.dish.name : `« ${item.note.label} »`,
    ),
  );

describe("mondayOf", () => {
  it("gives the Monday of the week, Sunday being its last day", () => {
    expect(mondayOf("2026-12-21")).toBe("2026-12-21");
    expect(mondayOf("2026-12-23")).toBe("2026-12-21");
    expect(mondayOf("2026-12-27")).toBe("2026-12-21");
    expect(mondayOf("2027-01-01")).toBe("2026-12-28");
  });
});

describe("selectHistory", () => {
  it("is empty before the first past meal", async () => {
    await store.meals.addDishes({ date: TODAY, slot: "dinner" }, [
      dishId("Gratin dauphinois"),
    ]);

    expect(await history()).toEqual({ weeks: [], hasMore: false });
  });

  it("groups the past meals by week, Monday to Sunday, the most recent first", async () => {
    await store.meals.addDishes({ date: "2026-12-22", slot: "lunch" }, [
      dishId("Gratin dauphinois"),
    ]);
    await store.meals.addNote(
      { date: "2026-12-22", slot: "dinner" },
      "Restaurant",
    );
    await store.meals.addDishes({ date: "2026-12-20", slot: "dinner" }, [
      dishId("Salade niçoise"),
      dishId("Pâtes à la carbonara"),
    ]);
    await store.meals.addDishes({ date: "2026-12-14", slot: "lunch" }, [
      dishId("Salade niçoise"),
    ]);
    // Today and later: not past yet.
    await store.meals.addDishes({ date: TODAY, slot: "lunch" }, [
      dishId("Salade niçoise"),
    ]);

    const { weeks, hasMore } = await history();

    expect(hasMore).toBe(false);
    expect(
      weeks.map(({ monday, until, current, mealCount }) => ({
        monday,
        until,
        current,
        mealCount,
      })),
    ).toEqual([
      {
        monday: "2026-12-21",
        until: "2026-12-22",
        current: true,
        mealCount: 2,
      },
      {
        monday: "2026-12-14",
        until: "2026-12-20",
        current: false,
        mealCount: 2,
      },
    ]);
    // Only the days with a meal, in order.
    expect(weeks[0]!.days.map((day) => day.date)).toEqual(["2026-12-22"]);
    expect(lines(weeks[0]!.days[0]!)).toEqual([
      ["Gratin dauphinois"],
      ["« Restaurant »"],
    ]);
    expect(weeks[1]!.days.map((day) => day.date)).toEqual([
      "2026-12-14",
      "2026-12-20",
    ]);
    expect(lines(weeks[1]!.days[1]!)).toEqual([
      [],
      ["Salade niçoise", "Pâtes à la carbonara"],
    ]);
  });

  it("skips the weeks without meals, and keeps everything, however old", async () => {
    await store.meals.addDishes({ date: "2026-11-30", slot: "dinner" }, [
      dishId("Salade niçoise"),
    ]);
    await store.meals.addDishes({ date: "2021-03-02", slot: "dinner" }, [
      dishId("Gratin dauphinois"),
    ]);

    const { weeks } = await history();

    expect(weeks.map((week) => week.monday)).toEqual([
      "2026-11-30",
      "2021-03-01",
    ]);
    expect(weeks[1]!.until).toBe("2021-03-07");
  });

  it("gives the weeks a few at a time, and says when older ones are left", async () => {
    for (let week = 1; week <= 5; week += 1) {
      await store.meals.addDishes(
        { date: addDays(mondayOf(TODAY), -7 * week), slot: "dinner" },
        [dishId("Salade niçoise")],
      );
    }

    const first = await history(4);
    expect(first.weeks).toHaveLength(4);
    expect(first.hasMore).toBe(true);

    const all = await history(8);
    expect(all.weeks).toHaveLength(5);
    expect(all.hasMore).toBe(false);
  });

  it("gives a meal that only had a note, without counting it (ticket #179)", async () => {
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [
      dishId("Salade niçoise"),
    ]);
    await store.meals.addRemark(
      { date: "2026-12-21", slot: "dinner" },
      "Rentrés trop tard",
    );
    await store.meals.addRemark({ date: "2026-12-22", slot: "dinner" }, "Seul");
    // A week of notes alone, a note taken out, and one of today.
    await store.meals.addRemark({ date: "2026-12-10", slot: "lunch" }, "Fête");
    const removed = await store.meals.addRemark(
      { date: "2026-12-02", slot: "lunch" },
      "Erreur",
    );
    await store.meals.removeRemark(removed);
    await store.meals.addRemark({ date: TODAY, slot: "lunch" }, "Invités");
    // A version set aside in a conflict makes no week of its own.
    await db.mealRemarks.add({
      ...newRowDefaults(),
      id: newId(),
      date: "2026-12-02",
      slot: "lunch",
      label: "Mise de côté",
      conflictOf: removed,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: "2026-12-03T10:00:00.000Z",
    });

    const { weeks } = await history();
    expect(
      weeks.map(({ monday, mealCount, days }) => [
        monday,
        mealCount,
        days.map((day) => [
          day.date,
          ...[...day.remarks.lunch, ...day.remarks.dinner].map(
            ({ remark }) => remark.label,
          ),
        ]),
      ]),
    ).toEqual([
      [
        "2026-12-21",
        1,
        [
          ["2026-12-21", "Rentrés trop tard"],
          ["2026-12-22", "Seul"],
        ],
      ],
      ["2026-12-07", 0, [["2026-12-10", "Fête"]]],
    ]);
  });

  it("keeps a deleted dish in the meals it was in, and leaves out what was taken out", async () => {
    const gratin = dishId("Gratin dauphinois");
    await store.meals.addDishes({ date: "2026-12-15", slot: "dinner" }, [
      gratin,
      dishId("Salade niçoise"),
    ]);
    await store.meals.removeDish(
      { date: "2026-12-15", slot: "dinner" },
      dishId("Salade niçoise"),
    );
    await store.dishes.remove(gratin, { today: TODAY });

    const { weeks } = await history();

    const entry = weeks[0]!.days[0]!.items.dinner;
    expect(entry).toHaveLength(1);
    expect(entry[0]).toMatchObject({ kind: "dish" });
    const dish = entry[0]!.kind === "dish" ? entry[0]!.dish : null;
    expect(dish?.name).toBe("Gratin dauphinois");
    expect(dish?.deletedAt).not.toBeNull();
  });
});
