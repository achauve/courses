import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { addDays } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { mealDishId, type MealSlot } from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";

import { WeekScreen } from "./week-screen";

// Saturday 19 December 2026, in the morning.
const TODAY = "2026-12-19";
const MORNING = new Date(2026, 11, 19, 10);

let db: LocalDb;

beforeEach(() => {
  // Only the date is faked: the local database keeps its real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MORNING);
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  await db.delete();
});

async function renderScreen(data: Dataset) {
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <WeekScreen />
    </LocalDbProvider>,
  );
  await screen.findAllByRole("heading", { level: 2 });
  return user;
}

const dayTitles = () =>
  screen
    .getAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent);

const day = (name: RegExp) => screen.getByRole("region", { name });

/** The demo dishes, with only the meals given as [day offset, slot, dish]. */
function withMeals(meals: [number, MealSlot, string][]): Dataset {
  const data = buildDemoData(TODAY);
  const dishId = (name: string) =>
    data.dishes.find((dish) => dish.name === name)!.id;
  return {
    ...data,
    shoppingItems: [],
    mealDishes: meals.map(([offset, slot, name]) => {
      const date = addDays(TODAY, offset);
      return {
        ...newRowDefaults(),
        id: mealDishId(date, slot, dishId(name)),
        date,
        slot,
        dishId: dishId(name),
      };
    }),
  };
}

