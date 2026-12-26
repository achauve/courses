import type { Page } from "@playwright/test";

import { newRowDefaults, type Dataset } from "../src/lib/model/schema";
import { addDays, toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import {
  deterministicId,
  dishCategoryId,
  mealDishId,
} from "../src/lib/model/ids";

import { expect, test } from "./fixtures";
import { fillLocalDb } from "./local-db";
import { press } from "./press";

const DISHES = 400;
const DAYS = 1_100;

/** The demo data, and three years of made-up meals before today. */
function threeYears(): Dataset {
  const today = toCivilDate(new Date());
  const data = buildDemoData(today);
  const defaults = newRowDefaults();
  const ids = Array.from({ length: DISHES }, (_, index) =>
    deterministicId("screen-change", String(index)),
  );
  ids.forEach((id, index) => {
    const categoryId = data.categories[index % data.categories.length]!.id;
    data.dishes.push({
      ...data.dishes[0]!,
      id,
      name: `Plat inventé ${index}`,
    });
    data.dishCategories.push({
      ...defaults,
      id: dishCategoryId(id, categoryId),
      dishId: id,
      categoryId,
    });
  });
  for (let day = 1; day <= DAYS; day += 1) {
    const date = addDays(today, -day);
    for (const [slot, shift] of [
      ["lunch", 0],
      ["dinner", 131],
      ["dinner", 262],
    ] as const) {
      const dishId = ids[(day * 7 + shift) % DISHES]!;
      data.mealDishes.push({
        ...defaults,
        id: mealDishId(date, slot, dishId),
        date,
        slot,
        dishId,
      });
    }
  }
  return data;
}

/** What `main` shows at each frame, from the call to `framesOf`. */
async function recordFrames(page: Page) {
  await page.evaluate(() => {
    const frames: string[] = [];
    const shows = (element: Element) =>
      element instanceof HTMLElement &&
      element.offsetHeight > 0 &&
      element.textContent !== "";
    const record = () => {
      // The screens Next.js keeps are there too, hidden: only what shows.
      const header = [...document.querySelectorAll("main header")].find(shows);
      const title = header?.querySelector("h1")?.textContent ?? "(nothing)";
      const content = [...(header?.parentElement?.children ?? [])].some(
        (element) => element !== header && shows(element),
      );
      const account = [...(header?.querySelectorAll("a") ?? [])].some(
        (link) => link.getAttribute("aria-label") === "Se connecter",
      );
      const frame = `${title}${content ? "" : ", empty"}${account ? ", no account" : ""}`;
      if (frames.at(-1) !== frame) frames.push(frame);
      requestAnimationFrame(record);
    };
    record();
    Object.assign(window, { screenFrames: frames });
  });
}

const framesOf = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { screenFrames: string[] }).screenFrames,
  );

// Ticket #238: each screen read the whole database again, and showed its
// title alone meanwhile.
test("goes from one screen to the next without an empty one in between", async ({
  page,
}) => {
  // The installed application: no card about installing it.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { get: () => true }),
  );
  await page.goto("/");
  await fillLocalDb(page, threeYears());
  await expect(
    page.getByText("Salade niçoise").filter({ visible: true }).first(),
  ).toBeVisible();

  await recordFrames(page);
  const tour = [
    { tab: /^Plats/, title: "Plats" },
    { tab: /^Courses/, title: "Liste de courses" },
    { tab: /^Historique/, title: "Historique" },
    { tab: /^Menus/, title: "Menus" },
  ];
  // Twice: Next.js keeps three screens, the fourth always starts afresh.
  for (const { tab, title } of [...tour, ...tour]) {
    await press(
      page
        .getByRole("navigation", { name: "Navigation principale" })
        .getByRole("link", { name: tab })
        .filter({ visible: true }),
    );
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await expect.poll(async () => (await framesOf(page)).at(-1)).toBe(title);
  }

  const titles = tour.map(({ title }) => title);
  expect(await framesOf(page)).toEqual(["Menus", ...titles, ...titles]);
});
