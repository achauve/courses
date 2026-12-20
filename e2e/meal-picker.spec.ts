import { expect, test } from "@playwright/test";

import { addDishLabel, dayDate, dayName } from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { visitAndWaitForServiceWorker } from "./service-worker";

const today = toCivilDate(new Date());
// In the demo week, tomorrow has a dinner and no lunch.
const tomorrow = addDays(today, 1);

test("dishes are added to an empty meal, one of them created, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  const lunch = page
    .getByRole("region", { name: `${dayName(tomorrow)} ${dayDate(tomorrow)}` })
    .getByRole("region", { name: "Déjeuner" });
  await expect(lunch.getByText("Rien de prévu")).toBeVisible();

  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  await picker.getByRole("checkbox", { name: /^Ratatouille/ }).click();
  await picker.getByRole("checkbox", { name: /^Taboulé/ }).click();
  await picker.getByRole("button", { name: "Ajouter 2 plats" }).click();
  await expect(picker).toBeHidden();
  await expect(
    lunch.getByRole("button", { name: /Ratatouille/ }),
  ).toBeVisible();
  await expect(lunch.getByRole("button", { name: /Taboulé/ })).toBeVisible();

  // A dish that does not exist yet, created from the panel.
  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  await picker
    .getByRole("searchbox", { name: "Rechercher un plat" })
    .fill("tajine de poulet");
  await picker
    .getByRole("button", { name: /^Créer le plat « Tajine de poulet »/ })
    .click();
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("button", { name: "Créer et ajouter" }).click();
  await expect(form).toBeHidden();
  await expect(
    picker.getByRole("checkbox", { name: /^Tajine de poulet/ }),
  ).toContainText("Déjà au déjeuner");
  await picker.getByRole("button", { name: "Fermer" }).click();

  // Everything stays on the device.
  await page.reload();
  await expect(lunch.getByRole("listitem")).toHaveCount(3);
  await expect(
    lunch.getByRole("button", { name: /Tajine de poulet/ }),
  ).toBeVisible();
});

test("a free text is noted in a meal, changed and taken out, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  const lunch = page
    .getByRole("region", { name: `${dayName(tomorrow)} ${dayDate(tomorrow)}` })
    .getByRole("region", { name: "Déjeuner" });
  await page
    .getByRole("button", { name: addDishLabel(tomorrow, "lunch") })
    .click();
  const picker = page.getByRole("dialog", { name: "Ajouter au déjeuner" });
  const search = picker.getByRole("searchbox", { name: "Rechercher un plat" });
  await search.fill("tabou");
  await picker.getByRole("checkbox", { name: /^Taboulé/ }).click();
  // The demo history has a « Restaurant » three days ago.
  await search.fill("restau");
  await expect(
    picker
      .getByRole("list", { name: "Textes libres déjà notés" })
      .getByRole("checkbox", { name: /^Restaurant/ }),
  ).toContainText("Déjà noté, sans plat");
  await search.fill("chez les parents");
  await picker
    .getByRole("checkbox", { name: /^Noter « chez les parents » tel quel/ })
    .click();
  await picker
    .getByRole("button", { name: "Ajouter 1 plat et 1 texte libre" })
    .click();
  await expect(picker).toBeHidden();

  const note = lunch.getByRole("button", {
    name: /^chez les parents \(texte libre, sans plat\)/,
  });
  await expect(note).toHaveAttribute("aria-haspopup", "menu");
  await expect(lunch.getByRole("button", { name: /Taboulé/ })).toBeVisible();

  await note.click();
  await page.getByRole("menuitem", { name: "Modifier le texte" }).click();
  const field = lunch.getByRole("textbox", {
    name: "Modifier le texte libre « chez les parents »",
  });
  await field.fill("Chez les parents de Camille");
  await field.press("Enter");
  const renamed = lunch.getByRole("button", {
    name: /^Chez les parents de Camille \(texte libre/,
  });
  await expect(renamed).toBeFocused();

  await renamed.click();
  await page.getByRole("menuitem", { name: "Retirer du déjeuner" }).click();
  await expect(
    page.getByText(/^« Chez les parents de Camille » retiré du déjeuner/),
  ).toBeVisible();
  await expect(renamed).toBeHidden();
  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(renamed).toBeVisible();

  // Everything stays on the device.
  await page.reload();
  await expect(lunch.getByRole("listitem")).toHaveCount(2);
  await expect(renamed).toBeVisible();
});
