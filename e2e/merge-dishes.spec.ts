import { expect, test } from "./fixtures";

import { dayDate, dayName } from "../src/features/week/week-text";
import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/** Two dishes that are the same one (ticket #275), merged without network. */
const today = toCivilDate(new Date());

test("a dish is merged into another, offline", async ({ page, context }) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.goto("/plats");

  // From the bar of the table on a computer, from the form on a phone.
  const table = page.viewportSize()!.width >= 1024;
  if (table) {
    for (const name of ["Gratin dauphinois", "Quiche lorraine"]) {
      await press(page.getByRole("checkbox", { name: `Sélectionner ${name}` }));
    }
    await press(page.getByRole("button", { name: "Fusionner" }));
  } else {
    await press(
      page.getByRole("button", { name: "Modifier Gratin dauphinois" }),
    );
    await press(
      page.getByRole("button", { name: "Fusionner avec un autre plat" }),
    );
    await press(
      page
        .getByRole("dialog", { name: /avec…$/ })
        .getByRole("button", { name: /^Quiche lorraine/ }),
    );
  }

  await press(page.getByRole("button", { name: /^Garder .*Quiche/ }));
  await press(
    page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Fusionner", exact: true }),
  );
  await expect(page.getByText(/ fusionné dans /)).toBeVisible();
  await expect(
    table
      ? page.getByRole("rowheader", { name: "Gratin dauphinois" })
      : page.getByRole("button", { name: "Modifier Gratin dauphinois" }),
  ).toHaveCount(0);

  // The meal of tonight has the dish kept.
  const tonight = page
    .getByRole("region", { name: `${dayName(today)} ${dayDate(today)}` })
    .getByRole("region", { name: "Dîner" });
  await page.goto("/");
  await expect(tonight).toContainText("Quiche lorraine");
  await expect(tonight).not.toContainText("Gratin dauphinois");
});

test("« Annuler » brings back the dish and its meals", async ({ page }) => {
  await page.goto("/");
  await fillLocalDb(page, buildDemoData(today));
  await page.goto("/plats");
  const table = page.viewportSize()!.width >= 1024;
  if (table) {
    await press(
      page.getByRole("checkbox", { name: "Sélectionner Gratin dauphinois" }),
    );
    await press(page.getByRole("button", { name: "Fusionner" }));
  } else {
    await press(
      page.getByRole("button", { name: "Modifier Gratin dauphinois" }),
    );
    await press(
      page.getByRole("button", { name: "Fusionner avec un autre plat" }),
    );
  }
  await press(
    page
      .getByRole("dialog", { name: /avec…$/ })
      .getByRole("button", { name: /^Taboulé/ }),
  );
  await press(page.getByRole("button", { name: /^Garder .*Taboulé/ }));
  await press(
    page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Fusionner", exact: true }),
  );
  await expect(page.getByText(/ fusionné dans /)).toBeVisible();
  await press(page.getByRole("button", { name: "Annuler" }));

  await expect(
    table
      ? page.getByRole("rowheader", { name: "Gratin dauphinois" })
      : page.getByRole("button", { name: "Modifier Gratin dauphinois" }),
  ).toBeVisible();
  await page.goto("/");
  await expect(
    page
      .getByRole("region", { name: `${dayName(today)} ${dayDate(today)}` })
      .getByRole("region", { name: "Dîner" }),
  ).toContainText("Gratin dauphinois");
});
