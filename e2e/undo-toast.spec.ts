import { expect, test, type Page } from "./fixtures";

import { dayDate, dayName } from "../src/features/week/week-text";
import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";

/** The message with « Annuler », on a phone (ticket #187). */
const today = toCivilDate(new Date());

async function takeOutOfDinner(page: Page) {
  const tonight = page
    .getByRole("region", { name: `${dayName(today)} ${dayDate(today)}` })
    .getByRole("region", { name: "Dîner" });
  const dish = tonight.getByRole("button", { name: /Gratin dauphinois/ });
  await press(dish);
  await press(
    page
      .getByRole("dialog", { name: "Gratin dauphinois" })
      .getByRole("button", { name: "Retirer du dîner" }),
  );
  const message = page.getByText(/^Gratin dauphinois retiré du dîner de/);
  await expect(message).toBeVisible();
  return { dish, message };
}

test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await fillLocalDb(page, buildDemoData(today));
});

test(
  "the message goes by itself, though it took the focus",
  onlyOn("webkit", "phones only"),
  async ({ page }) => {
    const { dish, message } = await takeOutOfDinner(page);
    await expect(page.getByRole("button", { name: "Annuler" })).toBeFocused();

    // Five seconds, and some room for a slow machine.
    await expect(message).toBeHidden({ timeout: 8000 });
    await expect(dish).toBeHidden();
  },
);

test(
  "a press on the message closes it, without undoing",
  onlyOn("webkit", "phones only"),
  async ({ page }) => {
    const { dish, message } = await takeOutOfDinner(page);

    await press(message);

    // At once: well before the message goes by itself.
    await expect(message).toBeHidden({ timeout: 2000 });
    await expect(dish).toBeHidden();
  },
);
