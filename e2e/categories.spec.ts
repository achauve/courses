import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const data = buildDemoData(toCivilDate(new Date()));
const categoryId = (label: string) =>
  data.categories.find((category) => category.label === label)!.id;
/** Names of the demo dishes that carry the category. */
const carriers = (label: string) =>
  data.dishCategories
    .filter((link) => link.categoryId === categoryId(label))
    .map((link) => data.dishes.find((dish) => dish.id === link.dishId)!.name);

const categoryRows = (page: Page) =>
  page.getByRole("list", { name: "Catégories" }).getByRole("listitem");

test("categories are created, renamed and deleted from the dishes, without network", async ({
  page,
  context,
}) => {
  const oven = carriers("Au four");
  const rapide = carriers("Rapide");
  expect(oven.length).toBeGreaterThan(0);
  expect(rapide.length).toBeGreaterThan(1);

  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/plats");

  // The header button on desktop, the tags icon by the search on mobile.
  await press(
    page
      .getByRole("link", { name: /^(Catégories|Gérer les catégories)$/ })
      .filter({ visible: true }),
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Catégories" }),
  ).toBeVisible();
  await expect(categoryRows(page)).toHaveText([
    /^Rapide/,
    /^Froid/,
    /^Au four/,
    /^Mijoté/,
  ]);

  // Create.
  const field = page.getByRole("textbox", { name: "Nouvelle catégorie" });
  await field.fill("Végé");
  await field.press("Enter");
  await expect(categoryRows(page)).toHaveCount(5);
  await expect(categoryRows(page).nth(4)).toHaveText("VégéAucun plat");

  // Rename, with another hue and pictogram.
  await press(page.getByRole("button", { name: "Modifier Au four" }));
  const editor = page.getByRole("form", {
    name: "Modifier la catégorie Au four",
  });
  await editor.getByRole("textbox", { name: "Nom" }).fill("Gratins");
  await press(editor.getByRole("radio", { name: "Argile" }));
  await press(editor.getByRole("radio", { name: "Étoile" }));
  await press(editor.getByRole("button", { name: "Enregistrer" }));
  await expect(editor).toBeHidden();
  await expect(categoryRows(page).nth(2)).toHaveText(
    `Gratins${oven.length === 1 ? "1 plat" : `${oven.length} plats`}`,
  );

  // Delete, after a confirmation that counts the dishes.
  await press(page.getByRole("button", { name: "Supprimer Rapide" }));
  const dialog = page.getByRole("alertdialog", {
    name: "Supprimer la catégorie « Rapide » ?",
  });
  await expect(dialog).toContainText(
    `Elle sera retirée des ${rapide.length} plats qui la portent.`,
  );
  await press(dialog.getByRole("button", { name: "Supprimer" }));
  await expect(dialog).toBeHidden();
  await expect(categoryRows(page)).toHaveText([
    /^Froid/,
    /^Gratins/,
    /^Mijoté/,
    /^Végé/,
  ]);

  // Back to the dishes: renamed everywhere, the deleted one gone, no dish lost.
  await press(page.getByRole("link", { name: "Plats", exact: true }).first());
  // The list on a phone, the table from 1024 px: one line per dish.
  const dishes = page
    .getByRole("list", { name: "Plats" })
    .getByRole("button")
    .or(
      page
        .getByRole("grid", { name: "Plats" })
        .getByRole("row")
        .filter({
          has: page.getByRole("rowheader"),
        }),
    );
  await expect(dishes).toHaveCount(data.dishes.length);
  await expect(
    dishes.filter({ hasText: oven[0] }).getByText("Gratins"),
  ).toBeVisible();
  await expect(page.getByRole("main").getByText("Rapide")).toHaveCount(0);

  // Still so after a full reload, offline.
  await page.reload();
  await expect(dishes).toHaveCount(data.dishes.length);
  await expect(
    page
      .getByRole("group", { name: "Filtrer par catégorie" })
      .getByRole("button"),
  ).toHaveText(["Tous", "Froid", "Gratins", "Mijoté", "Végé"]);
});
