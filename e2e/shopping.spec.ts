import { expect, test } from "./fixtures";

import { mealLabel } from "../src/features/shopping/shopping-text";
import { addDishLabel } from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const today = toCivilDate(new Date());

test("the list is checked, completed and sorted in the shop, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.goto("/courses");

  const navigation = page.getByRole("navigation", {
    name: "Navigation principale",
  });
  await expect(
    navigation.getByRole("link", { name: /^Courses\s+32 articles à acheter$/ }),
  ).toBeVisible();

  const section = (name: string) =>
    page.getByRole("region", { name: new RegExp(`^${name}`) });
  const toBuy = (store: string) =>
    page.getByRole("list", { name: `À acheter · ${store}` });
  const taken = (store: string) =>
    page.getByRole("list", { name: `Pris · ${store}` });

  // Check, then uncheck: the whole line is the target.
  await toBuy("Marché")
    .getByRole("checkbox", { name: /^Citron/ })
    .click();
  await expect(
    taken("Marché").getByRole("checkbox", { name: /^Citron/ }),
  ).toBeChecked();
  await expect(
    navigation.getByRole("link", { name: /^Courses\s+31 articles à acheter$/ }),
  ).toBeVisible();
  await taken("Marché")
    .getByRole("checkbox", { name: /^Citron/ })
    .click();
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Citron/ }),
  ).not.toBeChecked();

  // Added by hand, one after the other.
  const field = page.getByRole("textbox", { name: "Nouvel article" });
  await field.fill("Piles AAA");
  await field.press("Enter");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await expect(
    section("Sans magasin").getByRole("checkbox", { name: /^Piles AAA/ }),
  ).toContainText("Ajouté à la main");

  // Moved for this time, then put back.
  await section("Marché")
    .getByRole("button", { name: "Options pour Ail" })
    .click();
  await page
    .getByRole("dialog", { name: "Ail" })
    .getByRole("radio", { name: "Boulangerie" })
    .click();
  await expect(
    toBuy("Boulangerie").getByRole("checkbox", { name: /^Ail/ }),
  ).toContainText("Déplacé depuis Marché");
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Ail/ }),
  ).toBeVisible();

  // A store where everything is taken folds; the taken articles hide.
  await toBuy("Boulangerie")
    .getByRole("checkbox", { name: /^Pain de campagne/ })
    .click();
  await expect(
    section("Boulangerie").getByRole("button", { name: /Tout est pris · 2/ }),
  ).toHaveAttribute("aria-expanded", "false");
  await toBuy("Marché")
    .getByRole("checkbox", { name: /^Carottes/ })
    .click();
  await expect(taken("Marché")).toBeVisible();
  await page.getByRole("button", { name: "Masquer les articles pris" }).click();
  await expect(taken("Marché")).toBeHidden();

  // Everything stays on the device.
  await page.reload();
  await expect(
    section("Sans magasin").getByRole("checkbox", { name: /^Piles AAA/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Masquer les articles pris" }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(
    section("Boulangerie").getByRole("button", { name: /Tout est pris · 2/ }),
  ).toBeVisible();
});

test("an article typed by hand is deleted at once, and « Annuler » puts it back, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.goto("/courses");

  const toBuy = page.getByRole("list", { name: "À acheter · Supermarché" });
  const article = toBuy.getByRole("checkbox", { name: /^Papier toilette/ });
  await expect(article).toBeVisible();

  // No confirmation (#123).
  await press(
    page.getByRole("button", { name: "Options pour Papier toilette" }),
  );
  await press(page.getByRole("button", { name: "Supprimer l’article" }));
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
  await expect(article).toHaveCount(0);
  await expect(
    page.getByText("« Papier toilette » supprimé de la liste."),
  ).toBeVisible();

  await press(page.getByRole("button", { name: "Annuler" }));
  await expect(article).toBeVisible();
  await expect(article).not.toBeChecked();
  await expect(article).toBeFocused();

  // Kept on the device: a reload shows it.
  await page.reload();
  await expect(article).toBeVisible();
});

