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
import { onlyOn } from "./one-browser";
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

const TOUR = [
  { tab: /^Plats/, title: "Plats", path: "/plats" },
  { tab: /^Courses/, title: "Liste de courses", path: "/courses" },
  { tab: /^Historique/, title: "Historique", path: "/historique" },
  { tab: /^Menus/, title: "Menus", path: "/" },
];

const tabOf = (page: Page, name: RegExp) =>
  page
    .getByRole("navigation", { name: "Navigation principale" })
    .getByRole("link", { name })
    .filter({ visible: true });

/**
 * The screens asked for since the page opened, one entry per navigation. The
 * router replaces the entry of the history when it is asked for the screen
 * that already shows: that counts too.
 */
async function recordNavigations(page: Page) {
  await page.addInitScript(() => {
    const paths: string[] = [];
    for (const method of ["pushState", "replaceState"] as const) {
      const change = history[method];
      history[method] = function (data, unused, url) {
        if (method === "pushState" || paths.length > 0)
          paths.push(new URL(String(url), location.href).pathname);
        change.call(this, data, unused, url);
      };
    }
    Object.assign(window, { screenPaths: paths });
  });
  return () =>
    page.evaluate(
      () => (window as unknown as { screenPaths: string[] }).screenPaths,
    );
}

// Ticket #238: each screen read the whole database again, and showed its
// title alone meanwhile.
test("goes from one screen to the next without an empty one in between", async ({
  page,
}) => {
  // The installed application: no card about installing it.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "standalone", { get: () => true }),
  );
  const navigations = await recordNavigations(page);
  await page.goto("/");
  await fillLocalDb(page, threeYears());
  await expect(
    page.getByText("Salade niçoise").filter({ visible: true }).first(),
  ).toBeVisible();

  await recordFrames(page);
  // Twice: Next.js keeps three screens, the fourth always starts afresh.
  for (const { tab, title } of [...TOUR, ...TOUR]) {
    await press(tabOf(page, tab));
    await expect(
      page.getByRole("heading", { level: 1, name: title }),
    ).toBeVisible();
    await expect.poll(async () => (await framesOf(page)).at(-1)).toBe(title);
  }

  const titles = TOUR.map(({ title }) => title);
  expect(await framesOf(page)).toEqual(["Menus", ...titles, ...titles]);
  // One change of screen for each press, never two.
  const paths = TOUR.map(({ path }) => path);
  expect(await navigations()).toEqual([...paths, ...paths]);
});

