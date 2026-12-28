import { expect, test } from "./fixtures";

import { targetMealName } from "../src/features/history/history-text";
import { dayAnchor } from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const today = toCivilDate(new Date());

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
