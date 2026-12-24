import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { addDays } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import {
  householdSettingsId,
  mealDishId,
  mealRemarkId,
  newId,
  type MealSlot,
} from "@/lib/model/ids";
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

/** A free text in a meal of the week, `offset` days from today. */
function withNote(
  data: Dataset,
  offset: number,
  slot: MealSlot,
  label: string,
): Dataset {
  const note = {
    ...newRowDefaults(),
    id: newId(),
    date: addDays(TODAY, offset),
    slot,
    label,
  };
  return { ...data, mealNotes: [...data.mealNotes, note] };
}

/** The note of a meal of the week, under the identifier of its rank. */
function remarkOf(offset: number, slot: MealSlot, label: string, rank = 0) {
  const date = addDays(TODAY, offset);
  return {
    ...newRowDefaults(),
    id: mealRemarkId(date, slot, rank),
    date,
    slot,
    label,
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

  it("chooses a longer period, and a shorter one again keeps the meals beyond it (ticket #127)", async () => {
    const user = await renderScreen(
      withMeals([
        [0, "dinner", "Gratin dauphinois"],
        [9, "lunch", "Ratatouille"],
        [12, "dinner", "Curry de lentilles"],
      ]),
    );
    const button = screen.getByRole("button", {
      name: "Durée de la période : 7 jours",
    });
    expect(button).toHaveTextContent("7 jours");

    await user.click(button);
    const sheet = await screen.findByRole("dialog", { name: "Durée prévue" });
    const choices = within(sheet).getByRole("radiogroup", {
      name: "Durée prévue",
    });
    expect(
      within(choices)
        .getAllByRole("radio")
        .map((radio) => radio.textContent),
    ).toEqual([
      "7 joursjusqu’au ven. 25 décembre",
      "10 joursjusqu’au lun. 28 décembre",
      "14 joursjusqu’au ven. 1 janvier",
    ]);
    expect(
      within(choices).getByRole("radio", { name: /^7 jours/ }),
    ).toBeChecked();
    await user.click(within(choices).getByRole("radio", { name: /^14 jours/ }));

    await waitFor(() => expect(dayTitles()).toHaveLength(14));
    expect(dayTitles().at(-1)).toBe("Vendredi 1 janvier");
    expect(
      screen.getByText("Du sam. 19 décembre au ven. 1 janvier"),
    ).toBeVisible();
    expect(screen.getByText("3 repas prévus")).toBeVisible();
    expect(
      within(
        screen.getByRole("navigation", { name: "Jours prévus" }),
      ).getAllByRole("link"),
    ).toHaveLength(14);

    // Shorter: said under the choice and once chosen, nothing deleted.
    await user.click(
      screen.getByRole("button", { name: "Durée de la période : 14 jours" }),
    );
    const again = await screen.findByRole("dialog", { name: "Durée prévue" });
    const seven = within(again).getByRole("radio", { name: /^7 jours/ });
    expect(seven).toHaveAccessibleDescription(
      "2 repas prévus après le ven. 25 décembre restent enregistrés.",
    );
    expect(
      within(again).getByRole("radio", { name: /^14 jours/ }),
    ).not.toHaveAccessibleDescription();
    await user.click(seven);

    await waitFor(() => expect(dayTitles()).toHaveLength(7));
    expect(
      await screen.findByText(
        "2 repas prévus après le ven. 25 décembre restent enregistrés.",
      ),
    ).toBeVisible();
    const { mealDishes } = await readDataset(db);
    expect(mealDishes.filter((row) => row.deletedAt === null)).toHaveLength(3);
  });

  it("shows 14 days to a household that chose the 15 days offered before (ticket #152)", async () => {
    const data = withMeals([[14, "lunch", "Ratatouille"]]);
    const user = await renderScreen({
      ...data,
      householdSettings: [
        {
          ...newRowDefaults(),
          id: householdSettingsId(),
          defaultStoreId: null,
          defaultStoreChosenAt: null,
          planLength: 15,
          planLengthChosenAt: "2026-12-18T09:00:00.000Z",
        },
      ],
    });

    expect(dayTitles()).toHaveLength(14);
    expect(
      screen.getByText("Du sam. 19 décembre au ven. 1 janvier"),
    ).toBeVisible();
    // The meal of the fifteenth day is out of the period, not deleted.
    expect(screen.getByText("Aucun repas prévu")).toBeVisible();
    await user.click(
      screen.getByRole("button", { name: "Durée de la période : 14 jours" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Durée prévue" });
    expect(within(sheet).getAllByRole("radio")).toHaveLength(3);
    expect(
      within(sheet).getByRole("radio", { name: /^14 jours/ }),
    ).toBeChecked();
    expect(
      within(sheet).queryByRole("radio", { name: /^15 jours/ }),
    ).not.toBeInTheDocument();
    const { householdSettings, mealDishes } = await readDataset(db);
    expect(householdSettings[0]?.planLength).toBe(15);
    expect(mealDishes.filter((row) => row.deletedAt === null)).toHaveLength(1);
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
      name: "Jours prévus",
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

  it("shows a free text in its meal, changes it or takes it out from its menu", async () => {
    const user = await renderScreen(
      withNote(buildDemoData(TODAY), 0, "dinner", "Restes du bourguignon"),
    );
    const dinner = within(day(/^Samedi/)).getByRole("region", {
      name: "Dîner",
    });
    const row = within(dinner).getByRole("button", {
      name: "Restes du bourguignon (texte libre, sans plat)",
    });
    expect(row).toHaveAttribute("aria-haspopup", "menu");

    await user.click(row);
    const menu = await screen.findByRole("menu", {
      name: "Restes du bourguignon",
    });
    // A menu, not the sheet of a dish.
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await user.click(
      within(menu).getByRole("menuitem", { name: "Modifier le texte" }),
    );
    const field = await within(dinner).findByRole("textbox", {
      name: "Modifier le texte libre «\u00a0Restes du bourguignon\u00a0»",
    });
    expect(field).toHaveFocus();
    await user.clear(field);
    await user.type(field, "Restes de pot-au-feu{Enter}");

    const renamed = await within(dinner).findByRole("button", {
      name: /^Restes de pot-au-feu \(texte libre, sans plat\)/,
    });
    expect(renamed).toHaveFocus();
    const { mealNotes } = await readDataset(db);
    expect(mealNotes.map((note) => note.label)).toContain(
      "Restes de pot-au-feu",
    );

    // Escape leaves the text as it was.
    await user.click(renamed);
    await user.click(
      await screen.findByRole("menuitem", { name: "Modifier le texte" }),
    );
    await user.type(
      await within(dinner).findByRole("textbox"),
      " et purée{Escape}",
    );
    expect(
      await within(dinner).findByRole("button", {
        name: /^Restes de pot-au-feu \(texte libre, sans plat\)/,
      }),
    ).toBeVisible();

    await user.click(
      within(dinner).getByRole("button", { name: /Restes de pot-au-feu/ }),
    );
    await user.click(
      await screen.findByRole("menuitem", { name: "Retirer du dîner" }),
    );
    expect(
      await screen.findByText(
        "« Restes de pot-au-feu » retiré du dîner de samedi.",
      ),
    ).toBeVisible();
    await waitFor(() =>
      expect(
        within(dinner).queryByRole("button", { name: /Restes de pot-au-feu/ }),
      ).not.toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      await within(dinner).findByRole("button", {
        name: /Restes de pot-au-feu/,
      }),
    ).toBeVisible();
  });

  describe("the note of a meal (ticket #179)", () => {
    const slot = (name: RegExp, meal: "Déjeuner" | "Dîner") =>
      within(day(name)).getByRole("region", { name: meal });
    const strip = () =>
      screen.getByRole("navigation", { name: "Jours prévus" });
    /** The demo week without its notes. */
    const demo = (): Dataset => ({ ...buildDemoData(TODAY), mealRemarks: [] });
    const liveNotes = async () =>
      (await readDataset(db)).mealRemarks
        .filter((row) => row.deletedAt === null)
        .map((row) => row.label);

    async function openMenu(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        screen.getByRole("button", {
          name: "Dîner de samedi : note, déplacer",
        }),
      );
      return screen.findByRole("menu", { name: "Dîner de samedi 19 décembre" });
    }

    it("is written from the « … » of its meal, changed by touching it, taken out and put back", async () => {
      const user = await renderScreen(demo());
      const dinner = slot(/^Samedi/, "Dîner");

      const menu = await openMenu(user);
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Ajouter une note", "Déplacer le repas"]);
      await user.click(
        within(menu).getByRole("menuitem", { name: "Ajouter une note" }),
      );

      let panel = await screen.findByRole("dialog", { name: "Note du dîner" });
      expect(within(panel).getByText("Samedi 19 décembre")).toBeVisible();
      expect(
        within(panel).getByText(
          "Visible dans Menus et dans l’historique, jamais dans la liste de courses.",
        ),
      ).toBeVisible();
      expect(
        within(panel).queryByRole("button", { name: "Retirer la note" }),
      ).not.toBeInTheDocument();
      const field = within(panel).getByRole("textbox", {
        name: "Note du dîner",
      });
      await waitFor(() => expect(field).toHaveFocus());
      // A pasted text keeps to one line; Enter saves.
      await user.click(field);
      await user.paste("6 personnes,\n  invités");
      expect(field).toHaveValue("6 personnes, invités");
      await user.keyboard("{Enter}");

      const box = await within(dinner).findByRole("button", {
        name: /^Note du dîner de samedi : 6 personnes, invités ?Modification en attente d’envoi\. Modifier$/,
      });
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(
          screen.getByRole("button", {
            name: "Dîner de samedi : note, déplacer",
          }),
        ).toHaveFocus(),
      );
      // After the dishes of the meal.
      expect(
        within(dinner).getByRole("list").compareDocumentPosition(box) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        within(await openMenu(user)).getByRole("menuitem", {
          name: "Modifier la note",
        }),
      ).toBeVisible();
      await user.keyboard("{Escape}");

      await user.click(box);
      panel = await screen.findByRole("dialog", { name: "Note du dîner" });
      const text = within(panel).getByRole("textbox");
      expect(text).toHaveValue("6 personnes, invités");
      await user.clear(text);
      await user.type(text, "8 personnes");
      await user.click(
        within(panel).getByRole("button", { name: "Enregistrer" }),
      );
      const changed = await within(dinner).findByRole("button", {
        name: /8 personnes/,
      });
      await waitFor(() => expect(changed).toHaveFocus());

      await user.click(changed);
      await user.click(
        await screen.findByRole("button", { name: "Retirer la note" }),
      );
      expect(
        await screen.findByText("Note retirée du dîner de samedi."),
      ).toBeVisible();
      await waitFor(() => expect(changed).not.toBeInTheDocument());
      expect(await liveNotes()).toEqual([]);

      await user.click(screen.getByRole("button", { name: "Annuler" }));
      expect(
        await within(dinner).findByRole("button", { name: /8 personnes/ }),
      ).toBeVisible();
    });

    it("is taken out by saving an empty field, and never written empty", async () => {
      const user = await renderScreen({
        ...demo(),
        mealRemarks: [remarkOf(0, "dinner", "6 personnes")],
      });
      await user.click(screen.getByRole("button", { name: /6 personnes/ }));
      await user.clear(await screen.findByRole("textbox"));
      await user.keyboard("{Enter}");
      expect(
        await screen.findByText("Note retirée du dîner de samedi."),
      ).toBeVisible();
      expect(await liveNotes()).toEqual([]);
      // The message takes the focus a moment later: a menu opened meanwhile
      // would close.
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
      );

      // Nothing typed in a new one: nothing to write, nor to announce.
      await user.click(
        screen.getByRole("button", {
          name: "Déjeuner de samedi : note, déplacer",
        }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Ajouter une note" }),
      );
      await user.type(await screen.findByRole("textbox"), "   {Enter}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect((await readDataset(db)).mealRemarks).toHaveLength(1);
      expect(
        screen.queryByText(/Note retirée du déjeuner/),
      ).not.toBeInTheDocument();
    });

    it("is left as it was by Escape", async () => {
      const user = await renderScreen({
        ...demo(),
        mealRemarks: [remarkOf(0, "dinner", "6 personnes")],
      });
      await user.click(screen.getByRole("button", { name: /6 personnes/ }));
      await user.type(await screen.findByRole("textbox"), " et plus{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(await liveNotes()).toEqual(["6 personnes"]);
    });

    it("alone in a meal, leaves it with nothing planned", async () => {
      await renderScreen({
        ...withMeals([[0, "lunch", "Taboulé"]]),
        mealNotes: [],
        mealRemarks: [remarkOf(6, "lunch", "8 personnes, menu à décider")],
      });
      const lunch = slot(/^Vendredi/, "Déjeuner");
      expect(within(lunch).getByText("Rien de prévu")).toBeVisible();
      expect(
        within(lunch).getByRole("button", {
          name: /^Note du déjeuner de vendredi : 8 personnes, menu à décider/,
        }),
      ).toBeVisible();
      expect(screen.getByText("1 repas prévu")).toBeVisible();
      expect(within(strip()).getAllByRole("link").at(-1)).toHaveAccessibleName(
        /aucun repas prévu/,
      );
    });

    it("is at most 120 characters, says how many are left for the last 20, and is read in full", async () => {
      const long = "a".repeat(99);
      const user = await renderScreen({
        ...demo(),
        mealRemarks: [remarkOf(0, "dinner", long)],
      });
      await user.click(screen.getByRole("button", { name: new RegExp(long) }));
      const field = await screen.findByRole("textbox");
      expect(screen.queryByText(/restant/)).not.toBeInTheDocument();
      await user.type(field, "b");
      expect(screen.getByText("20 caractères restants")).toBeVisible();
      await user.type(field, "c".repeat(25));
      expect(screen.getByText("0 caractère restant")).toBeVisible();
      await user.keyboard("{Enter}");
      const whole = `${long}b${"c".repeat(20)}`;
      expect(
        await screen.findByRole("button", { name: new RegExp(whole) }),
      ).toBeVisible();
      expect(await liveNotes()).toEqual([whole]);
    });

    it("says that another device changed it while its panel was open", async () => {
      const remark = remarkOf(0, "dinner", "6 personnes");
      const user = await renderScreen({ ...demo(), mealRemarks: [remark] });
      await user.click(screen.getByRole("button", { name: /6 personnes/ }));
      const field = await screen.findByRole("textbox");
      await user.type(field, " et demie");

      // As a sync writes it.
      await act(() =>
        db.mealRemarks.update(remark.id, { label: "8 personnes" }),
      );
      expect(
        await screen.findByText(
          "Cette note vient de changer : « 8 personnes ». Enregistrer la remplacera.",
        ),
      ).toBeVisible();
      // What was being typed stays.
      expect(field).toHaveValue("6 personnes et demie");
    });

    it("shows both when a meal has two, each with its own panel", async () => {
      const second = remarkOf(0, "dinner", "Menu à décider", 1);
      const user = await renderScreen({
        ...demo(),
        mealRemarks: [remarkOf(0, "dinner", "6 personnes"), second],
      });
      const dinner = slot(/^Samedi/, "Dîner");
      expect(
        within(dinner).getAllByRole("button", { name: /^Note du dîner/ }),
      ).toHaveLength(2);
      await user.click(
        within(dinner).getByRole("button", { name: /Menu à décider/ }),
      );
      await user.click(
        await screen.findByRole("button", { name: "Retirer la note" }),
      );
      await screen.findByText("Note retirée du dîner de samedi.");
      expect(await liveNotes()).toEqual(["6 personnes"]);
    });
  });

  describe("moving a meal (ticket #180)", () => {
    const slot = (name: RegExp, meal: "Déjeuner" | "Dîner") =>
      within(day(name)).getByRole("region", { name: meal });
    type Place = [day: RegExp, meal: "Déjeuner" | "Dîner"];
    const inSlot = ([name, meal]: Place, text: RegExp) =>
      within(slot(name, meal)).queryByRole("button", { name: text });
    const more = (name: string) => screen.getByRole("button", { name });

    async function openPanel(
      user: ReturnType<typeof userEvent.setup>,
      from: string,
      action = "Déplacer le repas",
    ) {
      await user.click(more(from));
      await user.click(await screen.findByRole("menuitem", { name: action }));
      return screen.findByRole("dialog", { name: /^Déplacer / });
    }

    /** Saturday dinner, with a text and a note; Sunday lunch; a note alone. */
    const week = (): Dataset => ({
      ...withNote(
        withMeals([
          [0, "dinner", "Gratin dauphinois"],
          [1, "lunch", "Ratatouille"],
          [1, "lunch", "Curry de lentilles"],
        ]),
        0,
        "dinner",
        "Pain de campagne",
      ),
      mealRemarks: [
        remarkOf(0, "dinner", "6 personnes"),
        remarkOf(2, "dinner", "Menu à décider"),
      ],
    });

    it("shows what each slot of the period would do, and leaves all in place by Escape", async () => {
      const user = await renderScreen(week());
      const before = await readDataset(db);
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");

      expect(panel).toHaveAccessibleName("Déplacer le dîner de samedi");
      expect(panel).toHaveAccessibleDescription(
        "Touchez un créneau, le repas y va tout de suite avec sa note. S’il est pris, les deux repas s’échangent.",
      );
      const cells = within(
        within(panel).getByRole("list", { name: "Créneaux de la période" }),
      ).getAllByRole("button");
      expect(cells).toHaveLength(14);
      expect(
        cells.slice(0, 6).map((cell) => cell.getAttribute("aria-label")),
      ).toEqual([
        "Déjeuner de samedi 19, libre : déplacer ici",
        "Dîner de samedi 19 : le repas est ici",
        expect.stringMatching(
          /^Déjeuner de dimanche 20 : échanger avec (Ratatouille, Curry de lentilles|Curry de lentilles, Ratatouille)$/,
        ),
        "Dîner de dimanche 20, libre : déplacer ici",
        "Déjeuner de lundi 21, libre : déplacer ici",
        "Dîner de lundi 21 : échanger avec Note : Menu à décider",
      ]);
      expect(cells[1]).toBeDisabled();
      expect(cells[1]).toHaveTextContent("Le repas est ici");
      expect(cells[3]).toHaveTextContent("Libre");
      await waitFor(() => expect(cells[0]).toHaveFocus());

      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      await waitFor(() =>
        expect(more("Dîner de samedi : note, déplacer")).toHaveFocus(),
      );
      expect(await readDataset(db)).toEqual(before);
    });

    it("moves the whole meal to a free slot at once, says it, and « Annuler » brings it back", async () => {
      const user = await renderScreen(week());
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");
      await user.click(
        within(panel).getByRole("button", {
          name: /^Dîner de mardi 22, libre/,
        }),
      );

      const message = await screen.findByText(
        "Repas déplacé au dîner de mardi.",
      );
      expect(message.closest('[role="status"]')).not.toBeNull();
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      const tuesday = slot(/^Mardi/, "Dîner");
      expect(
        await within(tuesday).findByRole("button", {
          name: /^Gratin dauphinois/,
        }),
      ).toBeVisible();
      expect(within(tuesday).getByText("Pain de campagne")).toBeVisible();
      expect(within(tuesday).getByText(/6 personnes/)).toBeVisible();
      const saturday = slot(/^Samedi/, "Dîner");
      expect(within(saturday).getByText("Rien de prévu")).toBeVisible();
      // The « … » of the first slot is still there, with nothing to move.
      await waitFor(() => expect(more("Dîner de samedi : note")).toHaveFocus());

      await user.click(screen.getByRole("button", { name: "Annuler" }));
      expect(
        await within(saturday).findByRole("button", {
          name: /^Gratin dauphinois/,
        }),
      ).toBeVisible();
      expect(within(saturday).getByText("Pain de campagne")).toBeVisible();
      expect(within(saturday).getByText(/6 personnes/)).toBeVisible();
      expect(within(tuesday).getByText("Rien de prévu")).toBeVisible();
    });

    it("swaps two meals, and « Annuler » puts both back", async () => {
      const user = await renderScreen(week());
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");
      await user.click(
        within(panel).getByRole("button", { name: /^Déjeuner de dimanche 20/ }),
      );

      expect(
        await screen.findByText(
          "Dîner de samedi échangé avec le déjeuner de dimanche.",
        ),
      ).toBeVisible();
      const isSwapped = (swapped: boolean) => {
        const saturday: Place = [/^Samedi/, "Dîner"];
        const sunday: Place = [/^Dimanche/, "Déjeuner"];
        const gratin = swapped ? sunday : saturday;
        const other = swapped ? saturday : sunday;
        expect(inSlot(gratin, /^Gratin/)).toBeInTheDocument();
        expect(inSlot(other, /^Gratin/)).not.toBeInTheDocument();
        expect(inSlot(other, /^Ratatouille/)).toBeInTheDocument();
        expect(inSlot(other, /^Curry/)).toBeInTheDocument();
      };
      await waitFor(() => isSwapped(true));
      await user.click(screen.getByRole("button", { name: "Annuler" }));
      await waitFor(() => isSwapped(false));
    });

    it("moves a note alone, and offers nothing to move in an empty slot", async () => {
      const user = await renderScreen(week());
      await user.click(more("Déjeuner de lundi : note"));
      const menu = await screen.findByRole("menu");
      expect(
        within(menu)
          .getAllByRole("menuitem")
          .map((item) => item.textContent),
      ).toEqual(["Ajouter une note"]);
      await user.keyboard("{Escape}");

      const panel = await openPanel(
        user,
        "Dîner de lundi : note, déplacer",
        "Déplacer la note",
      );
      expect(panel).toHaveAccessibleName("Déplacer la note du dîner de lundi");
      expect(
        within(panel).getByRole("button", {
          name: "Dîner de lundi 21 : la note est ici",
        }),
      ).toBeDisabled();
      expect(within(panel).queryByText(/déjà coché/)).not.toBeInTheDocument();
      await user.click(
        within(panel).getByRole("button", { name: /^Dîner de vendredi 25/ }),
      );
      expect(
        await screen.findByText("Note déplacée au dîner de vendredi."),
      ).toBeVisible();
      expect(
        await within(slot(/^Vendredi/, "Dîner")).findByText(/Menu à décider/),
      ).toBeVisible();
    });

    it("moves a meal with only a free text as a meal", async () => {
      const user = await renderScreen(
        withNote(withMeals([]), 0, "lunch", "Restaurant"),
      );
      const panel = await openPanel(
        user,
        "Déjeuner de samedi : note, déplacer",
      );
      expect(panel).toHaveAccessibleDescription(
        "Touchez un créneau, le repas y va tout de suite. S’il est pris, les deux repas s’échangent.",
      );
      // The first slot is that of the meal: the focus goes to the next one.
      await waitFor(() =>
        expect(
          within(panel).getByRole("button", { name: /^Dîner de samedi 19/ }),
        ).toHaveFocus(),
      );
      await user.keyboard("{Enter}");
      expect(
        await screen.findByText("Repas déplacé au dîner de samedi."),
      ).toBeVisible();
    });

    it("offers the whole of a longer period, and tells its two Saturdays apart", async () => {
      const data = withMeals([[0, "dinner", "Gratin dauphinois"]]);
      const settings = {
        ...newRowDefaults(),
        id: householdSettingsId(),
        defaultStoreId: null,
        defaultStoreChosenAt: null,
        planLength: 14,
        planLengthChosenAt: "2026-12-18T09:00:00.000Z",
      };
      const user = await renderScreen({
        ...data,
        householdSettings: [settings],
      });
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");
      expect(
        within(
          within(panel).getByRole("list", { name: "Créneaux de la période" }),
        ).getAllByRole("listitem"),
      ).toHaveLength(14);
      await user.click(
        within(panel).getByRole("button", { name: /^Dîner de samedi 26/ }),
      );
      expect(
        await screen.findByText("Repas déplacé au dîner de samedi 26."),
      ).toBeVisible();
    });

    it("says what was done, not what the panel showed", async () => {
      const user = await renderScreen(week());
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");
      const free = within(panel).getByRole("button", {
        name: /^Dîner de mardi 22, libre/,
      });
      // Pressed twice, before the first is done: it goes there only once.
      await act(async () => {
        free.click();
        free.click();
      });
      expect(
        await screen.findByText("Repas déplacé au dîner de mardi."),
      ).toBeVisible();
    });

    it("keeps the panel open when the move fails", async () => {
      const user = await renderScreen(week());
      const panel = await openPanel(user, "Dîner de samedi : note, déplacer");
      const log = vi.spyOn(console, "error").mockImplementation(() => {});
      const transaction = vi
        .spyOn(db, "transaction")
        .mockImplementation((() => Promise.reject(new Error("full"))) as never);
      await user.click(
        within(panel).getByRole("button", { name: /^Dîner de mardi 22/ }),
      );
      expect(await within(panel).findByRole("alert")).toHaveTextContent(
        "Le repas n’a pas pu être déplacé. Réessayez.",
      );
      transaction.mockRestore();
      log.mockRestore();
      await user.click(
        within(panel).getByRole("button", { name: /^Dîner de mardi 22/ }),
      );
      expect(
        await screen.findByText("Repas déplacé au dîner de mardi."),
      ).toBeVisible();
    });
  });

  it("counts a meal with only a free text as planned", async () => {
    await renderScreen(withNote(withMeals([]), 3, "lunch", "Restaurant"));

    const tuesday = day(/^Mardi/);
    expect(within(tuesday).getAllByText("Rien de prévu")).toHaveLength(1);
    expect(screen.getByText("1 repas prévu")).toBeVisible();
    const pills = within(
      screen.getByRole("navigation", { name: "Jours prévus" }),
    ).getAllByRole("link");
    expect(pills[3]).toHaveAccessibleName(/déjeuner prévu$/);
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

  it("opens the recipe of the dish from its sheet, in a new tab", async () => {
    const data = buildDemoData(TODAY);
    const link = "https://recettes.example.test/taboule";
    data.dishes = data.dishes.map((dish) =>
      dish.name === "Taboulé" ? { ...dish, recipeUrl: link } : dish,
    );
    const user = await renderScreen(data);

    await user.click(screen.getByRole("button", { name: /Taboulé/ }));
    const sheet = await screen.findByRole("dialog", { name: "Taboulé" });
    const recipe = within(sheet).getByRole("link", {
      name: "Voir la recette, dans un nouvel onglet",
    });
    expect(recipe).toHaveAttribute("href", link);
    expect(recipe).toHaveAttribute("target", "_blank");
    expect(recipe).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("shows no recipe link for a dish without one, nor for an address it cannot open", async () => {
    const data = buildDemoData(TODAY);
    // Not an address the device writes; a link it would not follow.
    data.dishes = data.dishes.map((dish) =>
      dish.name === "Taboulé"
        ? { ...dish, recipeUrl: "javascript:alert(1)" }
        : dish,
    );
    const user = await renderScreen(data);

    await user.click(screen.getByRole("button", { name: /Taboulé/ }));
    const sheet = await screen.findByRole("dialog", { name: "Taboulé" });
    expect(within(sheet).queryByRole("link")).not.toBeInTheDocument();
  });

  it("serves a meal starter, main, dessert, whatever the order of addition", async () => {
    await renderScreen(
      withMeals([
        [0, "dinner", "Mousse au chocolat"],
        [0, "dinner", "Gratin dauphinois"],
        [0, "dinner", "Soupe de potiron"],
      ]),
    );
    const dinner = within(day(/^Samedi/)).getByRole("region", {
      name: "Dîner",
    });

    const dishes = within(dinner)
      .getAllByRole("button")
      .map((button) => button.textContent)
      .filter((text) => /Mousse|Gratin|Soupe/.test(text ?? ""));
    expect(dishes).toEqual([
      expect.stringMatching(/^Soupe de potiron.*Entrée/),
      expect.stringMatching(/^Gratin dauphinois/),
      expect.stringMatching(/^Mousse au chocolat.*Dessert/),
    ]);
    // A main shows no course.
    expect(dishes[1]).not.toMatch(/Plat/);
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

    it("filters the dishes by course, with the category", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au déjeuner de dimanche",
      );
      await within(dialog).findByRole("checkbox", { name: /^Ratatouille/ });
      const courses = within(dialog).getByRole("group", {
        name: "Filtrer par type",
      });

      await user.click(
        within(courses).getByRole("button", { name: "Entrées" }),
      );
      expect(within(dialog).getAllByRole("checkbox")).toHaveLength(2);
      expect(pick(dialog, "Soupe de potiron")).toBeVisible();
      expect(pick(dialog, "Taboulé")).toBeVisible();

      await user.click(
        within(courses).getByRole("button", { name: "Desserts" }),
      );
      await user.click(
        within(
          within(dialog).getByRole("group", { name: "Filtrer par catégorie" }),
        ).getByRole("button", { name: "Rapide" }),
      );
      expect(
        await within(dialog).findByText(
          "Aucun plat parmi les desserts de « Rapide »",
        ),
      ).toBeVisible();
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
          name: /^Créer le plat «\u00a0Tajine de poulet\u00a0»/,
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

    it("adds a free text with the dishes, and offers the texts already written", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au déjeuner de dimanche",
      );
      const search = within(dialog).getByRole("searchbox", {
        name: "Rechercher un plat",
      });
      await user.type(search, "tabou");
      await user.click(
        await within(dialog).findByRole("checkbox", { name: /^Taboulé/ }),
      );

      await user.clear(search);
      await user.type(search, "restau");
      expect(
        await within(dialog).findByText("Aucun plat ne contient « restau »."),
      ).toBeVisible();
      const noted = within(dialog).getByRole("list", {
        name: "Textes libres déjà notés",
      });
      // Demo history: a restaurant on Wednesday.
      const restaurant = within(noted).getByRole("checkbox", {
        name: /^Restaurant/,
      });
      expect(restaurant).toHaveTextContent(
        "Déjà noté, sans plat · dernière fois mer. 16 déc.",
      );
      expect(
        within(dialog).getByRole("checkbox", {
          name: /^Noter «\u00a0restau\u00a0» tel quel/,
        }),
      ).toHaveTextContent(
        "Sans plat : rien n’est ajouté à la liste de courses",
      );
      expect(
        within(dialog).getByRole("button", {
          name: /^Créer le plat «\u00a0Restau\u00a0»/,
        }),
      ).toHaveTextContent("Avec ses ingrédients, pour la liste de courses");

      await user.click(restaurant);
      await user.click(
        within(dialog).getByRole("button", {
          name: "Ajouter 1 plat et 1 texte libre",
        }),
      );
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      const lunch = within(day(/^Dimanche/)).getByRole("region", {
        name: "Déjeuner",
      });
      expect(
        await within(lunch).findByRole("button", {
          name: /^Restaurant \(texte libre, sans plat\)/,
        }),
      ).toBeVisible();
      expect(
        within(lunch).getByRole("button", { name: /Taboulé/ }),
      ).toBeVisible();
    });

    it("notes as is what no dish is called, without pushing either gesture", async () => {
      const user = await renderScreen(buildDemoData(TODAY));
      const dialog = await openPicker(
        user,
        "Ajouter un plat au dîner de lundi",
      );
      await user.type(
        within(dialog).getByRole("searchbox", { name: "Rechercher un plat" }),
        "chez les parents",
      );

      expect(
        await within(dialog).findByText(
          "Aucun plat nommé « chez les parents »",
        ),
      ).toBeVisible();
      expect(
        within(dialog).getByText(
          "Créez-le pour l’ajouter à vos plats, ou notez-le tel quel pour ce seul repas.",
        ),
      ).toBeVisible();
      expect(
        within(dialog).queryByRole("list", {
          name: "Textes libres déjà notés",
        }),
      ).not.toBeInTheDocument();
      expect(
        within(dialog).getByRole("button", { name: "Choisissez un plat" }),
      ).toHaveAttribute("aria-disabled", "true");

      await user.click(
        within(dialog).getByRole("checkbox", {
          name: /^Noter «\u00a0chez les parents\u00a0» tel quel/,
        }),
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Ajouter 1 texte libre" }),
      );
      // The picker closes once the note is written.
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      const dinner = within(day(/^Lundi/)).getByRole("region", {
        name: "Dîner",
      });
      expect(
        await within(dinner).findByRole("button", {
          name: /^chez les parents \(texte libre, sans plat\)/,
        }),
      ).toBeVisible();
      const { mealNotes } = await readDataset(db);
      expect(
        mealNotes.find((note) => note.label === "chez les parents"),
      ).toMatchObject({
        date: "2026-12-21",
        slot: "dinner",
      });
    });
  });
});
