import { expect, test, type Page } from "@playwright/test";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import { newId } from "../src/lib/model/ids";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const data = buildDemoData(toCivilDate(new Date()));

const grid = (page: Page) => page.getByRole("grid", { name: "Plats" });
const names = (page: Page) => grid(page).getByRole("rowheader");

test("the table of dishes is chosen, sorted and gone through with the keyboard, without network", async ({
  page,
  context,
}) => {
  // On a computer screen only: below 1024 px there is no table.
  test.skip(page.viewportSize()!.width < 1024, "From 1024 px only");

  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/plats");

  const switcher = page.getByRole("group", { name: "Affichage des plats" });
  await press(switcher.getByRole("button", { name: "Tableau" }));
  await expect(grid(page)).toBeVisible();
  await expect(names(page)).toHaveCount(data.dishes.length);
  await expect(names(page).first()).toHaveText("Curry de lentilles");

  // The choice stays on the device.
  await page.reload();
  await expect(grid(page)).toBeVisible();
  await expect(
    switcher.getByRole("button", { name: "Tableau" }),
  ).toHaveAttribute("aria-pressed", "true");

  // Sorted by name the other way round, then by type.
  const nameHeader = grid(page).getByRole("columnheader", { name: "Nom" });
  await press(nameHeader.getByRole("button"));
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await expect(names(page).first()).toHaveText("Taboulé");
  await press(nameHeader.getByRole("button"));
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");

  // The search narrows the table.
  await page.getByRole("searchbox", { name: "Rechercher un plat" }).fill("q");
  await expect(names(page)).toHaveText(["Quiche lorraine"]);
  await press(page.getByRole("button", { name: "Effacer la recherche" }));
  await expect(names(page)).toHaveCount(data.dishes.length);

  // One stop of Tab, then the arrows; Enter on the ingredients opens the
  // panel, Escape gives the focus back to the cell.
  await page
    .getByRole("group", { name: "À nettoyer" })
    .getByRole("button", { name: /^Noms proches/ })
    .focus();
  await page.keyboard.press("Tab");
  await expect(nameHeader.getByRole("button")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(
    grid(page).getByRole("rowheader", { name: "Gratin dauphinois" }),
  ).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  const ingredients = grid(page)
    .getByRole("row")
    .filter({ hasText: "Gratin dauphinois" })
    .getByRole("gridcell")
    .nth(3);
  await expect(ingredients).toBeFocused();
  await page.keyboard.press("Enter");

  const form = page.getByRole("dialog", { name: "Modifier le plat" });
  await expect(form.getByRole("textbox", { name: "Nom" })).toHaveValue(
    "Gratin dauphinois",
  );
  // On the right of the screen, on its whole height, once it has slid in.
  const viewport = page.viewportSize()!;
  await expect
    .poll(async () => {
      const box = (await form.boundingBox())!;
      return [Math.round(box.x + box.width), Math.round(box.height)];
    })
    .toEqual([viewport.width, viewport.height]);

  await page.keyboard.press("Escape");
  await expect(form).toBeHidden();
  await expect(ingredients).toBeFocused();
});

test("the cleanup filters narrow the table, gather the close names and go off with the list, without network", async ({
  page,
  context,
}) => {
  test.skip(page.viewportSize()!.width < 1024, "From 1024 px only");

  // Two dishes typed in a hurry: no category, no ingredient, no meal, and a
  // name close to a demo dish.
  const notebook = buildDemoData(toCivilDate(new Date()));
  for (const name of ["Gratin dauphinois de mamie", "Taboulés"]) {
    notebook.dishes.push({ ...notebook.dishes[0]!, id: newId(), name });
  }
  const total = notebook.dishes.length;

  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, notebook);
  await context.setOffline(true);
  await page.goto("/plats");
  await press(
    page
      .getByRole("group", { name: "Affichage des plats" })
      .getByRole("button", { name: "Tableau" }),
  );

  const cleanup = page.getByRole("group", { name: "À nettoyer" });
  const filter = (name: string) =>
    cleanup.getByRole("button", { name: new RegExp(`^${name} : `) });
  const dishes = names(page).filter({ hasNotText: /^Noms proches de/ });
  const resultLine = page.getByRole("status").filter({ hasText: " sur " });

  await expect(filter("Sans catégorie")).toHaveAccessibleName(
    "Sans catégorie : 2 plats",
  );
  await expect(filter("Jamais planifié")).toHaveAccessibleName(
    "Jamais planifié : 3 plats",
  );

  // One filter, recalled on the result line.
  await press(filter("Sans catégorie"));
  await expect(dishes).toHaveText(["Gratin dauphinois de mamie", "Taboulés"]);
  await expect(resultLine).toContainText(
    `2 plats sur ${total} · Sans catégorie`,
  );

  // « Noms proches »: the groups under their titles, without sort.
  await press(filter("Noms proches"));
  await expect(filter("Sans catégorie")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(
    grid(page).getByRole("rowheader", { name: /^Noms proches de/ }),
  ).toHaveText([
    "Noms proches de « Gratin dauphinois »",
    "Noms proches de « Taboulé »",
  ]);
  await expect(dishes).toHaveText([
    "Gratin dauphinois",
    "Gratin dauphinois de mamie",
    "Taboulé",
    "Taboulés",
  ]);
  await expect(
    grid(page).getByRole("columnheader", { name: "Nom" }).getByRole("button"),
  ).toHaveCount(0);

  // With a search, nothing left to clean.
  await page
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("quiche");
  await expect(
    page.getByRole("heading", { name: "Rien à nettoyer" }),
  ).toBeVisible();
  await expect(
    page.getByText("Aucun des plats trouvés n’a un nom proche d’un autre."),
  ).toBeVisible();
  await press(page.getByRole("button", { name: "Voir tous les plats" }));
  await expect(dishes).toHaveCount(total);

  // Back to the list, the filter goes off.
  await press(filter("Jamais planifié"));
  await expect(dishes).toHaveCount(3);
  await press(
    page
      .getByRole("group", { name: "Affichage des plats" })
      .getByRole("button", { name: "Liste" }),
  );
  await expect(cleanup).toBeHidden();
  await expect(resultLine).toBeHidden();
  await press(
    page
      .getByRole("group", { name: "Affichage des plats" })
      .getByRole("button", { name: "Tableau" }),
  );
  await expect(filter("Jamais planifié")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(dishes).toHaveCount(total);
});

test("the cells of the table are corrected in place, with the keyboard and the mouse, without network", async ({
  page,
  context,
}) => {
  test.skip(page.viewportSize()!.width < 1024, "From 1024 px only");

  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/plats");
  await press(
    page
      .getByRole("group", { name: "Affichage des plats" })
      .getByRole("button", { name: "Tableau" }),
  );

  const row = (name: string) =>
    grid(page).getByRole("row").filter({ hasText: name });
  const quiche = grid(page).getByRole("rowheader", {
    name: /^Quiche lorraine/,
  });

  // A click of the mouse on a cell is what is tested here (#117): `click()`
  // on the cells, `press` for the rest.
  // The name, in one click: Tab saves and goes to the type.
  await quiche.click();
  const field = quiche.getByRole("textbox", { name: "Nom" });
  await expect(field).toBeFocused();
  await page.keyboard.type(" aux poireaux");
  await page.keyboard.press("Tab");
  const renamed = grid(page).getByRole("rowheader", {
    name: /^Quiche lorraine aux poireaux/,
  });
  await expect(renamed).toContainText("Modification en attente d’envoi");
  const course = row("Quiche lorraine aux poireaux")
    .getByRole("gridcell")
    .nth(1);
  await expect(course).toBeFocused();

  // The type, in its list.
  await page.keyboard.press("Enter");
  const list = course.getByRole("listbox", { name: /^Type de/ });
  await expect(list).toBeFocused();
  await press(list.getByRole("option", { name: "Entrée" }));
  await expect(list).toBeHidden();
  await expect(course).toHaveText("Entrée");
  await expect(course).toBeFocused();

  // A name refused: the reason under the cell, Escape gives it back. The
  // field is looked for in the grid: emptied, it no longer names its row.
  await renamed.click();
  await grid(page).getByRole("textbox", { name: "Nom" }).fill("");
  await page.keyboard.press("Enter");
  await expect(grid(page).getByRole("alert")).toHaveText(
    "Donnez un nom au plat.",
  );
  await page.keyboard.press("Escape");
  await expect(renamed).toContainText("Quiche lorraine aux poireaux");

  // A link added in one click on the empty cell of the recipe.
  const recipe = row("Quiche lorraine aux poireaux")
    .getByRole("gridcell")
    .nth(4);
  await recipe.click();
  await page.keyboard.type("cuisine.example/quiche");
  await page.keyboard.press("Enter");
  const link = recipe.getByRole("link", {
    name: "Recette sur cuisine.example, dans un nouvel onglet",
  });
  await expect(link).toBeVisible();

  // Its icon opens the recipe; a click on the rest of the cell edits it. No
  // real address: the page of the recipe is played by the test.
  await page.context().route("https://cuisine.example/**", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: "<title>Quiche</title>",
    }),
  );
  const popup = page.waitForEvent("popup");
  await link.click();
  await (await popup).close();
  await expect(recipe.getByRole("textbox")).toHaveCount(0);
  await recipe.getByText("cuisine.example").click();
  await expect(
    recipe.getByRole("textbox", { name: "Lien de la recette" }),
  ).toBeFocused();
  // Another cell in one click: the link is left as it was, the list opens.
  await course.click();
  await expect(course.getByRole("listbox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(course.getByRole("listbox")).toHaveCount(0);

  // Written in the local database: the form finds it, and so does a reload.
  await page.reload();
  await expect(renamed).toBeVisible();
  await expect(
    row("Quiche lorraine aux poireaux").getByRole("gridcell").nth(1),
  ).toHaveText("Entrée");
  await press(row("Quiche lorraine aux poireaux").getByRole("gridcell").nth(3));
  const form = page.getByRole("dialog", { name: "Modifier le plat" });
  await expect(form.getByRole("textbox", { name: "Nom" })).toHaveValue(
    "Quiche lorraine aux poireaux",
  );
  await expect(
    form.getByRole("textbox", { name: "Lien de la recette" }),
  ).toHaveValue("https://cuisine.example/quiche");
});

test("dishes checked in the table change and go together, then come back with « Annuler », without network", async ({
  page,
  context,
}) => {
  test.skip(page.viewportSize()!.width < 1024, "From 1024 px only");

  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/plats");
  await press(
    page
      .getByRole("group", { name: "Affichage des plats" })
      .getByRole("button", { name: "Tableau" }),
  );
  await expect(names(page)).toHaveCount(data.dishes.length);

  const box = (dish: string) =>
    grid(page).getByRole("checkbox", { name: `Sélectionner ${dish}` });
  const row = (dish: string) =>
    grid(page)
      .getByRole("row")
      .filter({
        // Its name, then « en attente d’envoi » while offline.
        has: page.getByRole("rowheader", { name: new RegExp(`^${dish}`) }),
      });
  const bar = page.getByRole("group", { name: /^Actions sur/ });
  const toast = page.getByRole("status").filter({ hasText: "Annuler" });

  // Three dishes in a row, with Shift: clicks of the mouse.
  await box("Mousse au chocolat").click();
  await box("Pâtes à la carbonara").click({ modifiers: ["Shift"] });
  await expect(bar).toHaveAccessibleName(
    "Actions sur les 3 plats sélectionnés",
  );
  await expect(row("Omelette aux champignons")).toHaveAttribute(
    "aria-selected",
    "true",
  );

  // A category for the three, at once; then back.
  await press(bar.getByRole("button", { name: "Ajouter une catégorie" }));
  const menu = page.getByRole("menu", { name: "Ajouter une catégorie" });
  await expect(menu.getByRole("menuitem", { name: /^Rapide/ })).toContainText(
    "Déjà sur 2",
  );
  await press(menu.getByRole("menuitem", { name: /^Au four/ }));
  await expect(toast).toContainText("« Au four » ajoutée à 3 plats.");
  await expect(row("Mousse au chocolat")).toContainText("Au four");
  await expect(bar).toHaveAccessibleName(
    "Actions sur les 3 plats sélectionnés",
  );
  await press(toast.getByRole("button", { name: "Annuler" }));
  await expect(row("Mousse au chocolat")).not.toContainText("Au four");

  // Deleted together, after the question, then back with their meals.
  await press(bar.getByRole("button", { name: "Supprimer" }));
  const dialog = page.getByRole("alertdialog", {
    name: "Supprimer 3 plats ?",
  });
  await expect(dialog).toContainText(
    "seront retirés des repas à venir où ils sont prévus",
  );
  await press(dialog.getByRole("button", { name: "Supprimer les 3 plats" }));
  await expect(toast).toContainText("3 plats supprimés.");
  await expect(names(page)).toHaveCount(data.dishes.length - 3);
  await expect(bar).toBeHidden();
  await press(toast.getByRole("button", { name: "Annuler" }));
  await expect(names(page)).toHaveCount(data.dishes.length);

  // Still on the device after a reload: written to the local database.
  await page.reload();
  await expect(names(page)).toHaveCount(data.dishes.length);
  await expect(row("Mousse au chocolat")).not.toContainText("Au four");
});
