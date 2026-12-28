import type { Locator } from "@playwright/test";

import { expect, test, type Page } from "./fixtures";

import {
  dayDate,
  dayName,
  dayNumber,
  periodLabel,
} from "../src/features/week/week-text";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { fillLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";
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

  const strip = page.getByRole("navigation", { name: "Jours prévus" });
  if (isDesktop(page)) {
    await expect(strip).toBeHidden();
    await expect(
      page.getByText("Déjeuner", { exact: true }).first(),
    ).toBeVisible();
  } else {
    // A pill scrolls to its day, under the strip that stays at the top.
    await press(strip.getByRole("link").nth(6));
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

  await press(gratin);
  const sheet = page.getByRole("dialog", { name: "Gratin dauphinois" });
  await expect(sheet.getByText("Pommes de terre")).toBeVisible();
  await press(sheet.getByRole("button", { name: "Retirer du dîner" }));

  await expect(sheet).toBeHidden();
  await expect(
    page.getByText(/^Gratin dauphinois retiré du dîner de/),
  ).toBeVisible();
  await expect(gratin).toBeHidden();
  await expect(tonight.getByText("Rien de prévu")).toBeVisible();
  await expect(page.getByText("8 repas prévus")).toBeVisible();

  await press(page.getByRole("button", { name: "Annuler" }));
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

test("the note of a meal is written, changed, taken out and put back, without network (ticket #179)", async ({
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
  const note = tonight.getByRole("button", { name: /^Note du dîner de/ });
  const panel = page.getByRole("dialog", { name: "Note du dîner" });
  const field = panel.getByRole("textbox", { name: "Note du dîner" });
  const more = tonight.getByRole("button", { name: /^Dîner de .* : note/ });

  await press(more);
  await press(page.getByRole("menuitem", { name: "Ajouter une note" }));
  // Ready to type: the menu that closes does not take the focus back.
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(field).toBeFocused();
  await page.keyboard.type("6 personnes, invités");
  await page.keyboard.press("Enter");
  await expect(panel).toBeHidden();
  await expect(note).toContainText("6 personnes, invités");
  await expect(more).toBeFocused();

  // It stays on the device, and a touch on it opens it again.
  await page.reload();
  await press(note);
  await expect(field).toHaveValue("6 personnes, invités");
  const long = "8 personnes, dont deux enfants ; prévoir ".repeat(3).trim();
  await field.fill(long.slice(0, 120));
  await expect(panel.getByText("0 caractère restant")).toBeVisible();
  await press(panel.getByRole("button", { name: "Enregistrer", exact: true }));
  // In full, on several lines, without a sideways scroll.
  await expect(note).toContainText(long.slice(0, 120));
  expect((await note.boundingBox())!.height).toBeGreaterThan(60);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);

  await press(note);
  await press(panel.getByRole("button", { name: "Retirer la note" }));
  await expect(page.getByText(/^Note retirée du dîner de/)).toBeVisible();
  await expect(note).toBeHidden();
  await press(page.getByRole("button", { name: "Annuler" }));
  await expect(note).toBeVisible();
  await expect(page.getByText("9 repas prévus")).toBeVisible();
});

test("a meal moves to a free slot, two meals swap, and « Annuler » puts them back, without network (ticket #180)", async ({
  page,
  context,
}) => {
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(today));
  await context.setOffline(true);
  await page.reload();

  const slot = (offset: number, name: "Déjeuner" | "Dîner") =>
    page
      .getByRole("region", { name: dayTitle(offset) })
      .getByRole("region", { name });
  /** The dishes of a slot, as its rows show them. */
  const dishes = async (meal: Locator) =>
    (await meal.locator("ul").getByRole("button").allInnerTexts()).map((text) =>
      // A dish that moved waits to be sent: said on its row, not compared.
      text
        .replace("Modification en attente d’envoi", "")
        .replace(/\s+/g, " ")
        .trim(),
    );
  const tonight = slot(0, "Dîner");
  const free = slot(4, "Dîner");
  const tomorrow = slot(1, "Dîner");
  const more = tonight.getByRole("button", { name: /^Dîner de .* : note/ });
  const panel = page.getByRole("dialog", { name: /^Déplacer le dîner de/ });
  const undo = page.getByRole("button", { name: "Annuler" });
  const cell = (offset: number, rest: string) => {
    const date = addDays(today, offset);
    const name = `${dayName(date).toLowerCase()} ${dayNumber(date)}`;
    return panel.getByRole("button", { name: new RegExp(`${name}${rest}`) });
  };
  const openPanel = async () => {
    await press(more);
    await press(page.getByRole("menuitem", { name: "Déplacer le repas" }));
    // The menu that closes does not take the focus back.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(
      panel.getByRole("button", { name: /^Déjeuner de/ }).first(),
    ).toBeFocused();
  };

  await expect(tonight.locator("ul").getByRole("button")).not.toHaveCount(0);
  const evening = await dishes(tonight);
  const next = await dishes(tomorrow);

  await openPanel();
  for (const button of await panel.getByRole("button").all()) {
    // A tolerance for the rounding of the browser (ticket #202).
    expect((await button.boundingBox())!.height).toBeGreaterThan(43.9);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();
  await expect(more).toBeFocused();
  expect(await dishes(tonight)).toEqual(evening);

  await openPanel();
  const scrolled = await page.evaluate(() => window.scrollY);
  await press(cell(4, ", libre : déplacer ici").last());
  await expect(page.getByText(/^Repas déplacé au dîner de/)).toBeVisible();
  await expect(panel).toBeHidden();
  await expect(tonight.getByText("Rien de prévu")).toBeVisible();
  expect((await dishes(free)).sort()).toEqual([...evening].sort());
  await expect(more).toBeFocused();
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
  // It is on the device already.
  await page.reload();
  await expect(tonight.getByText("Rien de prévu")).toBeVisible();
  await expect(free.locator("ul").getByRole("button")).toHaveCount(
    evening.length,
  );

  // Back by the same way, then swapped with the dinner of the day after.
  await press(free.getByRole("button", { name: /^Dîner de .* : note/ }));
  await press(page.getByRole("menuitem", { name: "Déplacer le repas" }));
  await press(cell(0, ", libre : déplacer ici").last());
  await expect(free.getByText("Rien de prévu")).toBeVisible();
  await openPanel();
  await press(cell(1, " : échanger avec").first());
  await expect(
    page.getByText(/^Dîner de .* échangé avec le dîner de/),
  ).toBeVisible();
  await expect(panel).toBeHidden();
  await expect
    .poll(async () => (await dishes(tomorrow)).sort())
    .toEqual([...evening].sort());
  expect((await dishes(tonight)).sort()).toEqual([...next].sort());
  await press(undo);
  await expect
    .poll(async () => (await dishes(tonight)).sort())
    .toEqual([...evening].sort());
  expect((await dishes(tomorrow)).sort()).toEqual([...next].sort());
});

test(
  "a longer period is chosen without network, and a shorter one keeps the meals (ticket #127)",
  onlyOn("webkit", "the strip of days is on the phone only"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    // The demo meals, and those of the week after (its days only).
    const data = buildDemoData(today);
    const week2 = addDays(today, 7);
    const next = buildDemoData(week2).mealDishes.filter(
      (row) => row.date >= week2,
    );
    await fillLocalDb(page, {
      ...data,
      mealDishes: [...data.mealDishes, ...next],
    });
    await page.reload();
    await context.setOffline(true);
    await expect(
      page.getByText("9 repas prévus", { exact: true }),
    ).toBeVisible();

    await press(
      page.getByRole("button", { name: "Durée de la période : 7 jours" }),
    );
    await press(
      page
        .getByRole("dialog", { name: "Durée prévue" })
        .getByRole("radio", { name: /^14 jours/ }),
    );

    await expect(
      page.getByRole("heading", { level: 2, name: dayTitle(13) }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: dayTitle(14) }),
    ).toHaveCount(0);
    await expect(page.getByText(/^1\d repas prévus$/)).toBeVisible();
    if (!isDesktop(page)) {
      // The strip scrolls to its last day, and that day's pill leads to it.
      const strip = page.getByRole("navigation", { name: "Jours prévus" });
      await expect(strip.getByRole("link")).toHaveCount(14);
      await press(strip.getByRole("link").nth(13));
      await expect(
        page.getByRole("region", { name: dayTitle(13) }),
      ).toBeInViewport();
      await expect(strip.getByRole("link").nth(13)).toBeInViewport();
    }

    // The list covers the same days.
    await page.goto("/courses");
    await expect(
      page.getByText(periodLabel(today, addDays(today, 13))),
    ).toBeVisible();

    // Back to seven: the meals beyond are kept, and said to be.
    await page.goto("/");
    await press(
      page.getByRole("button", { name: "Durée de la période : 14 jours" }),
    );
    const seven = page
      .getByRole("dialog", { name: "Durée prévue" })
      .getByRole("radio", { name: /^7 jours/ });
    await expect(seven).toHaveAccessibleDescription(/restent enregistrés\.$/);
    await press(seven);
    await expect(
      page.getByRole("status").filter({ hasText: "restent enregistrés" }),
    ).toBeVisible();
    await expect(
      page.getByText("9 repas prévus", { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("heading", { level: 2, name: dayTitle(7) }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "Durée de la période : 7 jours" }),
    ).toBeVisible();
  },
);
