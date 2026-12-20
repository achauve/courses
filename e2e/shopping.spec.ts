import { expect, test } from "@playwright/test";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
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
