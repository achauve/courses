import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeDeviceSetting } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { addDays, toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { mealPhrase } from "./dish-text";
import { DISHES_VIEW_SETTING, DishesScreen } from "./dishes-screen";

// The demo week starts today. « Salade niçoise » is Froid and Rapide,
// « Taboulé » Froid, both in a meal of the week; « Mousse au chocolat » is
// Froid, in no meal.
const today = toCivilDate(new Date());

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

async function renderScreen(data: Dataset = buildDemoData(today)) {
  stubScreenWidth(1280);
  await seedLocalDb(db, data);
  await storeDeviceSetting(db, DISHES_VIEW_SETTING, "table");
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  await screen.findByRole("grid", { name: "Plats" });
  return user;
}

const grid = () => screen.getByRole("grid", { name: "Plats" });
const box = (dish: string) =>
  within(grid()).getByRole("checkbox", { name: `Sélectionner ${dish}` });
const allBox = () =>
  within(grid()).getByRole("checkbox", { name: /^Sélectionner les \d+ plats/ });
const row = (dish: string) =>
  screen.getByRole("rowheader", { name: dish }).closest("tr")!;
const bar = () => screen.queryByRole("group", { name: /^Actions sur/ });
const toast = () =>
  screen.findByText(
    (_, element) =>
      element?.getAttribute("role") === "status" &&
      element.closest("[aria-live]") !== null &&
      element.textContent !== "",
  );

/** The dishes checked, by name, in the order of the table. */
const checked = () =>
  within(grid())
    .getAllByRole("row")
    .filter((tr) => tr.getAttribute("aria-selected") === "true")
    .map((tr) => within(tr).getByRole("rowheader").textContent);

async function dish(name: string) {
  const found = await db.dishes.filter((row) => row.name === name).first();
  return found!;
}
async function categoriesOf(name: string): Promise<string[]> {
  const { id } = await dish(name);
  const links = await db.dishCategories
    .filter((link) => link.dishId === id && link.deletedAt === null)
    .toArray();
  const labels = await Promise.all(
    links.map(async (link) => (await db.categories.get(link.categoryId))!),
  );
  return labels.map((category) => category.label).sort();
}

describe("checking dishes in the table", () => {
  it("checks a row with its box, says so, and shows the bar", async () => {
    const user = await renderScreen();
    expect(grid()).toHaveAttribute("aria-multiselectable", "true");
    expect(row("Taboulé")).toHaveAttribute("aria-selected", "false");
    expect(bar()).toBeNull();

    await user.click(box("Taboulé"));

    expect(box("Taboulé")).toHaveAttribute("aria-checked", "true");
    expect(row("Taboulé")).toHaveAttribute("aria-selected", "true");
    expect(allBox()).toHaveAttribute("aria-checked", "mixed");
    expect(bar()).toHaveAccessibleName("Actions sur le plat sélectionné");
    expect(within(bar()!).getByText("1 plat sélectionné")).toBeVisible();
    // Announced politely, the bar coming and going.
    const announcement = [
      ...document.querySelectorAll('[aria-live="polite"]'),
    ].find((region) => region.textContent === "1 plat sélectionné");
    expect(announcement).toBeDefined();

    await user.click(box("Taboulé"));
    expect(bar()).toBeNull();
  });

  it("checks the whole filtered result with the header box, then unchecks it", async () => {
    const user = await renderScreen();
    await user.click(screen.getByRole("button", { name: /^Froid/ }));
    await waitFor(() =>
      expect(within(grid()).getAllByRole("row")).toHaveLength(4),
    );

    await user.click(allBox());
    expect(checked()).toEqual([
      "Mousse au chocolat",
      "Salade niçoise",
      "Taboulé",
    ]);
    expect(allBox()).toHaveAttribute("aria-checked", "true");
    expect(bar()).toHaveAccessibleName("Actions sur les 3 plats sélectionnés");

    await user.click(allBox());
    expect(checked()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("checks a range with Shift, in the order shown, which a new sort keeps", async () => {
    const user = await renderScreen();

    await user.click(box("Mousse au chocolat"));
    await user.keyboard("{Shift>}");
    await user.click(box("Poulet rôti et légumes"));
    await user.keyboard("{/Shift}");

    const range = [
      "Mousse au chocolat",
      "Omelette aux champignons",
      "Pâtes à la carbonara",
      "Poulet rôti et légumes",
    ];
    expect(checked()).toEqual(range);

    await user.click(
      within(screen.getByRole("columnheader", { name: /^Nom/ })).getByRole(
        "button",
      ),
    );
    expect(checked()).toEqual([...range].reverse());
  });

  it("checks with the keyboard: Space on a box, Shift+Space on the row, Ctrl+A, Escape", async () => {
    const user = await renderScreen();
    screen.getByRole("button", { name: /^Noms proches/ }).focus();
    await user.tab();
    // From the header box to the first row, then Space.
    await user.keyboard("{ArrowDown} ");
    expect(checked()).toEqual(["Curry de lentilles"]);
    // On its name, Shift+Space: unchecks it.
    await user.keyboard("{ArrowRight}{Shift>} {/Shift}");
    expect(checked()).toEqual([]);
    // Space alone on the name does not check.
    await user.keyboard(" ");
    expect(checked()).toEqual([]);

    await user.keyboard("{Control>}a{/Control}");
    expect(checked()).toHaveLength(11);
    await user.keyboard("{Escape}");
    expect(checked()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("lets go of a checked dish hidden by a filter: the count says what an action reaches", async () => {
    const user = await renderScreen();
    await user.click(box("Taboulé"));
    await user.click(box("Gratin dauphinois"));
    expect(bar()).toHaveAccessibleName("Actions sur les 2 plats sélectionnés");

    await user.click(screen.getByRole("button", { name: /^Froid/ }));

    await waitFor(() =>
      expect(bar()).toHaveAccessibleName("Actions sur le plat sélectionné"),
    );
    expect(checked()).toEqual(["Taboulé"]);
    // Back to every dish: the gratin stays unchecked.
    await user.click(screen.getByRole("button", { name: "Tout afficher" }));
    await waitFor(() =>
      expect(within(grid()).getAllByRole("row")).toHaveLength(12),
    );
    expect(checked()).toEqual(["Taboulé"]);
  });
});

describe("the actions of the bar", () => {
  async function checkColdOnes() {
    const user = await renderScreen();
    await user.click(box("Salade niçoise"));
    await user.click(box("Taboulé"));
    return user;
  }

  it("adds a category, says what it did, keeps the selection, and undoes it", async () => {
    const user = await checkColdOnes();

    await user.click(
      within(bar()!).getByRole("button", { name: "Ajouter une catégorie" }),
    );
    const menu = await screen.findByRole("menu", {
      name: "Ajouter une catégorie",
    });
    const item = (name: RegExp) => within(menu).getByRole("menuitem", { name });
    expect(item(/^Froid/)).toHaveAttribute("aria-disabled", "true");
    expect(item(/^Froid/)).toHaveTextContent("Déjà sur les 2");
    expect(item(/^Rapide/)).toHaveTextContent("Déjà sur 1");
    expect(item(/^Rapide/)).not.toHaveAttribute("aria-disabled", "true");
    expect(item(/^Au four/)).not.toHaveTextContent("Déjà");

    await user.click(item(/^Rapide/));

    expect(await toast()).toHaveTextContent("« Rapide » ajoutée à 1 plat.");
    await waitFor(async () =>
      expect(await categoriesOf("Taboulé")).toEqual(["Froid", "Rapide"]),
    );
    expect(checked()).toEqual(["Salade niçoise", "Taboulé"]);

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(async () =>
      expect(await categoriesOf("Taboulé")).toEqual(["Froid"]),
    );
    expect(await categoriesOf("Salade niçoise")).toEqual(["Froid", "Rapide"]);
  });

  it("takes off a category among those of the checked dishes, with their count", async () => {
    const user = await checkColdOnes();

    await user.click(
      within(bar()!).getByRole("button", { name: "Retirer une catégorie" }),
    );
    const menu = await screen.findByRole("menu", {
      name: "Retirer une catégorie",
    });
    expect(
      within(menu)
        .getAllByRole("menuitem")
        .map((item) => item.textContent),
      // In the order of the categories.
    ).toEqual(["RapideSur 1", "FroidSur les 2"]);

    await user.click(within(menu).getByRole("menuitem", { name: /^Froid/ }));

    expect(await toast()).toHaveTextContent("« Froid » retirée de 2 plats.");
    await waitFor(async () =>
      expect(await categoriesOf("Taboulé")).toEqual([]),
    );
    expect(await categoriesOf("Salade niçoise")).toEqual(["Rapide"]);
  });

  it("sets the course of the checked dishes", async () => {
    const user = await checkColdOnes();

    await user.click(
      within(bar()!).getByRole("button", { name: "Définir le type" }),
    );
    const menu = await screen.findByRole("menu", { name: "Définir le type" });
    expect(
      within(menu).getByRole("menuitem", { name: /^Entrée/ }),
    ).toHaveTextContent("Déjà sur 1");
    await user.click(within(menu).getByRole("menuitem", { name: /^Entrée/ }));

    expect(await toast()).toHaveTextContent("1 plat passé en « Entrée ».");
    await waitFor(async () =>
      expect((await dish("Salade niçoise")).course).toBe("starter"),
    );
  });

  it("asks before deleting, names the meals the dishes leave, and undoes it", async () => {
    const user = await renderScreen();
    await user.click(box("Taboulé"));
    await user.click(box("Mousse au chocolat"));

    await user.click(within(bar()!).getByRole("button", { name: "Supprimer" }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Supprimer 2 plats ?",
    });
    const meal = mealPhrase({ date: addDays(today, 2), slot: "lunch" });
    expect(dialog).toHaveTextContent(
      `« Mousse au chocolat » et « Taboulé » seront retirés des repas à venir où ils sont prévus : ${meal}.`,
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Supprimer les 2 plats" }),
    );

    expect(await toast()).toHaveTextContent("2 plats supprimés.");
    await waitFor(() =>
      expect(screen.queryByRole("rowheader", { name: "Taboulé" })).toBeNull(),
    );
    expect(bar()).toBeNull();

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      await screen.findByRole("rowheader", { name: "Taboulé" }),
    ).toBeInTheDocument();
    const { id } = await dish("Taboulé");
    const meals = await db.mealDishes
      .filter((row) => row.dishId === id && row.deletedAt === null)
      .toArray();
    expect(meals).toHaveLength(1);
  });

  it("keeps everything when the deletion is not confirmed", async () => {
    const user = await renderScreen();
    await user.click(box("Taboulé"));
    await user.click(within(bar()!).getByRole("button", { name: "Supprimer" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Supprimer « Taboulé » ?",
    });

    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));

    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(checked()).toEqual(["Taboulé"]);
    expect((await dish("Taboulé")).deletedAt).toBeNull();
  });
});

describe("selecting among similar names", () => {
  it("checks inside the groups, a range following their order", async () => {
    const data = buildDemoData(today);
    const model = data.dishes[0]!;
    for (const name of ["Gratin dauphinois de mamie", "Taboulés"]) {
      data.dishes.push({ ...model, id: newId(), name });
    }
    const user = await renderScreen(data);
    await user.click(screen.getByRole("button", { name: /^Noms proches/ }));
    await waitFor(() =>
      expect(within(grid()).getAllByRole("checkbox")).toHaveLength(5),
    );

    await user.click(box("Gratin dauphinois"));
    await user.keyboard("{Shift>}");
    await user.click(box("Taboulé"));
    await user.keyboard("{/Shift}");

    expect(checked()).toHaveLength(3);
    expect(bar()).toHaveAccessibleName("Actions sur les 3 plats sélectionnés");
  });
});
