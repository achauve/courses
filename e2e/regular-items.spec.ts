import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { expectOrderSaved } from "./local-rows";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const PATH = "/courses/reguliers";
const data = buildDemoData(toCivilDate(new Date()));

const rows = (page: Page) =>
  page
    .getByRole("list", { name: "Articles réguliers, dans l’ordre du foyer" })
    .getByRole("listitem");
const field = (page: Page) =>
  page.getByRole("textbox", { name: "Nouvel article régulier" });

test("regular items are added, changed, sorted and deleted, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto(PATH);
  await expect(
    page.getByRole("heading", { level: 1, name: "Articles réguliers" }),
  ).toBeVisible();
  await expect(rows(page)).toHaveText([
    "LaitSupermarché",
    "BeurreSupermarché",
    "Pain de mieBoulangerie",
    "Papier toiletteSupermarché",
    "PilesSans magasin",
  ]);

  // Two in a row, to the store chosen once.
  await press(
    page.getByRole("button", { name: /^Magasin du nouvel article régulier/ }),
  );
  await press(page.getByRole("radio", { name: "Marché", exact: true }));
  await expect(field(page)).toBeFocused();
  await field(page).fill("Miel");
  await field(page).press("Enter");
  await field(page).fill("Citrons");
  await field(page).press("Enter");
  await expect(rows(page).nth(5)).toHaveText("MielMarché");
  await expect(rows(page).nth(6)).toHaveText("CitronsMarché");
  await expect(
    page.getByText("« Citrons » ajouté à la fin de la liste."),
  ).toBeVisible();

  // A name already there.
  await field(page).fill("lait");
  await field(page).press("Enter");
  await expect(
    page.getByRole("alert").filter({ hasText: "est déjà dans vos" }),
  ).toBeVisible();
  await expect(field(page)).toHaveValue("lait");
  await field(page).fill("");

  // Name and store, in place.
  await press(page.getByRole("button", { name: "Modifier Beurre" }));
  const editor = page.getByRole("form", { name: "Modifier Beurre" });
  await editor.getByRole("textbox", { name: "Nom" }).fill("Beurre doux");
  await press(
    editor.getByRole("button", { name: "Magasin de Beurre : Supermarché" }),
  );
  await press(page.getByRole("radio", { name: "Sans magasin" }));
  await press(editor.getByRole("button", { name: "Enregistrer" }));
  await expect(rows(page).nth(1)).toHaveText("Beurre douxSans magasin");

  // Order, by the menu of the handle.
  await press(page.getByRole("button", { name: "Déplacer Lait" }));
  await press(page.getByRole("menuitem", { name: "Descendre" }));
  await expect(rows(page).nth(0)).toHaveText(/^Beurre doux/);
  await expect(rows(page).nth(1)).toHaveText(/^Lait/);

  // Deleted at once, put back, deleted again.
  await press(page.getByRole("button", { name: "Supprimer Piles" }));
  await expect(rows(page)).toHaveCount(6);
  await press(page.getByRole("button", { name: "Annuler" }));
  await expect(rows(page).nth(4)).toHaveText("PilesSans magasin");
  await press(page.getByRole("button", { name: "Supprimer Piles" }));
  await expect(rows(page)).toHaveCount(6);

  // Everything is on the device.
  const kept = [
    /^Beurre doux/,
    /^Lait/,
    /^Pain de mie/,
    /^Papier toilette/,
    /^Miel/,
    /^Citrons/,
  ];
  await page.reload();
  await expect(rows(page)).toHaveText(kept);
});

test("a regular item is moved by dragging its handle, and with the keyboard", async ({
  page,
}) => {
  await page.goto(PATH);
  for (const label of ["Un", "Deux", "Trois"]) {
    await field(page).fill(label);
    await field(page).press("Enter");
    await expect(
      rows(page).filter({ hasText: new RegExp(`^${label}`) }),
    ).toHaveCount(1);
  }

  // The whole list on screen, under the install card of a phone.
  await rows(page).last().scrollIntoViewIfNeeded();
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
  // Released once the article shows at its new place (see #64).
  await expect(
    page.getByRole("status").filter({ hasText: /^Un, position 3 sur 3$/ }),
  ).toBeAttached();
  await page.mouse.up();
  await expect(rows(page)).toHaveText([/^Deux/, /^Trois/, /^Un/]);
  await expectOrderSaved(page, "regularItems", ["Deux", "Trois", "Un"]);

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
  await expect(rows(page)).toHaveText([/^Trois/, /^Deux/, /^Un/]);
  await expect(handle).toBeFocused();

  // Everything is on the device: the order survives a reload.
  await expectOrderSaved(page, "regularItems", ["Trois", "Deux", "Un"]);
  await page.reload();
  await expect(rows(page)).toHaveText([/^Trois/, /^Deux/, /^Un/]);
});

