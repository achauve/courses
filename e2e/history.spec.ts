import { expect, test } from "./fixtures";

import {
  targetMealName,
  weekTitle,
} from "../src/features/history/history-text";
import { dayAnchor } from "../src/features/week/week-text";
import { mondayOf } from "../src/lib/local-db/history";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

// The demo week starts on the day of the test: its history is three days
// and one day before, which fall in one week or two depending on the day.
const today = toCivilDate(new Date());
const weekOf = (offset: number) => {
  const monday = mondayOf(addDays(today, offset));
  const current = monday === mondayOf(today);
  return weekTitle(
    { monday, until: current ? addDays(today, -1) : addDays(monday, 6) },
    today,
  );
};

test("the past meals of the demo are shown by week", async ({ page }) => {
  await page.goto("/historique");
  await fillLocalDb(page, buildDemoData(today));

  const recent = page.getByRole("region", { name: weekOf(-1) });
  await expect(
    recent.getByRole("button", { name: "Déjeuner Omelette aux champignons" }),
  ).toBeVisible();
  await expect(
    recent.getByRole("button", {
      name: "Dîner Restes (texte libre, sans plat)",
    }),
  ).toBeVisible();
  const older = page.getByRole("region", { name: weekOf(-3) });
  await expect(
    older.getByRole("button", { name: "Dîner Quiche lorraine" }),
  ).toBeVisible();
  await expect(
    older.getByRole("button", {
      name: "Déjeuner Restaurant (texte libre, sans plat)",
    }),
  ).toBeVisible();
  // Today's meals are still to come.
  await expect(
    page.getByRole("button", { name: /Salade niçoise/ }),
  ).toHaveCount(0);
});

test("a past meal is taken up again in the week, offline", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await page.goto("/historique");
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);

  await press(page.getByRole("button", { name: "Dîner Quiche lorraine" }));
  const sheet = page.getByRole("dialog");
  await expect(sheet.getByRole("heading", { level: 2 })).toHaveText(
    /^Dîner de /,
  );
  // The fifth day of the demo week has no meal.
  const target = addDays(today, 4);
  await press(
    sheet.getByRole("button", {
      name: `Reprendre au ${targetMealName(target, "dinner")}`,
    }),
  );
  await press(
    sheet.getByRole("button", {
      name: `Ajouter au ${targetMealName(target, "dinner")}`,
    }),
  );

  await expect(
    page.getByText(`1 plat ajouté au ${targetMealName(target, "dinner")}.`),
  ).toBeVisible();
  await press(page.getByRole("button", { name: "Voir" }));

  await expect(page).toHaveURL(`/#${dayAnchor(target)}`);
  await expect(
    page
      .locator(`#${dayAnchor(target)}`)
      .getByRole("button", { name: /^Quiche lorraine/ }),
  ).toBeVisible();
});
