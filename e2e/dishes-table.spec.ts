import { expect, test, type Page } from "@playwright/test";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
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
  await switcher.getByRole("button", { name: "Tableau" }).click();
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
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "descending");
  await expect(names(page).first()).toHaveText("Taboulé");
  await nameHeader.getByRole("button").click();
  await expect(nameHeader).toHaveAttribute("aria-sort", "ascending");

  // The search narrows the table.
  await page.getByRole("searchbox", { name: "Rechercher un plat" }).fill("q");
  await expect(names(page)).toHaveText(["Quiche lorraine"]);
  await page.getByRole("button", { name: "Effacer la recherche" }).click();
  await expect(names(page)).toHaveCount(data.dishes.length);

  // One stop of Tab, then the arrows; Enter on the ingredients opens the
  // panel, Escape gives the focus back to the cell.
  await page
    .getByRole("group", { name: "Filtrer par type" })
    .getByRole("button", { name: "Desserts" })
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
    .nth(2);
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