test("a dish without ingredient is on the list under its name while it is planned, without network", async ({
  page,
  context,
}) => {
  // In the demo week, tomorrow has a dinner and no lunch.
  const tomorrow = addDays(today, 1);
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  // Created from the meal, without any ingredient.
  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  await picker
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("tajine de poulet");
  await picker
    .getByRole("button", { name: /^Créer le plat « Tajine de poulet »/ })
    .click();
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("button", { name: "Créer et ajouter" }).click();
  // The form closes once the dish is saved, before it is added to the meal:
  // leaving the page then would cancel that write.
  await expect(form).toBeHidden();
  await expect(
    picker.getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toContainText("Déjà au déjeuner");
  await picker.getByRole("button", { name: "Fermer" }).click();

  await page.goto("/courses");
  const toBuy = (store: string) =>
    page.getByRole("list", { name: `À acheter · ${store}` });
  const taken = (store: string) =>
    page.getByRole("list", { name: `Pris · ${store}` });
  const dish = toBuy("Sans magasin").getByRole("checkbox", {
    name: /^Tajine de poulet/,
  });
  await expect(dish).toContainText(
    `Plat à prévoir · ${mealLabel(tomorrow, "lunch")}`,
  );

  // Checked, then moved for this time, like any article.
  await dish.click();
  await expect(
    taken("Sans magasin").getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toBeChecked();
  await page
    .getByRole("region", { name: /^Sans magasin/ })
    .getByRole("button", { name: "Options pour Tajine de poulet" })
    .click();
  await page
    .getByRole("dialog", { name: "Tajine de poulet" })
    .getByRole("radio", { name: "Marché", exact: true })
    .click();
  const moved = taken("Marché").getByRole("checkbox", {
    name: /^Tajine de poulet/,
  });
  await expect(moved).toContainText("Déplacé, d’habitude sans magasin");
  await page.reload();
  await expect(moved).toBeChecked();

  // Taken out of the meal, it leaves the list.
  await page.goto("/");
  await page
    .getByRole("button", { name: /Tajine de poulet/ })
    .first()
    .click();
  await page
    .getByRole("dialog", { name: "Tajine de poulet" })
    .getByRole("button", { name: "Retirer du déjeuner" })
    .click();
  await expect(
    page.getByText(/^Tajine de poulet retiré du déjeuner de/),
  ).toBeVisible();
  await page.goto("/courses");
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Citron/ }),
  ).toBeVisible();
  await expect(
    page.getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toHaveCount(0);
});

test("a dish without ingredient goes to the default store, unless put elsewhere by hand, without network", async ({
  page,
  context,
}) => {
  const tomorrow = addDays(today, 1);
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  await picker
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("tajine de poulet");
  await picker
    .getByRole("button", { name: /^Créer le plat « Tajine de poulet »/ })
    .click();
  await page
    .getByRole("dialog", { name: "Nouveau plat" })
    .getByRole("button", { name: "Créer et ajouter" })
    .click();
  // Added to the meal once the picker says so (#98).
  await expect(
    picker.getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toContainText("Déjà au déjeuner");
  await picker.getByRole("button", { name: "Fermer" }).click();

  // The default store, chosen once for the household.
  await page.goto("/courses/magasins");
  const choice = page.getByRole("radiogroup", { name: "Magasin par défaut" });
  await choice.getByRole("radio", { name: "Marché", exact: true }).click();
  await expect(
    choice.getByRole("radio", { name: "Marché", exact: true }),
  ).toBeChecked();

  await page.goto("/courses");
  const toBuy = (store: string) =>
    page.getByRole("list", { name: `À acheter · ${store}` });
  await expect(
    toBuy("Marché").getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toBeVisible();

  // Put in « Sans magasin » by hand: it stays there, whatever the default.
  await page
    .getByRole("region", { name: /^Marché/ })
    .getByRole("button", { name: "Options pour Tajine de poulet" })
    .click();
  await page
    .getByRole("dialog", { name: "Tajine de poulet" })
    .getByRole("radio", { name: "Sans magasin" })
    .click();
  const aside = toBuy("Sans magasin").getByRole("checkbox", {
    name: /^Tajine de poulet/,
  });
  await expect(aside).toContainText("Déplacé depuis Marché");

  await page.goto("/courses/magasins");
  await choice.getByRole("radio", { name: "Supermarché" }).click();
  await expect(
    choice.getByRole("radio", { name: "Supermarché" }),
  ).toBeChecked();
  await page.goto("/courses");
  await expect(aside).toContainText("Déplacé depuis Supermarché");
});

test("a dish without ingredient goes to its own store before the default one, without network (ticket #124)", async ({
  page,
  context,
}) => {
  const tomorrow = addDays(today, 1);
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  await page.goto("/courses/magasins");
  const choice = page.getByRole("radiogroup", { name: "Magasin par défaut" });
  await choice.getByRole("radio", { name: "Marché", exact: true }).click();
  await expect(
    choice.getByRole("radio", { name: "Marché", exact: true }),
  ).toBeChecked();

  // Its store, chosen in the form while it has no ingredient.
  await page.goto("/");
  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  await picker
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("pizza");
  await picker
    .getByRole("button", { name: /^Créer le plat « Pizza »/ })
    .click();
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("button", { name: "Magasin du plat : aucun" }).click();
  await page
    .getByRole("radiogroup", { name: "Magasin de Pizza" })
    .getByRole("radio", { name: "Boulangerie", exact: true })
    .click();
  await expect(
    form.getByRole("button", { name: "Magasin du plat : Boulangerie" }),
  ).toBeVisible();
  await form.getByRole("button", { name: "Créer et ajouter" }).click();
  await expect(picker.getByRole("checkbox", { name: /^Pizza/ })).toContainText(
    "Déjà au déjeuner",
  );
  await picker.getByRole("button", { name: "Fermer" }).click();

  await page.goto("/courses");
  await expect(
    page
      .getByRole("list", { name: "À acheter · Boulangerie" })
      .getByRole("checkbox", { name: /^Pizza/ }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("list", { name: "À acheter · Marché" })
      .getByRole("checkbox", { name: /^Pizza/ }),
  ).toHaveCount(0);
});