test("the articles of a deleted store stay, « Sans magasin »", async ({
  page,
}) => {
  await page.goto("/courses/magasins");
  await fillLocalDb(page, data);
  await press(page.getByRole("button", { name: "Supprimer Boulangerie" }));
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("et son article régulier");
  await press(dialog.getByRole("button", { name: "Supprimer" }));
  await expect(dialog).toHaveCount(0);

  await page.goto(PATH);
  await expect(rows(page).nth(2)).toHaveText("Pain de mieSans magasin");
});

test(
  "what is missing at home is ticked, then added to the list in one go, without network",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, data);
    await context.setOffline(true);
    await page.goto("/courses");

    const entry = page.getByRole("button", { name: "Articles réguliers" });
    const panel = page.getByRole("dialog", { name: "Articles réguliers" });
    const box = (name: string) => panel.getByRole("checkbox", { name });
    const toBuy = (store: string, label: string) =>
      page
        .getByRole("list", { name: `À acheter · ${store}` })
        .getByRole("checkbox", { name: new RegExp(`^${label}`) });

    await press(entry);
    await expect(
      panel.getByRole("heading", { name: "Articles réguliers" }),
    ).toBeFocused();
    // Already to buy, for a dish or typed by hand: told, not ticked.
    await expect(panel.getByRole("listitem")).toHaveCount(5);
    await expect(panel.getByRole("checkbox")).toHaveCount(3);
    await press(box("Beurre, Supermarché"));
    await press(box("Pain de mie, Boulangerie"));
    await expect(
      panel.getByRole("button", { name: "Ajouter 2 articles" }),
    ).toBeVisible();

    // Closed, and the page opened again: the ticks of the day are there.
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    await expect(entry).toBeFocused();
    await page.reload();
    await press(entry);
    await expect(box("Beurre, Supermarché")).toBeChecked();
    await press(box("Piles, Sans magasin"));
    await press(panel.getByRole("button", { name: "Ajouter 3 articles" }));

    await expect(panel).toHaveCount(0);
    await expect(
      page.getByText("3 articles ajoutés à la liste."),
    ).toBeVisible();
    await expect(toBuy("Supermarché", "Beurre")).toBeVisible();
    // Everything was taken there: the store opened again.
    await expect(toBuy("Boulangerie", "Pain de mie")).toBeVisible();
    await expect(toBuy("Sans magasin", "Piles")).toBeVisible();

    await press(page.getByRole("button", { name: "Annuler" }));
    await expect(toBuy("Supermarché", "Beurre")).toHaveCount(0);
    await expect(toBuy("Sans magasin", "Piles")).toHaveCount(0);

    // Added again, nothing ticked any more: kept on the device.
    await press(entry);
    await expect(panel.getByRole("checkbox", { checked: true })).toHaveCount(0);
    await press(box("Beurre, Supermarché"));
    await press(panel.getByRole("button", { name: "Ajouter 1 article" }));
    await expect(toBuy("Supermarché", "Beurre")).toBeVisible();
    await page.reload();
    await expect(toBuy("Supermarché", "Beurre")).toBeVisible();
    await press(entry);
    await expect(
      panel.getByText("Beurre, Déjà à acheter, Supermarché"),
    ).toBeAttached();
  },
);

test("an article of the list is made regular from its sheet, and the panel leads to their screen, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, data);
  await context.setOffline(true);
  await page.goto("/courses");

  await press(page.getByRole("button", { name: "Options pour Thon" }));
  const sheet = page.getByRole("dialog", { name: "Thon" });
  await press(
    sheet.getByRole("button", { name: "Ajouter aux articles réguliers" }),
  );
  await expect(sheet).toHaveCount(0);
  await expect(
    page.getByText("« Thon » ajouté aux articles réguliers."),
  ).toBeVisible();

  await press(page.getByRole("button", { name: "Options pour Thon" }));
  await expect(sheet).toContainText("Déjà dans vos articles réguliers");
  await press(sheet.getByRole("button", { name: "Fermer" }));

  await press(page.getByRole("button", { name: "Articles réguliers" }));
  await press(page.getByRole("link", { name: "Gérer les articles réguliers" }));
  await expect(page).toHaveURL(PATH);
  await expect(rows(page).nth(5)).toHaveText("ThonSupermarché");
});
