import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import type { Dataset } from "../src/lib/model/schema";

import { fillLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

// Tickets #138 and #158. The demo data is fictitious.
const today = toCivilDate(new Date());

/**
 * The demo data as the server would have sent it: synchronised rows, in the
 * order of their creation (ticket #158).
 */
function syncedDemoData(): Dataset {
  const data = buildDemoData(today);
  let version = 0;
  const synced = <Row extends { createdAt: string | null }>(row: Row) => ({
    ...row,
    createdAt: "2026-01-01T08:00:00.000Z",
    updatedAt: "2026-01-01T08:00:00.000Z",
    serverVersion: (version += 2),
    createdVersion: version - 1,
  });
  return {
    ...data,
    mealDishes: data.mealDishes.map(synced),
    shoppingItems: data.shoppingItems.map(synced),
  };
}

const section = (page: Page, name: string) =>
  page.getByRole("region", { name: new RegExp(`^(Ordre · )?${name}`) });

/** The labels of the lines of the mode « Ordonner », in their order. */
const orderOf = (page: Page, store: string) =>
  page
    .getByRole("list", { name: `Ordre · ${store}` })
    .getByRole("button", { name: /^Déplacer / })
    .evaluateAll((grips) =>
      grips.map((grip) =>
        (grip.getAttribute("aria-label") ?? "").slice("Déplacer ".length),
      ),
    );

test("an article waits « pas urgent » and the order of a store is kept, without network", async ({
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
  const supermarket = section(page, "Supermarché");

  // From the sheet: the article waits at the bottom, out of the badge.
  await press(
    supermarket.getByRole("button", { name: "Options pour Papier toilette" }),
  );
  await press(
    page
      .getByRole("dialog", { name: "Papier toilette" })
      .getByRole("button", { name: "Passer en pas urgent" }),
  );
  await expect(
    page.getByText("Papier toilette passe en pas urgent, pour cette liste."),
  ).toBeVisible();
  await expect(
    navigation.getByRole("link", { name: /^Courses\s+31 articles à acheter$/ }),
  ).toBeVisible();
  const later = supermarket.getByRole("button", { name: /^Pas urgent · 1/ });
  await expect(later).toHaveAttribute("aria-expanded", "false");
  await expect(later).toContainText("Papier toilette");

  // Unfolded, it stays so on this device.
  await press(later);
  await expect(later).toHaveAttribute("aria-expanded", "true");
  await page.reload();
  await expect(later).toHaveAttribute("aria-expanded", "true");

  // Back to buy from its line.
  await press(
    supermarket.getByRole("button", {
      name: "Remettre à acheter : Papier toilette",
    }),
  );
  await expect(later).toBeHidden();
  await expect(
    page
      .getByRole("list", { name: "À acheter · Supermarché" })
      .getByRole("checkbox", { name: /^Papier toilette/ }),
  ).toBeVisible();

  // « Ordonner »: by the menu of a grip…
  await press(
    page.getByRole("button", { name: "Ordonner les articles, Supermarché" }),
  );
  const before = await orderOf(page, "Supermarché");
  expect(before.length).toBeGreaterThan(3);
  await press(
    page
      .getByRole("list", { name: "Ordre · Supermarché" })
      .getByRole("button", { name: `Déplacer ${before[1]}`, exact: true }),
  );
  await press(page.getByRole("menuitem", { name: "Monter" }));
  await expect
    .poll(() => orderOf(page, "Supermarché"))
    .toEqual([before[1], before[0], ...before.slice(2)]);

  // …and by the keyboard: Space, End, Space.
  const grip = page
    .getByRole("list", { name: "Ordre · Supermarché" })
    .getByRole("button", { name: `Déplacer ${before[2]}`, exact: true });
  await grip.focus();
  await page.keyboard.press("Space");
  await expect(
    supermarket.getByText(`« ${before[2]} » saisi, 3e place sur`),
  ).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Space");
  await expect(supermarket.getByText(`${before[2]} posé,`)).toBeVisible();
  const ranked = [before[1], before[0], ...before.slice(3), before[2]];
  await expect.poll(() => orderOf(page, "Supermarché")).toEqual(ranked);

  await press(supermarket.getByRole("button", { name: "Terminé" }));
  await expect(page.getByText("Ordre retenu pour Supermarché.")).toBeVisible();

  // Kept for the next time: after a reload, in the order chosen.
  await page.reload();
  await press(
    page.getByRole("button", { name: "Ordonner les articles, Supermarché" }),
  );
  await expect.poll(() => orderOf(page, "Supermarché")).toEqual(ranked);
});

test(
  "the articles typed by hand come in the order they were added, the new ones at the end, without network (ticket #158)",
  onlyOn("webkit", "its rule is tested lower down; the household uses iPhones"),
  async ({ page, context }) => {
    await visitAndWaitForServiceWorker(page);
    await fillLocalDb(page, syncedDemoData());
    await context.setOffline(true);
    await page.goto("/courses");
    const noStore = section(page, "Sans magasin");
    const field = page.getByRole("combobox", { name: "Nouvel article" });
    const add = async (label: string) => {
      await field.fill(label);
      await field.press("Enter");
      await expect(
        noStore.getByRole("checkbox", { name: new RegExp(`^${label}`) }),
      ).toBeVisible();
    };
    const ordering = () =>
      press(
        page.getByRole("button", {
          name: "Ordonner les articles, Sans magasin",
        }),
      );

    // Not from A to Z: in the order they were added, after what was there.
    await add("Muscade");
    await add("Bougies");
    await add("Zestes");
    await ordering();
    const before = await orderOf(page, "Sans magasin");
    expect(before.slice(-3)).toEqual(["Muscade", "Bougies", "Zestes"]);
    expect(before.length).toBeGreaterThan(3);

    // Arranged by hand: the last one first.
    const grip = page
      .getByRole("list", { name: "Ordre · Sans magasin" })
      .getByRole("button", { name: "Déplacer Zestes", exact: true });
    await grip.focus();
    await page.keyboard.press("Space");
    await page.keyboard.press("Home");
    await page.keyboard.press("Space");
    await press(noStore.getByRole("button", { name: "Terminé" }));
    await expect(
      page.getByText("Ordre retenu pour Sans magasin."),
    ).toBeVisible();

    // A new article goes at the end; the one arranged by hand keeps its place.
    await add("Cannelle");
    await page.reload();
    await ordering();
    await expect
      .poll(() => orderOf(page, "Sans magasin"))
      .toEqual(["Zestes", ...before.slice(0, -1), "Cannelle"]);
  },
);
