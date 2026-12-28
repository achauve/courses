import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const data = buildDemoData(toCivilDate(new Date()));

const grid = (page: Page) => page.getByRole("grid", { name: "Plats" });
const names = (page: Page) => grid(page).getByRole("rowheader");

test(
  "the table of dishes shows from 1024 px, is sorted and gone through with the keyboard, without network",
  onlyOn("chromium", "the table shows from 1024 px only"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, data);
    await context.setOffline(true);
    await page.goto("/plats");

    // The table where there is room for it, with no switch.
    await expect(grid(page)).toBeVisible();
    await expect(names(page)).toHaveCount(data.dishes.length);
    await expect(names(page).first()).toHaveText("Curry de lentilles");
    await expect(
      page.getByRole("group", { name: "Affichage des plats" }),
    ).toHaveCount(0);

    // Narrower, the list, without a reload; wider again, the table.
    const viewport = page.viewportSize()!;
    await page.setViewportSize({ width: 1023, height: viewport.height });
    await expect(page.getByRole("list", { name: "Plats" })).toBeVisible();
    await expect(grid(page)).toHaveCount(0);
    // At 1024 px, sidebar included, the table has its room: nothing scrolls
    // sideways.
    await page.setViewportSize({ width: 1024, height: viewport.height });
    await expect(grid(page)).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      ),
    ).toBeLessThanOrEqual(0);
    expect(
      await grid(page).evaluate(
        (table) => table.scrollWidth - table.clientWidth,
      ),
    ).toBeLessThanOrEqual(0);
    await page.setViewportSize(viewport);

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

    // So do two categories, a dish needing both (ticket #154).
    const filter = page.getByRole("group", { name: "Filtrer par catégorie" });
    await press(filter.getByRole("button", { name: "Froid", exact: true }));
    await expect(names(page)).toHaveText([
      "Mousse au chocolat",
      "Salade niçoise",
      "Taboulé",
    ]);
    await press(filter.getByRole("button", { name: "Rapide", exact: true }));
    await expect(names(page)).toHaveText(["Salade niçoise"]);
    await press(filter.getByRole("button", { name: "Tous", exact: true }));
    await expect(names(page)).toHaveCount(data.dishes.length);

    // One stop of Tab, then the arrows; Enter on the ingredients opens the
    // panel, Escape gives the focus back to the cell.
    await page.getByRole("button", { name: "Desserts" }).focus();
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
    await expect
      .poll(async () => {
        const box = (await form.boundingBox())!;
        return [Math.round(box.x + box.width), Math.round(box.height)];
      })
      .toEqual([viewport.width, viewport.height]);

    await page.keyboard.press("Escape");
    await expect(form).toBeHidden();
    await expect(ingredients).toBeFocused();
  },
);

test(
  "the cells of the table are corrected in place, with the keyboard and the mouse, without network",
  onlyOn("chromium", "the table shows from 1024 px only"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, data);
    await context.setOffline(true);
    await page.goto("/plats");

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
    await press(
      row("Quiche lorraine aux poireaux").getByRole("gridcell").nth(3),
    );
    const form = page.getByRole("dialog", { name: "Modifier le plat" });
    await expect(form.getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Quiche lorraine aux poireaux",
    );
    await expect(
      form.getByRole("textbox", { name: "Lien de la recette" }),
    ).toHaveValue("https://cuisine.example/quiche");
  },
);

test(
  "dishes checked in the table change and go together, then come back with « Annuler », without network",
  onlyOn("chromium", "the table shows from 1024 px only"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, data);
    await context.setOffline(true);
    await page.goto("/plats");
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
  },
);
