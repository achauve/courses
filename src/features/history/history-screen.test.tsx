import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { addDays } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import {
  mealDishId,
  mealRemarkId,
  newId,
  type MealSlot,
} from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";

import { HistoryScreen } from "./history-screen";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/historique",
}));

// Saturday 19 December 2026, as in the mockup.
const TODAY = "2026-12-19";
const MORNING = new Date(2026, 11, 19, 10);

let db: LocalDb;

beforeEach(() => {
  // Only the date is faked: the local database keeps its real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(MORNING);
  push.mockReset();
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  await db.delete();
});

type Line = [date: string, slot: MealSlot, dishOrText: string];

/**
 * The demo dishes, with only the meals given; « "…" » is a free text. The
 * dishes in `deleted` have been deleted since.
 */
function withMeals(lines: Line[], deleted: string[] = []): Dataset {
  const data = buildDemoData(TODAY);
  const dishId = (name: string) =>
    data.dishes.find((dish) => dish.name === name)!.id;
  const texts = lines.filter(([, , item]) => item.startsWith("«"));
  const dishes = lines.filter(([, , item]) => !item.startsWith("«"));
  return {
    ...data,
    shoppingItems: [],
    dishes: data.dishes.map((dish) =>
      deleted.includes(dish.name)
        ? { ...dish, deletedAt: "2026-12-10T08:00:00.000Z" }
        : dish,
    ),
    mealDishes: dishes.map(([date, slot, name], index) => ({
      ...newRowDefaults(),
      id: mealDishId(date, slot, dishId(name)),
      date,
      slot,
      dishId: dishId(name),
      // Known to the server, in the order given.
      createdAt: `2026-12-01T08:00:${String(index).padStart(2, "0")}.000Z`,
    })),
    mealRemarks: [],
    mealNotes: texts.map(([date, slot, text]) => ({
      ...newRowDefaults(),
      id: newId(),
      date,
      slot,
      label: text.replace(/^« | »$/g, ""),
      createdAt: "2026-12-01T09:00:00.000Z",
    })),
  };
}

const PAST: Line[] = [
  ["2026-12-15", "dinner", "Pâtes à la carbonara"],
  ["2026-12-15", "dinner", "Salade niçoise"],
  ["2026-12-16", "lunch", "« Restaurant »"],
  ["2026-12-08", "dinner", "Gratin dauphinois"],
  ["2026-12-10", "lunch", "Salade niçoise"],
  // Today: not past yet.
  ["2026-12-19", "lunch", "Salade niçoise"],
];

async function renderScreen(data: Dataset) {
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <HistoryScreen />
    </LocalDbProvider>,
  );
  return user;
}

const week = (name: string) => screen.findByRole("region", { name });
const mealButtons = (region: HTMLElement) =>
  within(region)
    .getAllByRole("button")
    .map((button) => button.textContent);

async function openMeal(
  user: ReturnType<typeof userEvent.setup>,
  name: RegExp | string,
) {
  await user.click(await screen.findByRole("button", { name }));
  return screen.findByRole("dialog");
}