// Ticket #244. The touch of Playwright lifts at once: only Chromium lets a
// test keep the finger down, which is what tells the touch from its click.
test.describe(
  "under the finger",
  onlyOn("chromium", "only its touch can stay down"),
  () => {
    test.use({ viewport: { width: 393, height: 659 }, hasTouch: true });

    /** A finger of the test, on the middle of `tab` to start with. */
    async function finger(page: Page, tab: RegExp) {
      const box = (await tabOf(page, tab).boundingBox())!;
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const touch = await page.context().newCDPSession(page);
      const send = (type: "touchStart" | "touchMove" | "touchEnd", up = 0) =>
        touch.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: type === "touchEnd" ? [] : [{ x, y: y - up }],
        });
      return {
        land: () => send("touchStart"),
        moveUp: (distance: number) => send("touchMove", distance),
        lift: () => send("touchEnd"),
      };
    }

    test("marks the tab under the finger, and opens its screen as it lifts", async ({
      page,
    }) => {
      // iOS sends the click of a tap some 50 ms after the finger lifts. Here it
      // never comes: the screen cannot be waiting for it.
      await page.addInitScript(() =>
        window.addEventListener(
          "click",
          (event) => {
            if (!event.isTrusted) return;
            event.preventDefault();
            event.stopImmediatePropagation();
          },
          true,
        ),
      );
      await page.goto("/");
      await fillLocalDb(page, threeYears());

      let current = { tab: /^Menus/, title: "Menus" };
      for (const next of TOUR) {
        const touch = await finger(page, next.tab);
        await touch.land();
        await expect(tabOf(page, next.tab)).toHaveAttribute("data-marked");
        await expect(tabOf(page, current.tab)).not.toHaveAttribute(
          "data-marked",
        );
        // The screen waits for the finger: it can still be taken back.
        await expect(tabOf(page, current.tab)).toHaveAttribute(
          "aria-current",
          "page",
        );
        await expect(
          page.getByRole("heading", { level: 1, name: current.title }),
        ).toBeVisible();

        await touch.lift();
        await expect(
          page.getByRole("heading", { level: 1, name: next.title }),
        ).toBeVisible();
        await expect(tabOf(page, next.tab)).toHaveAttribute(
          "aria-current",
          "page",
        );
        current = next;
      }
    });

    test("opens the screen once, late click included", async ({ page }) => {
      const navigations = await recordNavigations(page);
      // Each click comes once the screen shows, as it can on iOS. Chromium sends
      // it at once, and the router makes one of two navigations that close.
      await page.addInitScript((delay) => {
        window.addEventListener(
          "click",
          (event) => {
            if (!event.isTrusted) return;
            event.preventDefault();
            event.stopImmediatePropagation();
            const target = event.target as Element;
            setTimeout(() => {
              target.dispatchEvent(
                new MouseEvent("click", { bubbles: true, cancelable: true }),
              );
              document.documentElement.dataset.lateClicks = String(
                Number(document.documentElement.dataset.lateClicks ?? 0) + 1,
              );
            }, delay);
          },
          true,
        );
      }, 300);
      await page.goto("/");
      await fillLocalDb(page, threeYears());

      for (const [index, { tab, title }] of TOUR.entries()) {
        const touch = await finger(page, tab);
        await touch.land();
        await touch.lift();
        await expect(
          page.getByRole("heading", { level: 1, name: title }),
        ).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute(
          "data-late-clicks",
          String(index + 1),
        );
      }

      expect(await navigations()).toEqual(TOUR.map(({ path }) => path));
    });

    test("scrolls, and stays on the screen, when the finger slides from a tab", async ({
      page,
    }) => {
      const navigations = await recordNavigations(page);
      await page.goto("/");
      await fillLocalDb(page, threeYears());
      await expect(
        page.getByText("Salade niçoise").filter({ visible: true }).first(),
      ).toBeVisible();

      const touch = await finger(page, /^Plats/);
      await touch.land();
      for (const distance of [40, 120, 200, 300]) await touch.moveUp(distance);
      await expect
        .poll(() => page.evaluate(() => window.scrollY))
        .toBeGreaterThan(100);
      await expect(tabOf(page, /^Menus/)).toHaveAttribute("data-marked");
      await expect(tabOf(page, /^Plats/)).not.toHaveAttribute("data-marked");
      await touch.lift();

      expect(await navigations()).toEqual([]);
    });

    test("keeps the tabs out of reach while a form is open", async ({
      page,
    }) => {
      await page.goto("/plats");
      await fillLocalDb(page, buildDemoData(toCivilDate(new Date())));
      await page.getByRole("button", { name: "Nouveau plat" }).tap();
      await page.getByLabel("Nom", { exact: true }).fill("Plat inventé");

      const reached = () =>
        page.evaluate(() => {
          const bar = document.querySelector("nav.fixed")!;
          return [...bar.querySelectorAll("a")].filter((link) => {
            const { x, y, width, height } = link.getBoundingClientRect();
            return bar.contains(
              document.elementFromPoint(x + width / 2, y + height / 2),
            );
          }).length;
        });
      expect(await reached()).toBe(0);

      // Nor while the application asks whether to leave the changes.
      await page.getByRole("button", { name: "Fermer sans enregistrer" }).tap();
      await expect(page.getByText("Quitter sans enregistrer ?")).toBeVisible();
      expect(await reached()).toBe(0);
    });
  },
);
