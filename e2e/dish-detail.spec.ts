import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";

const today = toCivilDate(new Date());

/** The demo data, where one dish of each screen has a recipe. */
function withRecipes() {
  const data = buildDemoData(today);
  for (const dish of data.dishes) {
    if (["Gratin dauphinois", "Quiche lorraine"].includes(dish.name)) {
      dish.recipeUrl = "https://recettes.example.test/plat";
    }
  }
  return data;
}

const openFromMenus = (dish: string) => (page: Page) =>
  press(page.getByRole("button", { name: new RegExp(`^${dish}`) }).first());

const openFromHistory = (meal: string, dish: string) => async (page: Page) => {
  await press(page.getByRole("button", { name: meal }));
  await press(
    page
      .getByRole("dialog")
      .getByRole("button", { name: new RegExp(`^${dish}`) }),
  );
};

const EDIT = "Modifier le plat";
const RECIPE = /^Voir la recette/;

/**
 * The size of a touch target, less the rounding of the measure (ticket #202).
 * The panel slides in, so a button can be measured between two pixels: from
 * 512 px down, Chromium has fewer decimals left for a position, and a button
 * across that line measures 43.99997 px when its layout is exactly 44 px. A
 * button of 43 px still fails.
 */
const TOUCH_TARGET = 44 - 0.01;

for (const { from, path, buttons, dishes } of [
  {
    from: "Menus",
    path: "/",
    buttons: [EDIT, /^Retirer d/],
    dishes: [
      {
        dish: "Gratin dauphinois",
        open: openFromMenus("Gratin dauphinois"),
        recipe: true,
      },
      {
        dish: "Ratatouille",
        open: openFromMenus("Ratatouille"),
        recipe: false,
      },
    ],
  },
  {
    from: "the history",
    path: "/historique",
    buttons: [EDIT],
    dishes: [
      {
        dish: "Quiche lorraine",
        open: openFromHistory("Dîner Quiche lorraine", "Quiche lorraine"),
        recipe: true,
      },
      {
        dish: "Omelette aux champignons",
        open: openFromHistory(
          "Déjeuner Omelette aux champignons",
          "Omelette aux champignons",
        ),
        recipe: false,
      },
    ],
  },
]) {
  test(`every button under a dish opened from ${from}, with a recipe or without, is at least 44 px high (ticket #191)`, async ({
    page,
  }) => {
    await page.goto(path);
    await fillLocalDb(page, withRecipes());

    for (const { dish, open, recipe } of dishes) {
      await page.goto(path);
      await open(page);
      const sheet = page.getByRole("dialog", { name: dish });
      const link = sheet.getByRole("link", { name: RECIPE });
      await expect(link).toHaveCount(recipe ? 1 : 0);

      const targets = buttons.map((name) =>
        sheet.getByRole("button", { name }),
      );
      if (recipe) targets.push(link);
      for (const target of targets) {
        await expect(target).toBeVisible();
        const { height } = (await target.boundingBox())!;
        expect
          .soft(height, `${dish}: ${await target.innerText()}`)
          .toBeGreaterThanOrEqual(TOUCH_TARGET);
      }
    }
  });
}
