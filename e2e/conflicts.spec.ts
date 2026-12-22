import { expect, test, type Page } from "./fixtures";

import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import { newId } from "../src/lib/model/ids";

import { fillLocalDb } from "./local-db";
import { press } from "./press";

const today = toCivilDate(new Date());

/** The demo data, with one of its dishes renamed on another device. */
function withConflict() {
  const data = buildDemoData(today);
  const dish = data.dishes.find((row) => row.name === "Gratin dauphinois")!;
  data.dishes.push({
    ...dish,
    id: newId(),
    name: "Gratin de mamie",
    conflictOf: dish.id,
    conflictKind: "edit",
    conflictBy: newId(),
    conflictAt: "2026-12-18T18:42:00.000Z",
  });
  return data;
}

// The counter shows in the sidebar or in the page header, by viewport.
const counter = (page: Page) =>
  page
    .getByRole("link", { name: /1 conflit à trier/ })
    .filter({ visible: true });

test("the counter leads to the conflicts, and goes once they are sorted", async ({
  page,
}) => {
  await page.goto("/plats");
  await fillLocalDb(page, withConflict());

  await press(counter(page));
  await expect(page).toHaveURL("/conflits");
  await expect(
    page.getByRole("heading", { level: 1, name: "Conflits à trier" }),
  ).toBeVisible();
  await expect(counter(page)).toHaveAttribute("aria-current", "page");

  const card = page.getByRole("listitem", { name: "Gratin dauphinois" });
  await expect(
    card.getByRole("group", { name: "Version mise de côté" }),
  ).toContainText(
    "Le nom seul : ingrédients et repas restent sur l’autre version",
  );
  await press(card.getByRole("button", { name: "Garder ce nom" }));

  // The counter goes at once; the choice is written once « Annuler » goes.
  await expect(
    page.getByText("« Gratin de mamie » gardé, le doublon est supprimé."),
  ).toBeVisible();
  await expect(counter(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Aucun conflit à trier" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Annuler" }).focus();
  await page.keyboard.press("Escape");

  await expect(page.getByRole("status").getByText(/gardé/)).toHaveCount(0);
  // The choice is written: the card does not come back, even for an instant.
  await expect(card).toHaveCount(0);
  await expect(counter(page)).toHaveCount(0);

  await press(
    page
      .getByRole("navigation", { name: "Navigation principale" })
      .getByRole("link", { name: "Plats", exact: true }),
  );
  await expect(page).toHaveURL("/plats");
  // The list follows the database: once the choice is written, one dish of
  // that name, without its copy in conflict. Roles leave out the screens
  // kept hidden by the navigation.
  // A dish of the list (« Modifier <plat> ») on a phone, its row of the
  // table from 1024 px.
  const dish = (name: string) =>
    page
      .getByRole("button", { name: `Modifier ${name}`, exact: true })
      .or(
        page
          .getByRole("grid", { name: "Plats" })
          .getByRole("rowheader", { name: new RegExp(`^${name}`) }),
      );
  await expect(dish("Gratin dauphinois")).toHaveCount(0);
  await expect(dish("Gratin de mamie")).toHaveCount(1);
  await expect(dish("Gratin de mamie")).not.toContainText("Conflit");
  await expect(counter(page)).toHaveCount(0);
});
