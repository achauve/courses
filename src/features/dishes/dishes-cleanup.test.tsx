import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeDeviceSetting } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { DISHES_VIEW_SETTING, DishesScreen } from "./dishes-screen";

// The demo week starts today. Every demo dish has categories and ingredients;
// only « Mousse au chocolat » is in no meal.
const today = toCivilDate(new Date());

/**
 * The demo notebook, with two dishes typed in a hurry: no category, no
 * ingredient, no meal, and a name close to a demo dish.
 */
function notebookToClean(): Dataset {
  const data = buildDemoData(today);
  const model = data.dishes[0]!;
  for (const name of ["Gratin dauphinois de mamie", "Taboulés"]) {
    data.dishes.push({ ...model, id: newId(), name });
  }
  return data;
}

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

async function renderScreen({
  desktop = true,
  table = true,
  data = notebookToClean(),
}: { desktop?: boolean; table?: boolean; data?: Dataset } = {}) {
  stubScreenWidth(desktop ? 1280 : 390);
  await seedLocalDb(db, data);
  if (table) await storeDeviceSetting(db, DISHES_VIEW_SETTING, "table");
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  return user;
}

const cleanupRow = () => screen.findByRole("group", { name: "À nettoyer" });
const filter = (name: string) =>
  screen.getByRole("button", { name: new RegExp(`^${name} : `) });

/** The names of the rows of dishes, in the order of the table. */
async function names(): Promise<string[]> {
  const grid = await screen.findByRole("grid", { name: "Plats" });
  return within(grid)
    .getAllByRole("rowheader")
    .filter((cell) => cell.closest("tr")!.querySelector("[data-cell]"))
    .map((cell) => cell.textContent ?? "");
}

/** « 2 plats sur 13 · … », among the other live regions of the screen. */
const resultLine = () =>
  screen
    .queryAllByRole("status")
    .find((element) => / sur \d+/.test(element.textContent ?? "")) ?? null;

describe("the cleanup filters of the table", () => {
  it("make a third row of filters, each with its number of dishes", async () => {
    await renderScreen();
    const row = await cleanupRow();
    expect(
      within(row)
        .getAllByRole("button")
        .map((button) => button.getAttribute("aria-label")),
    ).toEqual([
      "Sans catégorie : 2 plats",
      "Sans ingrédient : 2 plats",
      "Jamais planifié : 3 plats",
      "Noms proches : 4 plats",
    ]);
    for (const button of within(row).getAllByRole("button")) {
      expect(button).toHaveAttribute("aria-pressed", "false");
    }
  });

  it("do not exist in the list", async () => {
    await renderScreen({ table: false });
    expect(
      await screen.findByRole("button", { name: "Tableau" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "À nettoyer" })).toBeNull();
  });

  it("do not show below 1024 px, even with the table chosen", async () => {
    await renderScreen({ desktop: false });
    expect(await screen.findByRole("list")).toBeInTheDocument();
    expect(screen.queryByRole("group", { name: "À nettoyer" })).toBeNull();
  });

  it("narrow the table to one filter at a time, recalled on the result line", async () => {
    const user = await renderScreen();
    await cleanupRow();

    await user.click(filter("Sans catégorie"));
    expect(filter("Sans catégorie")).toHaveAttribute("aria-pressed", "true");
    expect(await names()).toEqual(["Gratin dauphinois de mamie", "Taboulés"]);
    expect(resultLine()).toHaveTextContent("2 plats sur 13 · Sans catégorie");

    await user.click(filter("Jamais planifié"));
    expect(filter("Sans catégorie")).toHaveAttribute("aria-pressed", "false");
    expect(filter("Jamais planifié")).toHaveAttribute("aria-pressed", "true");
    expect(await names()).toEqual([
      "Gratin dauphinois de mamie",
      "Mousse au chocolat",
      "Taboulés",
    ]);

    // A second press takes it off.
    await user.click(filter("Jamais planifié"));
    expect(await names()).toHaveLength(13);
    expect(resultLine()).toBeNull();
  });

  it("count and filter among what the search and the other filters leave", async () => {
    const user = await renderScreen();
    await cleanupRow();

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
      "gratin",
    );
    expect(filter("Sans catégorie")).toHaveAccessibleName(/ : 1 plat$/);
    expect(filter("Jamais planifié")).toHaveAccessibleName(/ : 1 plat$/);
    expect(filter("Noms proches")).toHaveAccessibleName(/ : 2 plats$/);

    await user.click(filter("Sans ingrédient"));
    expect(await names()).toEqual(["Gratin dauphinois de mamie"]);
    expect(resultLine()).toHaveTextContent("1 plat sur 13 · Sans ingrédient");

    // « Tout afficher » takes off the search and the cleanup filter.
    await user.click(screen.getByRole("button", { name: "Tout afficher" }));
    expect(filter("Sans ingrédient")).toHaveAttribute("aria-pressed", "false");
    expect(await names()).toHaveLength(13);
  });

  it("« Noms proches » shows the dishes in groups, under a title, without sort", async () => {
    const user = await renderScreen();
    await cleanupRow();

    await user.click(filter("Noms proches"));
    expect(await names()).toEqual([
      "Gratin dauphinois",
      "Gratin dauphinois de mamie",
      "Taboulé",
      "Taboulés",
    ]);
    const grid = screen.getByRole("grid", { name: "Plats" });
    expect(
      within(grid)
        .getAllByRole("rowheader", { name: /^Noms proches de/ })
        .map((cell) => cell.textContent),
    ).toEqual([
      "Noms proches de « Gratin dauphinois »",
      "Noms proches de « Taboulé »",
    ]);
    // Six rows of dishes and titles, after the header row.
    expect(grid).toHaveAttribute("aria-rowcount", "7");
    expect(
      within(grid).queryByRole("button", { name: /^Nom/ }),
    ).not.toBeInTheDocument();
    expect(
      within(grid).getByRole("columnheader", { name: "Nom" }),
    ).not.toHaveAttribute("aria-sort");
    expect(resultLine()).toHaveTextContent("4 plats sur 13 · Noms proches");
  });

  it("say when there is nothing to clean, and show all the dishes again", async () => {
    const user = await renderScreen({ data: buildDemoData(today) });
    await cleanupRow();

    await user.click(filter("Sans catégorie"));
    expect(
      screen.getByRole("heading", { name: "Rien à nettoyer" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Tous vos plats ont au moins une catégorie."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Voir tous les plats" }),
    );
    expect(filter("Sans catégorie")).toHaveAttribute("aria-pressed", "false");
    expect(await names()).toHaveLength(11);
  });

  it("speak of the dishes found when a search narrows them", async () => {
    const user = await renderScreen();
    await cleanupRow();

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
      "curry",
    );
    await user.click(filter("Noms proches"));
    expect(
      screen.getByText("Aucun des plats trouvés n’a un nom proche d’un autre."),
    ).toBeInTheDocument();
  });

  it("go off when coming back to the list", async () => {
    const user = await renderScreen();
    await cleanupRow();
    await user.click(filter("Sans catégorie"));

    await user.click(screen.getByRole("button", { name: "Liste" }));
    expect(screen.queryByRole("group", { name: "À nettoyer" })).toBeNull();
    expect(await screen.findByRole("list")).toBeInTheDocument();
    expect(resultLine()).toBeNull();

    await user.click(screen.getByRole("button", { name: "Tableau" }));
    await cleanupRow();
    expect(filter("Sans catégorie")).toHaveAttribute("aria-pressed", "false");
    expect(await names()).toHaveLength(13);
  });
});