describe("HistoryScreen", () => {
  it("shows the past meals by week, Monday to Sunday, the most recent first", async () => {
    await renderScreen(withMeals(PAST));

    const current = await week("Du 14 au 18 décembre");
    expect(
      within(current).getByText("Semaine en cours, jusqu’à hier · 2 repas"),
    ).toBeVisible();
    expect(mealButtons(current)).toEqual([
      "Dîner Pâtes à la carbonara, Salade niçoise",
      "Déjeuner Restaurant (texte libre, sans plat)",
    ]);
    const previous = await week("Du 7 au 13 décembre");
    expect(within(previous).getByText("2 repas")).toBeVisible();
    expect(mealButtons(previous)).toEqual([
      "Dîner Gratin dauphinois",
      "Déjeuner Salade niçoise",
    ]);
    expect(
      screen
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual(["Du 14 au 18 décembre", "Du 7 au 13 décembre"]);
    // Today's lunch is still to come.
    expect(screen.queryByText(/sam\. 19/)).toBeNull();
    expect(
      screen.getByText("Les repas déjà passés, du plus récent au plus ancien"),
    ).toBeVisible();
  });

  it("serves a past meal starter, main, dessert", async () => {
    await renderScreen(
      withMeals([
        ["2026-12-15", "dinner", "Mousse au chocolat"],
        ["2026-12-15", "dinner", "Ratatouille"],
        ["2026-12-15", "dinner", "Taboulé"],
      ]),
    );

    expect(mealButtons(await week("Du 14 au 18 décembre"))).toEqual([
      "Dîner Taboulé, Ratatouille, Mousse au chocolat",
    ]);
  });

  it("keeps the name of a dish deleted since, and shows a free text as such", async () => {
    await renderScreen(withMeals(PAST, ["Gratin dauphinois"]));
    await week("Du 7 au 13 décembre");

    expect(
      await screen.findByRole("button", {
        name: "Dîner Gratin dauphinois (plat supprimé)",
      }),
    ).toBeVisible();
    const text = screen.getByText("Restaurant");
    expect(text).toHaveClass("italic");
  });

  it("explains that the history fills itself, before the first past meal", async () => {
    await renderScreen(withMeals([["2026-12-19", "dinner", "Salade niçoise"]]));

    expect(
      await screen.findByRole("heading", {
        name: "L’historique se remplira tout seul",
      }),
    ).toBeVisible();
    expect(screen.getByText("Aucun repas passé pour l’instant")).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Voir les menus" }),
    ).toHaveAttribute("href", "/");
  });

  it("shows four weeks, then the older ones on demand, and gives them the focus", async () => {
    const lines = Array.from({ length: 6 }, (_, index): Line => [
      addDays("2026-12-14", -7 * index),
      "dinner",
      "Salade niçoise",
    ]);
    const user = await renderScreen(withMeals(lines));

    await week("Du 14 au 18 décembre");
    expect(screen.getAllByRole("region")).toHaveLength(4);

    await user.click(
      screen.getByRole("button", { name: "Afficher les semaines précédentes" }),
    );

    const fifth = await screen.findByRole("heading", {
      name: "Du 16 au 22 novembre",
    });
    expect(screen.getAllByRole("region")).toHaveLength(6);
    await waitFor(() => expect(fifth).toHaveFocus());
    expect(
      screen.queryByRole("button", {
        name: "Afficher les semaines précédentes",
      }),
    ).toBeNull();
  });
});

