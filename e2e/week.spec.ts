import { expect, test, type Page } from "@playwright/test";

import { dayDate, dayName } from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { visitAndWaitForServiceWorker } from "./service-worker";

// The demo week starts on the day of the test, like the week view.
const today = toCivilDate(new Date());
const dayTitle = (offset: number) => {
  const date = addDays(today, offset);
  return `${dayName(date)} ${dayDate(date)}`;
};

const isDesktop = (page: Page) => page.viewportSize()!.width >= 1024;

test("the demo week is shown from today", async ({ page }) => {
  await page.goto("/");
  await fillLocalDb(page, buildDemoData(today));

  // Seven days from today, the eighth is not shown.
  for (let offset = 0; offset < 7; offset += 1) {
    await expect(
      page.getByRole("heading", { level: 2, name: dayTitle(offset) }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("heading", { level: 2, name: dayTitle(7) }),
  ).toHaveCount(0);
  await expect(page.getByText("9 repas prévus")).toBeVisible();

  const first = page.getByRole("region", { name: dayTitle(0) });
  await expect(first.getByText("Aujourd’hui")).toBeVisible();
  await expect(
    page.getByRole("region", { name: dayTitle(1) }).getByText("Demain"),
  ).toBeVisible();
  // The fifth day has no meal: its two meals say so.
  await expect(
    page.getByRole("region", { name: dayTitle(4) }).getByText("Rien de prévu"),
  ).toHaveCount(2);

  const strip = page.getByRole("navigation", { name: "Jours de la semaine" });
  if (isDesktop(page)) {
    await expect(strip).toBeHidden();
    await expect(
      page.getByText("Déjeuner", { exact: true }).first(),
    ).toBeVisible();
  } else {
    // A pill scrolls to its day, under the strip that stays at the top.
    await strip.getByRole("link").nth(6).click();
    await expect(
      page.getByRole("region", { name: dayTitle(6) }),
    ).toBeInViewport();
    await expect(strip).toBeInViewport();
  }
});

test("a dish is taken out of a meal and put back, without network", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  const tonight = page
    .getByRole("region", { name: dayTitle(0) })
    .getByRole("region", { name: "Dîner" });
  const gratin = tonight.getByRole("button", { name: /Gratin dauphinois/ });

  await gratin.click();
  const sheet = page.getByRole("dialog", { name: "Gratin dauphinois" });
  await expect(sheet.getByText("Pommes de terre")).toBeVisible();
  await sheet.getByRole("button", { name: "Retirer du dîner" }).click();

  await expect(sheet).toBeHidden();
  await expect(
    page.getByText(/^Gratin dauphinois retiré du dîner de/),
  ).toBeVisible();
  await expect(gratin).toBeHidden();
  await expect(tonight.getByText("Rien de prévu")).toBeVisible();
  await expect(page.getByText("8 repas prévus")).toBeVisible();

  await page.getByRole("button", { name: "Annuler" }).click();
  await expect(gratin).toBeVisible();
  await expect(page.getByText("9 repas prévus")).toBeVisible();

  // Taken out again, by keyboard this time: the change stays on the device.
  await gratin.focus();
  await page.keyboard.press("Enter");
  await sheet.getByRole("button", { name: "Retirer du dîner" }).press("Enter");
  await expect(page.getByRole("button", { name: "Annuler" })).toBeFocused();
  await page.reload();
  await expect(page.getByText("8 repas prévus")).toBeVisible();
  await expect(gratin).toBeHidden();
  await expect(
    page.locator("[data-pending-changes]").first(),
  ).not.toHaveAttribute("data-pending-changes", "0");
});
