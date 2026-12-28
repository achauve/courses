import { expect, test, type Page } from "./fixtures";

import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import {
  dishCategoryId,
  householdSettingsId,
  mealDishId,
  mealRemarkId,
  newId,
} from "../src/lib/model/ids";
import { newRowDefaults, type Dataset } from "../src/lib/model/schema";
import { dayDate, dayName } from "../src/features/week/week-text";

import { fillLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";

/**
 * On a phone, no screen ever scrolls sideways as a whole (ticket #186): only
 * the strip of days and the filters of the dishes do, inside the page.
 */
const today = toCivilDate(new Date());

/** The screens of `SCREENS` in scripts/build-service-worker.mjs. */
const SCREENS = [
  { path: "/", heading: "Menus" },
  { path: "/plats", heading: "Plats" },
  { path: "/plats/categories", heading: "Catégories" },
  { path: "/courses", heading: "Liste de courses" },
  { path: "/courses/magasins", heading: "Magasins" },
  { path: "/courses/reguliers", heading: "Articles réguliers" },
  { path: "/historique", heading: "Historique" },
  { path: "/conflits", heading: "Conflits à trier" },
  { path: "/appareils", heading: "Appareils connectés" },
  { path: "/connexion", heading: /^Bonjour / },
];

const WIDTHS = [320, 375];

/**
 * What takes the most room: 14 days, every category, words without end; with
 * a meal in the past for the history, and conflicts to sort.
 */
function wideData(): Dataset {
  const word = "Unmotsansespace".repeat(5);
  const data = buildDemoData(today);
  const longName = <Row extends object>(rows: Row[], name: keyof Row) =>
    rows.map((row, index) => (index === 0 ? { ...row, [name]: word } : row));
  const dishes = data.dishes.map((dish) => ({
    ...dish,
    name: `${dish.name} ${word}`,
  }));
  const [first, second] = dishes;
  const past = addDays(today, -3);
  const setAside = {
    conflictBy: newId(),
    conflictAt: `${today}T00:00:00.000Z`,
  };
  return {
    ...data,
    householdSettings: [
      {
        ...newRowDefaults(),
        id: householdSettingsId(),
        defaultStoreId: null,
        defaultStoreChosenAt: null,
        planLength: 14,
        planLengthChosenAt: `${today}T00:00:00.000Z`,
      },
    ],
    categories: longName(data.categories, "label").map((category, index) =>
      index === 0
        ? { ...category, ...setAside, conflictKind: "delete" as const }
        : category,
    ),
    stores: longName(data.stores, "label"),
    dishes: [
      ...dishes.map((dish) =>
        dish === second
          ? { ...dish, ...setAside, conflictKind: "delete" as const }
          : dish,
      ),
      {
        ...first!,
        ...setAside,
        id: newId(),
        name: `Autre ${word}`,
        conflictKind: "edit",
        conflictOf: first!.id,
      },
    ],
    mealDishes: [
      ...data.mealDishes,
      {
        ...newRowDefaults(),
        id: mealDishId(past, "dinner", first!.id),
        date: past,
        slot: "dinner",
        dishId: first!.id,
      },
    ],
    dishCategories: data.dishes.flatMap((dish) =>
      data.categories.map((category) => ({
        ...newRowDefaults(),
        id: dishCategoryId(dish.id, category.id),
        dishId: dish.id,
        categoryId: category.id,
      })),
    ),
    dishIngredients: data.dishIngredients.map((line) => ({
      ...line,
      label: `${line.label} ${word}`,
    })),
    mealNotes: data.mealNotes.map((note) => ({ ...note, label: word })),
    mealRemarks: [today, past].map((date) => ({
      ...newRowDefaults(),
      id: mealRemarkId(date, "dinner", 0),
      date,
      slot: "dinner" as const,
      label: `Huit personnes, dont trois enfants et une allergie ${word}`,
    })),
    shoppingItems: data.shoppingItems.map((item) =>
      item.kind === "manual" ? { ...item, label: word } : item,
    ),
  };
}

/** Pushes the page to the right, as a finger would, and says what moved. */
async function expectNoSidewaysScroll(page: Page): Promise<void> {
  const measured = await page.evaluate(() => {
    window.scrollBy(1000, 0);
    const { scrollWidth, clientWidth } = document.documentElement;
    return { scrollX: window.scrollX, tooWide: scrollWidth - clientWidth };
  });
  expect(measured).toEqual({ scrollX: 0, tooWide: 0 });
}

test(
  "no screen scrolls sideways on a phone",
  onlyOn("webkit", "phones only"),
  async ({ page }) => {
    await page.goto("/");
    await fillLocalDb(page, wideData());

    for (const { path, heading } of SCREENS) {
      await page.goto(path);
      await expect(
        page.getByRole("heading", { level: 1, name: heading }),
      ).toBeVisible();
      if (path === "/") {
        await expect(
          page.getByRole("navigation", { name: "Jours prévus" }),
        ).toBeVisible();
      }
      if (path === "/historique" || path === "/conflits") {
        await expect(
          page
            .getByRole("main")
            .getByText(/Unmotsansespace/)
            .first(),
        ).toBeVisible();
      }
      for (const colorScheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme });
        const root = expect(page.locator("html"));
        await (colorScheme === "dark" ? root : root.not).toHaveClass(
          /\bdark\b/,
        );
        for (const width of WIDTHS) {
          await test.step(`${path}, ${width} px, ${colorScheme}`, async () => {
            await page.setViewportSize({ width, height: 700 });
            await expectNoSidewaysScroll(page);
          });
        }
      }
    }
  },
);

test.describe("signed out", () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test(
    "the sign-in page does not scroll sideways on a phone",
    onlyOn("webkit", "phones only"),
    async ({ page }) => {
      await page.goto("/connexion");
      await expect(page.getByRole("textbox")).toBeVisible();
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 700 });
        await expectNoSidewaysScroll(page);
      }
    },
  );
});

test(
  "the strip of 14 days scrolls alone, and a day still comes to the top",
  onlyOn("webkit", "phones only"),
  async ({ page }) => {
    await page.goto("/");
    await fillLocalDb(page, wideData());
    const strip = page.getByRole("navigation", { name: "Jours prévus" });
    const last = strip.getByRole("link").nth(13);

    await expect(last).not.toBeInViewport();
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await expectNoSidewaysScroll(page);

    await press(last);
    const date = addDays(today, 13);
    await expect(
      page.getByRole("region", { name: `${dayName(date)} ${dayDate(date)}` }),
    ).toBeInViewport();
    await expectNoSidewaysScroll(page);
  },
);