describe("taking a meal up again", () => {
  it("adds its dishes to a meal of the seven days, and says so", async () => {
    const user = await renderScreen(withMeals(PAST));

    const sheet = await openMeal(user, /^Dîner Pâtes à la carbonara/);
    expect(
      within(sheet).getByRole("heading", {
        name: "Dîner de mardi 15 décembre",
      }),
    ).toBeVisible();
    const days = await within(sheet).findByRole("list", {
      name: "Reprendre ce repas",
    });
    expect(
      within(days)
        .getAllByRole("listitem")
        .map((day) => day.firstChild?.textContent),
    ).toEqual([
      "Aujourd’huiDéjeuner prévu",
      "DemainAucun repas prévu",
      "Lundi 21Aucun repas prévu",
      "Mardi 22Aucun repas prévu",
      "Mercredi 23Aucun repas prévu",
      "Jeudi 24Aucun repas prévu",
      "Vendredi 25Aucun repas prévu",
    ]);
    const add = within(sheet).getByRole("button", {
      name: "Choisissez un repas",
    });
    expect(add).toBeDisabled();

    const chip = await within(sheet).findByRole("button", {
      name: "Reprendre au dîner de lundi 21",
    });
    await user.click(chip);
    expect(chip).toHaveAttribute("aria-pressed", "true");
    await user.click(
      within(sheet).getByRole("button", {
        name: "Ajouter au dîner de lundi 21",
      }),
    );

    expect(
      await screen.findByText("2 plats ajoutés au dîner de lundi 21."),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
    const data = await readDataset(db);
    expect(
      data.mealDishes
        .filter((row) => row.date === "2026-12-21")
        .map((row) => [row.slot, row.dishId]),
    ).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: "Voir" }));
    expect(push).toHaveBeenCalledWith("/#jour-2026-12-21");
  });

  it("never adds a dish twice, and takes the free texts too", async () => {
    const user = await renderScreen(withMeals(PAST));

    let sheet = await openMeal(user, /^Dîner Pâtes à la carbonara/);
    await user.click(
      await within(sheet).findByRole("button", {
        name: "Reprendre au déjeuner de samedi 19",
      }),
    );
    await user.click(
      within(sheet).getByRole("button", { name: /^Ajouter au déjeuner/ }),
    );
    expect(
      await screen.findByText("1 plat ajouté au déjeuner de samedi 19."),
    ).toBeVisible();

    sheet = await openMeal(user, /^Déjeuner Restaurant/);
    await user.click(
      await within(sheet).findByRole("button", {
        name: "Reprendre au dîner de dimanche 20",
      }),
    );
    await user.click(
      within(sheet).getByRole("button", { name: /^Ajouter au dîner/ }),
    );
    expect(
      await screen.findByText("1 texte libre ajouté au dîner de dimanche 20."),
    ).toBeVisible();

    const data = await readDataset(db);
    expect(
      data.mealDishes.filter(
        (row) => row.date === TODAY && row.slot === "lunch",
      ),
    ).toHaveLength(2);
    expect(
      data.mealNotes
        .filter((row) => row.date === "2026-12-20")
        .map((row) => row.label),
    ).toEqual(["Restaurant"]);
  });

  it("does not take up a dish deleted since", async () => {
    const user = await renderScreen(
      withMeals(
        [
          ["2026-12-08", "dinner", "Gratin dauphinois"],
          ["2026-12-08", "dinner", "Salade niçoise"],
          ["2026-12-09", "dinner", "Gratin dauphinois"],
        ],
        ["Gratin dauphinois"],
      ),
    );

    let sheet = await openMeal(user, /^Dîner Gratin dauphinois .*, Salade/);
    expect(
      within(sheet).getByText(
        "Gratin dauphinois n’est plus dans vos plats : il ne sera pas repris.",
      ),
    ).toBeVisible();
    await user.click(
      await within(sheet).findByRole("button", {
        name: "Reprendre au dîner de lundi 21",
      }),
    );
    await user.click(within(sheet).getByRole("button", { name: /^Ajouter/ }));
    expect(
      await screen.findByText("1 plat ajouté au dîner de lundi 21."),
    ).toBeVisible();

    // A meal of deleted dishes only cannot be taken up again.
    sheet = await openMeal(user, /^Dîner Gratin dauphinois \(plat supprimé\)$/);
    expect(
      within(sheet).getByText(/ce repas ne peut pas être repris/),
    ).toBeVisible();
    expect(
      within(sheet).queryByRole("button", { name: /^Ajouter/ }),
    ).toBeNull();
  });

  it("shows the note of a past meal, which is not taken up (ticket #179)", async () => {
    const remarkOf = (date: string, slot: MealSlot, label: string) => ({
      ...newRowDefaults(),
      id: mealRemarkId(date, slot),
      date,
      slot,
      label,
    });
    const user = await renderScreen({
      ...withMeals([["2026-12-08", "dinner", "Ratatouille"]]),
      mealRemarks: [
        remarkOf("2026-12-08", "dinner", "6 personnes, invités"),
        remarkOf("2026-12-02", "dinner", "Rentrés trop tard pour cuisiner"),
      ],
    });
    expect(await screen.findByText("1 repas", { exact: true })).toBeVisible();
    // A week of notes alone is there, without a meal.
    expect(screen.getByText("Aucun repas")).toBeVisible();

    let sheet = await openMeal(
      user,
      "Dîner Ratatouille Note : 6 personnes, invités",
    );
    expect(within(sheet).getByText("6 personnes, invités")).toBeVisible();
    expect(
      within(sheet).getByText(/La note, elle, reste au repas passé\.$/),
    ).toBeVisible();
    await user.click(
      await within(sheet).findByRole("button", {
        name: "Reprendre au dîner de lundi 21",
      }),
    );
    await user.click(within(sheet).getByRole("button", { name: /^Ajouter/ }));
    expect(
      await screen.findByText("1 plat ajouté au dîner de lundi 21."),
    ).toBeVisible();
    expect((await readDataset(db)).mealRemarks).toHaveLength(2);

    // Nothing to take up from a meal that only had a note.
    sheet = await openMeal(
      user,
      "Dîner Rien de prévu Note : Rentrés trop tard pour cuisiner",
    );
    expect(within(sheet).getByText("Rien de prévu")).toBeVisible();
    expect(
      within(sheet).getByText("Rentrés trop tard pour cuisiner"),
    ).toBeVisible();
    expect(within(sheet).queryByText(/repris/)).toBeNull();
    expect(
      within(sheet).queryByRole("button", { name: /^(Ajouter|Reprendre)/ }),
    ).toBeNull();
  });

  it("opens the card of a dish of the meal, then comes back to the meal", async () => {
    const user = await renderScreen(withMeals(PAST));

    const sheet = await openMeal(user, /^Dîner Pâtes à la carbonara/);
    await user.click(
      within(sheet).getByRole("button", { name: /^Pâtes à la carbonara/ }),
    );

    const card = await screen.findByRole("dialog", {
      name: "Pâtes à la carbonara",
    });
    expect(
      within(card).getByRole("list", { name: "Ingrédients" }),
    ).toBeVisible();
    expect(within(card).getByText("Dîner de mardi 15 décembre")).toBeVisible();

    await user.click(within(card).getByRole("button", { name: "Fermer" }));
    expect(
      await screen.findByRole("dialog", { name: "Dîner de mardi 15 décembre" }),
    ).toBeVisible();
  });
});
