import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import { newId } from "../src/lib/model/ids";

import { fillLocalDb } from "./local-db";
import { expectOrderSaved } from "./local-rows";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const data = buildDemoData(toCivilDate(new Date()));
/** Ingredients of the demo dishes that carry the store. */
const ingredientsOf = (label: string) => {
  const store = data.stores.find((item) => item.label === label)!;
  return data.dishIngredients.filter((row) => row.defaultStoreId === store.id)
    .length;
};

const storeRows = (page: Page) =>
  page
    .getByRole("list", {
      name: "Magasins, dans l’ordre de la liste de courses",
    })
    .getByRole("listitem");
/** The store sections of the shopping list (`h2#magasin-…`). */
const sectionTitles = (page: Page) => page.locator('h2[id^="magasin-"]');

test("stores are created, renamed, sorted and deleted from the shopping list, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/courses");

  // The header button on desktop, the store icon by the filter on mobile.
  await press(
    page
      .getByRole("link", { name: /^(Magasins|Gérer les magasins)$/ })
      .filter({ visible: true }),
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Magasins" }),
  ).toBeVisible();
  await expect(storeRows(page)).toHaveText([
    /^Supermarché/,
    /^Marché/,
    /^Boulangerie/,
    /^Sans magasin.*Toujours en dernier$/,
  ]);

  // Create, at the end.
  const field = page.getByRole("textbox", { name: "Nouveau magasin" });
  await field.fill("Fromager");
  await field.press("Enter");
  await expect(storeRows(page).nth(3)).toHaveText("FromagerAucun ingrédient");

  // Rename in place.
  await press(page.getByRole("button", { name: "Renommer Boulangerie" }));
  const name = page
    .getByRole("form", { name: "Renommer le magasin Boulangerie" })
    .getByRole("textbox", { name: "Nom" });
  await name.fill("Boulangerie Martin");
  await name.press("Enter");
  await expect(storeRows(page).nth(2)).toHaveText(/^Boulangerie Martin/);

  // Sort: the handle opens « Monter / Descendre ».
  await press(page.getByRole("button", { name: "Déplacer Marché" }));
  await press(page.getByRole("menuitem", { name: "Monter" }));
  await expect(storeRows(page)).toHaveText([
    /^Marché/,
    /^Supermarché/,
    /^Boulangerie Martin/,
    /^Fromager/,
    /^Sans magasin/,
  ]);

  // Delete a store in use: its ingredients go « Sans magasin ».
  await press(page.getByRole("button", { name: "Supprimer Supermarché" }));
  const dialog = page.getByRole("alertdialog", {
    name: "Supprimer le magasin « Supermarché » ?",
  });
  await expect(dialog).toContainText(
    `Ses ${ingredientsOf("Supermarché")} ingrédients et ses 3 articles réguliers passeront « Sans magasin »`,
  );
  await press(dialog.getByRole("button", { name: "Supprimer" }));
  await expect(storeRows(page)).toHaveText([
    /^Marché/,
    /^Boulangerie Martin/,
    /^Fromager/,
    /^Sans magasin/,
  ]);

  // The shopping list follows, and so does a reload.
  await press(page.getByRole("link", { name: "Liste de courses" }).first());
  await expect(sectionTitles(page)).toHaveText([
    /^Marché/,
    /^Boulangerie Martin/,
    /^Sans magasin/,
  ]);
  await page.reload();
  await expect(sectionTitles(page)).toHaveText([
    /^Marché/,
    /^Boulangerie Martin/,
    /^Sans magasin/,
  ]);
});

test("a store is moved by dragging its handle, and with the keyboard", async ({
  page,
}) => {
  await page.goto("/courses/magasins");
  const field = page.getByRole("textbox", { name: "Nouveau magasin" });
  for (const label of ["Un", "Deux", "Trois"]) {
    await field.fill(label);
    await field.press("Enter");
    await expect(
      storeRows(page).filter({ hasText: new RegExp(`^${label}`) }),
    ).toHaveCount(1);
  }

  // The whole list on screen, under the install card of a phone.
  await storeRows(page).last().scrollIntoViewIfNeeded();
  const from = await page
    .getByRole("button", { name: "Déplacer Un" })
    .boundingBox();
  const to = await page
    .getByRole("button", { name: "Déplacer Trois" })
    .boundingBox();
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2);
  await page.mouse.down();
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2 + 4, {
    steps: 12,
  });
  // Released once the store shows at its new place (see #64).
  await expect(
    page.getByRole("status").filter({ hasText: /^Un, position 3 sur 3$/ }),
  ).toBeAttached();
  await page.mouse.up();

  await expect(storeRows(page)).toHaveText([
    /^Deux/,
    /^Trois/,
    /^Un/,
    /^Sans magasin/,
  ]);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expectOrderSaved(page, "stores", ["Deux", "Trois", "Un"]);

  // …and with the keyboard: Space takes the store, the arrows move it.
  const handle = page.getByRole("button", { name: "Déplacer Deux" });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  // The arrows are listened to from the next turn of the event loop.
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 0)));
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("status").filter({ hasText: /^Deux, position 2 sur 3$/ }),
  ).toBeAttached();
  await page.keyboard.press("Space");
  await expect(storeRows(page)).toHaveText([
    /^Trois/,
    /^Deux/,
    /^Un/,
    /^Sans magasin/,
  ]);
  await expect(handle).toBeFocused();
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Everything is on the device: the order survives a reload.
  await expectOrderSaved(page, "stores", ["Trois", "Deux", "Un"]);
  await page.reload();
  await expect(storeRows(page)).toHaveText([
    /^Trois/,
    /^Deux/,
    /^Un/,
    /^Sans magasin/,
  ]);
});

test("a store in conflict is flagged, and the conflicts lead to it", async ({
  page,
}) => {
  const withConflict = buildDemoData(toCivilDate(new Date()));
  const market = withConflict.stores.find((row) => row.label === "Marché")!;
  withConflict.stores.push({
    ...market,
    id: newId(),
    label: "Halles",
    conflictOf: market.id,
    conflictKind: "edit",
    conflictBy: newId(),
    conflictAt: "2026-12-18T18:42:00.000Z",
  });
  await page.goto("/conflits");
  await fillLocalDb(page, withConflict);

  const card = page.getByRole("listitem", { name: "Marché" });
  await press(card.getByRole("link", { name: "Voir les magasins" }));
  await expect(page).toHaveURL("/courses/magasins");
  await expect(
    page.getByRole("heading", { level: 1, name: "Magasins" }),
  ).toBeVisible();
  // The copy comes right after its original, with its flag.
  await expect(storeRows(page)).toHaveText([
    /^Supermarché/,
    /^Marché\d/,
    /^HallesConflit · /,
    /^Boulangerie/,
    /^Sans magasin/,
  ]);
});