describe("WeekScreen", () => {
  it("shows the seven days starting today", async () => {
    await renderScreen(buildDemoData(TODAY));

    expect(dayTitles()).toEqual([
      "Samedi 19 décembre",
      "Dimanche 20 décembre",
      "Lundi 21 décembre",
      "Mardi 22 décembre",
      "Mercredi 23 décembre",
      "Jeudi 24 décembre",
      "Vendredi 25 décembre",
    ]);
    expect(screen.getByText("Du sam. 19 au ven. 25 décembre")).toBeVisible();
    expect(screen.getByText("9 repas prévus")).toBeVisible();
    expect(within(day(/^Samedi/)).getByText("Aujourd’hui")).toBeVisible();
    expect(within(day(/^Dimanche/)).getByText("Demain")).toBeVisible();
    // The omelette of yesterday belongs to the history: only the one of
    // Thursday is shown.
    expect(screen.getAllByRole("button", { name: /^Omelette/ })).toHaveLength(
      1,
    );
  });

  it("renders the four cases of a day", async () => {
    await renderScreen(
      withMeals([
        [0, "lunch", "Salade niçoise"],
        [0, "dinner", "Gratin dauphinois"],
        [1, "lunch", "Taboulé"],
        [2, "dinner", "Poulet rôti et légumes"],
      ]),
    );

    const nothing = (name: RegExp) =>
      within(day(name)).queryAllByText("Rien de prévu");
    expect(nothing(/^Samedi/)).toHaveLength(0);
    expect(nothing(/^Dimanche/)).toHaveLength(1);
    expect(nothing(/^Lundi/)).toHaveLength(1);
    expect(nothing(/^Mardi/)).toHaveLength(2);

    // Lunch only: the dinner is the empty meal.
    const sunday = day(/^Dimanche/);
    const sundayDinner = within(sunday).getByRole("region", { name: "Dîner" });
    expect(within(sundayDinner).getByText("Rien de prévu")).toBeVisible();
    expect(
      within(
        within(sunday).getByRole("region", { name: "Déjeuner" }),
      ).getByRole("button", { name: /Taboulé/ }),
    ).toBeVisible();
    // Dinner only.
    const monday = day(/^Lundi/);
    expect(
      within(
        within(monday).getByRole("region", { name: "Déjeuner" }),
      ).getByText("Rien de prévu"),
    ).toBeVisible();

    // Both meals always offer their « + ».
    expect(
      screen.getByRole("button", { name: "Ajouter un plat au dîner de mardi" }),
    ).toBeVisible();
    expect(screen.getByText("4 repas prévus")).toBeVisible();

    const strip = screen.getByRole("navigation", {
      name: "Jours de la semaine",
    });
    const pills = within(strip).getAllByRole("link");
    expect(pills).toHaveLength(7);
    expect(pills[0]).toHaveAccessibleName(
      /aujourd’hui, déjeuner et dîner prévus/,
    );
    expect(pills[0]).toHaveAttribute("aria-current", "date");
    expect(pills[1]).toHaveAccessibleName(/déjeuner prévu$/);
    expect(pills[2]).toHaveAccessibleName(/dîner prévu$/);
    expect(pills[3]).toHaveAccessibleName(/aucun repas prévu$/);
    expect(pills[3]).toHaveAttribute("href", "#jour-2026-12-22");
  });

  it("opens a dish, takes it out of its meal and puts it back", async () => {
    const user = await renderScreen(buildDemoData(TODAY));

    await user.click(screen.getByRole("button", { name: /Gratin dauphinois/ }));
    const sheet = await screen.findByRole("dialog", {
      name: "Gratin dauphinois",
    });
    expect(
      within(sheet).getByText("Dîner de samedi 19 décembre"),
    ).toBeVisible();
    expect(within(sheet).getByText("Pommes de terre")).toBeVisible();

    await user.click(
      within(sheet).getByRole("button", { name: "Retirer du dîner" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    // The message comes once the meal is written.
    expect(
      await screen.findByText("Gratin dauphinois retiré du dîner de samedi."),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: /Gratin dauphinois/ }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("8 repas prévus")).toBeVisible();
    // The dish stays in the book.
    const { dishes } = await readDataset(db);
    expect(
      dishes.find((dish) => dish.name === "Gratin dauphinois"),
    ).toMatchObject({ deletedAt: null });

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      await screen.findByRole("button", { name: /Gratin dauphinois/ }),
    ).toBeVisible();
    expect(screen.queryByText(/retiré du dîner/)).not.toBeInTheDocument();
    expect(screen.getByText("9 repas prévus")).toBeVisible();
  });

  it("changes the dish from its sheet", async () => {
    const user = await renderScreen(buildDemoData(TODAY));

    await user.click(screen.getByRole("button", { name: /Taboulé/ }));
    await user.click(
      await screen.findByRole("button", { name: "Modifier le plat" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Modifier le plat" }),
    ).toBeVisible();
    expect(screen.getByRole("textbox", { name: "Nom" })).toHaveValue("Taboulé");
  });

  it("moves to the next day past midnight", async () => {
    vi.setSystemTime(new Date(2026, 11, 19, 23, 59));
    await renderScreen(buildDemoData(TODAY));
    expect(dayTitles()[0]).toBe("Samedi 19 décembre");

    // Back on the app after midnight (timers sleep while the page is hidden).
    vi.setSystemTime(new Date(2026, 11, 20, 0, 1));
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await waitFor(() => expect(dayTitles()[0]).toBe("Dimanche 20 décembre"));
    expect(dayTitles()[6]).toBe("Samedi 26 décembre");
    expect(within(day(/^Dimanche/)).getByText("Aujourd’hui")).toBeVisible();
    expect(within(day(/^Lundi/)).getByText("Demain")).toBeVisible();
    expect(screen.getByText("Du dim. 20 au sam. 26 décembre")).toBeVisible();
  });

  describe("adding dishes to a meal", () => {
    const openPicker = async (
      user: ReturnType<typeof userEvent.setup>,
      label: string,
    ) => {
      await user.click(screen.getByRole("button", { name: label }));
      return screen.findByRole("dialog", { name: /^Ajouter au/ });
    };
    const pick = (dialog: HTMLElement, name: string) =>
      within(dialog).getByRole("checkbox", { name: new RegExp(`^${name}`) });

    it("adds several dishes at once to an empty meal", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au déjeuner de dimanche",
      );
      expect(dialog).toHaveAccessibleName("Ajouter au déjeuner");
      expect(within(dialog).getByText("Dimanche 20 décembre")).toBeVisible();
      const submit = within(dialog).getByRole("button", {
        name: "Choisissez un plat",
      });
      expect(submit).toHaveAttribute("aria-disabled", "true");

      await user.click(
        await within(dialog).findByRole("checkbox", { name: /^Ratatouille/ }),
      );
      // The selection stays while searching.
      await user.type(
        within(dialog).getByRole("searchbox", { name: "Rechercher un plat" }),
        "tab",
      );
      await user.click(
        await within(dialog).findByRole("checkbox", { name: /^Taboulé/ }),
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Effacer la recherche" }),
      );
      expect(
        await within(dialog).findByRole("checkbox", { name: /^Ratatouille/ }),
      ).toBeChecked();

      await user.click(
        within(dialog).getByRole("button", { name: "Ajouter 2 plats" }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      const lunch = within(day(/^Dimanche/)).getByRole("region", {
        name: "Déjeuner",
      });
      expect(
        await within(lunch).findByRole("button", { name: /Ratatouille/ }),
      ).toBeVisible();
      expect(
        within(lunch).getByRole("button", { name: /Taboulé/ }),
      ).toBeVisible();
      expect(screen.getByText("10 repas prévus")).toBeVisible();
    });

    it("shows the dishes already in the meal and the last time of each", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au dîner de samedi",
      );

      const gratin = await within(dialog).findByRole("checkbox", {
        name: /^Gratin dauphinois/,
      });
      expect(gratin).toBeChecked();
      expect(gratin).toHaveAttribute("aria-disabled", "true");
      expect(gratin).toHaveTextContent("Déjà au dîner");
      await user.click(gratin);
      expect(gratin).toBeChecked();
      expect(
        within(dialog).getByRole("button", { name: "Choisissez un plat" }),
      ).toBeVisible();

      // Demo history: a quiche three days ago, an omelette yesterday.
      expect(pick(dialog, "Quiche lorraine")).toHaveTextContent(
        "Dernière fois : mer. 16 déc.",
      );
      expect(pick(dialog, "Omelette aux champignons")).toHaveTextContent(
        "Dernière fois : ven. 18 déc.",
      );
      expect(pick(dialog, "Ratatouille")).not.toHaveTextContent(
        "Dernière fois",
      );
    });

    it("creates a missing dish, which joins the meal", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au déjeuner de dimanche",
      );
      await user.type(
        within(dialog).getByRole("searchbox", { name: "Rechercher un plat" }),
        "tajine de poulet",
      );
      expect(
        await within(dialog).findByText(
          "Aucun plat nommé « tajine de poulet »",
        ),
      ).toBeVisible();
      await user.click(
        within(dialog).getByRole("button", {
          name: "Créer « Tajine de poulet »",
        }),
      );

      const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
      expect(
        within(form).getByText(
          "Il sera ajouté au déjeuner de dimanche 20 décembre.",
        ),
      ).toBeVisible();
      expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
        "Tajine de poulet",
      );
      await user.click(
        within(form).getByRole("button", { name: "Créer et ajouter" }),
      );

      const created = await within(dialog).findByRole("checkbox", {
        name: /^Tajine de poulet/,
      });
      // Saved first, then added to the meal.
      await waitFor(() =>
        expect(created).toHaveTextContent("Déjà au déjeuner"),
      );
      await user.click(within(dialog).getByRole("button", { name: "Fermer" }));
      const lunch = within(day(/^Dimanche/)).getByRole("region", {
        name: "Déjeuner",
      });
      expect(
        await within(lunch).findByRole("button", { name: /Tajine de poulet/ }),
      ).toBeVisible();
    });
  });
});
