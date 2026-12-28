import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { listPendingMutations } from "@/lib/local-db/mutations";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { addDays, toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import type { Dataset } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { mealDayLabel } from "./dish-text";
import { DishesScreen } from "./dishes-screen";

// The demo week starts today.
const today = toCivilDate(new Date());
const demo = () => buildDemoData(today);

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

type RenderOptions = { width?: number; data?: Dataset };

/** The screen, 1280 px wide unless said; `resize` changes the width. */
async function renderScreen({
  width = 1280,
  data = demo(),
}: RenderOptions = {}) {
  const resize = stubScreenWidth(width);
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  return Object.assign(user, {
    resize: (next: number) => act(() => resize(next)),
  });
}

const grid = () => screen.findByRole("grid", { name: "Plats" });

/** The cells of a row, in their order: its check box first. */
const cellsOf = (row: HTMLElement) => [...row.children] as HTMLElement[];

/** The cells of each row of dishes, as read, without their check box. */
async function table(): Promise<string[][]> {
  const rows = within(await grid())
    .getAllByRole("row")
    .slice(1);
  return rows.map((row) =>
    cellsOf(row)
      .slice(1)
      .map((cell) => cell.textContent ?? ""),
  );
}
const names = async () => (await table()).map((cells) => cells[0]);

const header = (name: string) =>
  screen.getByRole("columnheader", { name: new RegExp(`^${name}`) });
const sortButton = (name: string) => within(header(name)).getByRole("button");

/** The cell of a dish under a column, by the name of the column. */
async function cell(dish: string, column: string) {
  const headers = within(await grid())
    .getAllByRole("columnheader")
    .map((th) => th.textContent);
  const row = screen.getByRole("rowheader", { name: dish }).closest("tr")!;
  return cellsOf(row)[headers.indexOf(column)]!;
}

describe("the view, by the width of the window", () => {
  it("shows the table from 1024 px, with no switch", async () => {
    await renderScreen({ width: 1024 });

    expect(await grid()).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Plats" })).toBeNull();
    expect(screen.queryByRole("group", { name: "Affichage des plats" })).toBe(
      null,
    );
  });

  it("shows the list below 1024 px, with no switch", async () => {
    await renderScreen({ width: 1023 });

    expect(
      await screen.findByRole("list", { name: "Plats" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.queryByRole("group", { name: "Affichage des plats" })).toBe(
      null,
    );
  });

  it("changes live, keeping the search and the filters, not the selection", async () => {
    const user = await renderScreen();
    await user.type(
      await screen.findByRole("searchbox", { name: "Rechercher un plat" }),
      "a",
    );
    await user.click(screen.getByRole("button", { name: "Plats" }));
    await user.click(
      await screen.findByRole("checkbox", { name: "Sélectionner Ratatouille" }),
    );
    expect(
      screen.getByRole("group", { name: /^Actions sur/ }),
    ).toBeInTheDocument();

    await user.resize(900);
    expect(
      await screen.findByRole("list", { name: "Plats" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();
    expect(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
    ).toHaveValue("a");
    expect(screen.getByRole("button", { name: "Plats" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    // No action on dishes out of sight: the selection is gone, with its bar.
    expect(screen.queryByRole("group", { name: /^Actions sur/ })).toBeNull();

    await user.resize(1280);
    expect(await grid()).toBeInTheDocument();
    expect(
      screen.getByRole("checkbox", { name: "Sélectionner Ratatouille" }),
    ).not.toBeChecked();
  });

  it("drops a cell being edited when the table goes, writing nothing", async () => {
    const user = await renderScreen();
    const before = (await listPendingMutations(db)).length;
    await user.click(
      await screen.findByRole("rowheader", { name: "Ratatouille" }),
    );
    await user.keyboard(" niçoise");

    await user.resize(900);
    expect(
      await screen.findByRole("button", { name: "Modifier Ratatouille" }),
    ).toBeInTheDocument();
    expect((await listPendingMutations(db)).length).toBe(before);
  });

  it("keeps the form open, and what is typed in it, when the width changes", async () => {
    const user = await renderScreen();
    await user.click(await cell("Ratatouille", "Ingrédients"));
    const name = within(
      await screen.findByRole("dialog", { name: "Modifier le plat" }),
    ).getByRole("textbox", { name: "Nom" });
    await user.type(name, " niçoise");

    await user.resize(900);
    expect(
      await screen.findByRole("list", { name: "Plats" }),
    ).toBeInTheDocument();
    expect(
      within(
        screen.getByRole("dialog", { name: "Modifier le plat" }),
      ).getByRole("textbox", { name: "Nom" }),
    ).toHaveValue("Ratatouille niçoise");
  });
});

describe("the table of dishes", () => {
  it("shows the seven columns, one row per dish, sorted by name", async () => {
    await renderScreen();

    const view = await grid();
    expect(view).toHaveAttribute("aria-rowcount", "12");
    expect(
      within(view)
        .getAllByRole("columnheader")
        .map((th) => th.textContent),
    ).toEqual([
      // The column of check boxes (ticket #107).
      "",
      "Nom",
      "Type",
      "Catégories",
      "Ingrédients",
      "Recette",
      "Repas",
      "Dernier",
    ]);
    expect(header("Nom")).toHaveAttribute("aria-sort", "ascending");
    expect(await names()).toEqual([
      "Curry de lentilles",
      "Gratin dauphinois",
      "Mousse au chocolat",
      "Omelette aux champignons",
      "Pâtes à la carbonara",
      "Poulet rôti et légumes",
      "Quiche lorraine",
      "Ratatouille",
      "Salade niçoise",
      "Soupe de potiron",
      "Taboulé",
    ]);

    const rows = await table();
    // Eaten three days ago, and planned again in two days.
    expect(rows[6]).toEqual([
      "Quiche lorraine",
      "Plat",
      "Au four",
      "4",
      "—Aucun lienAjouter un lien",
      "2",
      mealDayLabel(addDays(today, -3), today),
    ]);
    // Never eaten yet: the day it is planned, behind a calendar.
    expect(rows[8]![6]).toBe(`Prévu le ${mealDayLabel(today, today)}`);
    // In no meal at all.
    expect(rows[2]!.slice(1)).toEqual([
      "Dessert",
      "Froid",
      "2",
      "—Aucun lienAjouter un lien",
      "0",
      "Jamais",
    ]);
    // Repas and Dernier are computed: read only.
    expect(await cell("Mousse au chocolat", "Repas")).toHaveAttribute(
      "aria-readonly",
      "true",
    );
    expect(await cell("Mousse au chocolat", "Dernier")).toHaveAttribute(
      "aria-readonly",
      "true",
    );
  });

  it("shows the site of the recipe, which opens the link", async () => {
    const data = demo();
    data.dishes.find((dish) => dish.name === "Ratatouille")!.recipeUrl =
      "https://www.cuisine.example/ratatouille";
    await renderScreen({ data });

    const recipe = await cell("Ratatouille", "Recette");
    const link = within(recipe).getByRole("link", {
      name: "Recette sur cuisine.example, dans un nouvel onglet",
    });
    expect(link).toHaveAttribute(
      "href",
      "https://www.cuisine.example/ratatouille",
    );
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows the store of a dish without ingredient in its Ingredients cell (ticket #124)", async () => {
    const data = demo();
    const ratatouille = data.dishes.find(
      (dish) => dish.name === "Ratatouille",
    )!;
    data.dishIngredients = data.dishIngredients.filter(
      (line) => line.dishId !== ratatouille.id,
    );
    ratatouille.defaultStoreId = data.stores.find(
      (store) => store.label === "Marché",
    )!.id;
    await renderScreen({ data });

    const ingredients = await cell("Ratatouille", "Ingrédients");
    // The name of the store, said as « Aucun ingrédient · Marché ».
    expect(ingredients).toHaveTextContent("Aucun ingrédient · Marché");
    expect(
      within(ingredients).getByTitle("Aucun ingrédient · Marché"),
    ).toHaveTextContent("Aucun ingrédient · Marché");
  });

  it("sorts on each column, a second click the other way round", async () => {
    const user = await renderScreen();
    await grid();

    await user.click(sortButton("Nom"));
    expect(header("Nom")).toHaveAttribute("aria-sort", "descending");
    expect((await names())[0]).toBe("Taboulé");

    await user.click(sortButton("Type"));
    expect(header("Type")).toHaveAttribute("aria-sort", "ascending");
    expect(header("Nom")).not.toHaveAttribute("aria-sort");
    expect((await names()).slice(0, 2)).toEqual([
      "Soupe de potiron",
      "Taboulé",
    ]);
    await user.click(sortButton("Type"));
    expect((await names())[0]).toBe("Mousse au chocolat");

    // The most planned first.
    await user.click(sortButton("Repas"));
    await user.click(sortButton("Repas"));
    expect(header("Repas")).toHaveAttribute("aria-sort", "descending");
    expect((await names()).slice(0, 2)).toEqual([
      "Omelette aux champignons",
      "Quiche lorraine",
    ]);

    // « Jamais » first, then the oldest day.
    await user.click(sortButton("Dernier"));
    expect((await names()).slice(0, 2)).toEqual([
      "Mousse au chocolat",
      "Quiche lorraine",
    ]);

    // On the name of the first category: « Au four » before « Rapide ».
    await user.click(sortButton("Catégories"));
    expect((await names())[0]).toBe("Gratin dauphinois");
    await user.click(sortButton("Ingrédients"));
    await user.click(sortButton("Recette"));
    expect(header("Recette")).toHaveAttribute("aria-sort", "ascending");
  });

  it("narrows with the search and the filters, as the list", async () => {
    const user = await renderScreen();
    await grid();

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
      "SOUPE",
    );
    await waitFor(async () =>
      expect(await names()).toEqual(["Soupe de potiron"]),
    );
    expect(screen.getByText(/1 plat sur 11/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Effacer la recherche" }),
    );
    await user.click(screen.getByRole("button", { name: "Desserts" }));
    await waitFor(async () =>
      expect(await names()).toEqual(["Mousse au chocolat"]),
    );
    await user.click(screen.getByRole("button", { name: "Au four" }));
    expect(
      await screen.findByRole("heading", {
        name: "Aucun plat parmi les desserts de «\u00a0Au four\u00a0»",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("grid")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Tout afficher" }));
    await waitFor(async () => expect(await names()).toHaveLength(11));
  });

  it("marks a dish changed offline", async () => {
    stubScreenWidth(1280);
    await seedLocalDb(db, demo());
    const user = userEvent.setup();
    render(
      <SyncEngineProvider engine={idleSyncEngine({ status: "offline" })}>
        <LocalDbProvider db={db}>
          <DishesScreen />
        </LocalDbProvider>
      </SyncEngineProvider>,
    );

    const ingredients = await cell("Ratatouille", "Ingrédients");
    const dish = screen.getByRole("rowheader", { name: "Ratatouille" });
    await user.click(ingredients);
    const form = await screen.findByRole("dialog", {
      name: "Modifier le plat",
    });
    const name = within(form).getByRole("textbox", { name: "Nom" });
    await user.clear(name);
    await user.type(name, "Ratatouille niçoise");
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));

    // The panel closes, then the table reads the dish again. Its cell is read
    // while waiting, not looked for by role: on a slow machine, that search
    // takes the time the table needs to change (#310).
    await waitFor(() =>
      expect(dish).toHaveTextContent(
        /^Ratatouille niçoise.*Modification en attente d’envoi/,
      ),
    );
    expect(
      screen.getByRole("rowheader", { name: /^Ratatouille niçoise/ }),
    ).toBe(dish);
  });
});

describe("the table with the keyboard", () => {
  it("is one stop of Tab, then the arrows from cell to cell, headers included", async () => {
    const user = await renderScreen();
    await grid();

    // The last filter, then the table: on its first cell to start with,
    // the box that checks every dish.
    screen.getByRole("button", { name: "Desserts" }).focus();
    await user.tab();
    expect(
      screen.getByRole("columnheader", { name: /^Sélectionner les/ }),
    ).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(sortButton("Nom")).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(
      screen.getByRole("rowheader", { name: "Curry de lentilles" }),
    ).toHaveFocus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(await cell("Curry de lentilles", "Catégories")).toHaveFocus();
    await user.keyboard("{End}");
    expect(await cell("Curry de lentilles", "Dernier")).toHaveFocus();
    await user.keyboard("{Home}");
    expect(await cell("Curry de lentilles", "")).toHaveFocus();
    await user.keyboard("{Control>}{End}{/Control}");
    expect(await cell("Taboulé", "Dernier")).toHaveFocus();
    await user.keyboard("{PageUp}");
    expect(await cell("Taboulé", "Dernier")).not.toHaveFocus();
    expect(await cell("Curry de lentilles", "Dernier")).toHaveFocus();
    await user.keyboard("{Meta>}{Home}{/Meta}");
    expect(
      screen.getByRole("columnheader", { name: /^Sélectionner les/ }),
    ).toHaveFocus();
    await user.keyboard("{PageDown}");
    expect(await cell("Soupe de potiron", "")).toHaveFocus();

    // One stop only: Tab leaves the table, Shift+Tab comes back to the cell.
    await user.tab();
    expect(screen.getByRole("grid").contains(document.activeElement)).toBe(
      false,
    );
    await user.tab({ shift: true });
    expect(await cell("Soupe de potiron", "")).toHaveFocus();
    const focusable = [
      ...screen.getByRole("grid").querySelectorAll<HTMLElement>("[data-cell]"),
    ].filter((element) => element.tabIndex === 0);
    expect(focusable).toHaveLength(1);
  });

  it("sorts with Enter on a header, the focus staying on it", async () => {
    const user = await renderScreen();
    await grid();

    sortButton("Repas").focus();
    await user.keyboard("{Enter}");
    expect(header("Repas")).toHaveAttribute("aria-sort", "ascending");
    await user.keyboard("{Enter}");
    expect(header("Repas")).toHaveAttribute("aria-sort", "descending");
    expect(sortButton("Repas")).toHaveFocus();
  });

  it("opens the dish from its ingredients in the panel, and comes back to the cell", async () => {
    const user = await renderScreen();
    await grid();

    const ingredients = await cell("Quiche lorraine", "Ingrédients");
    expect(ingredients).toHaveAttribute("aria-haspopup", "dialog");
    ingredients.focus();
    await user.keyboard("{Enter}");
    const form = await screen.findByRole("dialog", {
      name: "Modifier le plat",
    });
    expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Quiche lorraine",
    );

    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(async () =>
      expect(await cell("Quiche lorraine", "Ingrédients")).toHaveFocus(),
    );

    // A click opens it too; saving comes back to the cell as well.
    await user.click(await cell("Quiche lorraine", "Ingrédients"));
    const again = await screen.findByRole("dialog", {
      name: "Modifier le plat",
    });
    await user.click(
      within(again).getByRole("button", { name: "Enregistrer" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(async () =>
      expect(await cell("Quiche lorraine", "Ingrédients")).toHaveFocus(),
    );
  });

  it("creates a dish from the table in the same panel", async () => {
    const user = await renderScreen();
    await grid();

    // The button of the header (the other one floats on mobile only).
    await user.click(
      screen.getAllByRole("button", { name: "Nouveau plat" })[0]!,
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
    await user.type(
      within(form).getByRole("textbox", { name: "Nom" }),
      "Clafoutis",
    );
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));

    await waitFor(async () => expect(await names()).toContain("Clafoutis"));
  });
});
