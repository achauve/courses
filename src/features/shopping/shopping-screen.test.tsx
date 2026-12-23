import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";
import {
  householdSettingsId,
  mealDishId,
  newId,
  shoppingDishId,
} from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";

import { ShoppingScreen } from "./shopping-screen";

// Saturday 19 December 2026, in the morning.
const TODAY = "2026-12-19";

let db: LocalDb;

beforeEach(() => {
  // Only the date is faked: the local database keeps its real timers.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 10));
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  await db.delete();
});

async function renderScreen(data: Dataset = buildDemoData(TODAY)) {
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <ShoppingScreen />
    </LocalDbProvider>,
  );
  await screen.findByRole("form", { name: "Ajouter un article" });
  return user;
}

const section = (name: string) =>
  screen.getByRole("region", { name: new RegExp(`^${name}`) });
const toBuy = (store: string) =>
  screen.getByRole("list", { name: `À acheter · ${store}` });
const taken = (store: string) =>
  screen.queryByRole("list", { name: `Pris · ${store}` });
const line = (container: HTMLElement, label: string) =>
  within(container).getByRole("checkbox", { name: new RegExp(`^${label}`) });

describe("ShoppingScreen", () => {
  it("shows the articles by store, the taken ones struck at the bottom", async () => {
    await renderScreen();

    expect(
      screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent),
    ).toEqual([
      "Supermarché13 à acheter",
      "Marché16 à acheter",
      "Boulangerie1 à acheter",
      "Sans magasin2 à acheter",
    ]);
    expect(
      screen.getByText("Du sam. 19 au ven. 25 décembre"),
    ).toBeInTheDocument();
    expect(screen.getByText("32 à acheter · 1 pris")).toBeInTheDocument();

    expect(line(toBuy("Supermarché"), "Crème fraîche")).toHaveTextContent(
      /3 plats · /,
    );
    expect(line(toBuy("Supermarché"), "Papier toilette")).toHaveTextContent(
      "Ajouté à la main",
    );
    const baguette = line(taken("Boulangerie")!, "Baguette");
    expect(baguette).toBeChecked();
    expect(
      within(section("Boulangerie")).getByRole("heading", { level: 3 }),
    ).toHaveTextContent("Pris · 1");
    expect(
      within(section("Boulangerie")).getByRole("button", {
        name: "Options pour Baguette",
      }),
    ).toHaveAttribute("aria-haspopup", "dialog");
  });

  it("covers the period the household chose (ticket #127)", async () => {
    const data = buildDemoData(TODAY);
    await renderScreen({
      ...data,
      householdSettings: [
        {
          ...newRowDefaults(),
          id: householdSettingsId(),
          defaultStoreId: null,
          defaultStoreChosenAt: null,
          planLength: 14,
          planLengthChosenAt: "2026-12-18T09:00:00.000Z",
        },
      ],
    });

    expect(
      await screen.findByText("Du sam. 19 décembre au ven. 1 janvier"),
    ).toBeVisible();
  });

  it("covers 14 days for a household that chose the 15 days offered before (ticket #152)", async () => {
    const data = buildDemoData(TODAY);
    await renderScreen({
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

    expect(
      await screen.findByText("Du sam. 19 décembre au ven. 1 janvier"),
    ).toBeVisible();
  });

  it("says what is left of a line checked in part, and checks the rest", async () => {
    const user = await renderScreen();

    const eggs = line(toBuy("Supermarché"), "Œufs");
    expect(eggs).toHaveAttribute("aria-checked", "mixed");
    expect(eggs).toHaveTextContent(/Reste pour .* · déjà pris pour /);

    await user.click(eggs);
    await waitFor(() =>
      expect(line(taken("Supermarché")!, "Œufs")).toBeChecked(),
    );
    const { shoppingItems } = await readDataset(db);
    expect(
      shoppingItems.filter((item) => item.kind === "planned" && item.checked),
    ).toHaveLength(4);
  });

  it("checks a line with the whole row, then unchecks it", async () => {
    const user = await renderScreen();

    await user.click(line(toBuy("Marché"), "Citron"));
    // It stays in place a moment, then goes down to « Pris ».
    expect(line(toBuy("Marché"), "Citron")).toBeChecked();
    await waitFor(() => expect(taken("Marché")).toBeInTheDocument());
    expect(line(taken("Marché")!, "Citron")).toBeChecked();
    expect(screen.getByText("31 à acheter · 2 pris")).toBeInTheDocument();

    await user.click(line(taken("Marché")!, "Citron"));
    await waitFor(() =>
      expect(line(toBuy("Marché"), "Citron")).not.toBeChecked(),
    );
    expect(taken("Marché")).not.toBeInTheDocument();
  });

  it("folds a store where everything is taken, and hides the taken articles", async () => {
    const user = await renderScreen();

    await user.click(line(toBuy("Boulangerie"), "Pain de campagne"));
    const folded = await within(section("Boulangerie")).findByRole("button", {
      name: /Tout est pris · 2/,
    });
    expect(folded).toHaveAttribute("aria-expanded", "false");
    expect(taken("Boulangerie")).not.toBeInTheDocument();
    await user.click(folded);
    expect(folded).toHaveAttribute("aria-expanded", "true");
    expect(line(taken("Boulangerie")!, "Baguette")).toBeChecked();

    await user.click(line(toBuy("Marché"), "Ail"));
    await waitFor(() => expect(taken("Marché")).toBeInTheDocument());
    const hide = screen.getByRole("button", {
      name: "Masquer les articles pris",
    });
    await user.click(hide);
    await waitFor(() => expect(hide).toHaveAttribute("aria-pressed", "true"));
    expect(taken("Marché")).not.toBeInTheDocument();
    // A setting of this device, in its local database.
    expect(await db.meta.get("setting:shopping.hide-taken")).toEqual({
      key: "setting:shopping.hide-taken",
      value: "1",
    });
  });

  it("shows the articles added by hand in the order they were added, the new one at the end (ticket #158)", async () => {
    const user = await renderScreen({
      ...buildDemoData(TODAY),
      mealDishes: [],
      shoppingItems: [],
    });
    const field = screen.getByRole("combobox", { name: "Nouvel article" });
    const shown = () =>
      within(toBuy("Sans magasin"))
        .getAllByRole("checkbox")
        .map((box) => box.textContent ?? "");
    const startsWith = (...labels: string[]) =>
      labels.map((label) => expect.stringMatching(new RegExp(`^${label}`)));

    for (const label of ["Yaourts", "Beurre", "Pain"]) {
      await user.type(field, `${label}{Enter}`);
      await screen.findByRole("checkbox", { name: new RegExp(`^${label}`) });
    }
    expect(shown()).toEqual(startsWith("Yaourts", "Beurre", "Pain"));

    await user.type(field, "Ail{Enter}");
    await screen.findByRole("checkbox", { name: /^Ail/ });
    expect(shown()).toEqual(startsWith("Yaourts", "Beurre", "Pain", "Ail"));
  });

  it("adds articles by hand one after the other, in the last store used", async () => {
    const user = await renderScreen();
    const field = screen.getByRole("combobox", { name: "Nouvel article" });

    // Emptied as soon as it is sent: Enter again adds nothing more.
    await user.type(field, "Piles AAA{Enter}{Enter}");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(
      await within(section("Sans magasin")).findByRole("checkbox", {
        name: /^Piles AAA/,
      }),
    ).toHaveTextContent("Ajouté à la main");
    const { shoppingItems } = await readDataset(db);
    expect(
      shoppingItems.filter((item) => item.label === "Piles AAA"),
    ).toHaveLength(1);

    await user.click(
      screen.getByRole("button", {
        name: "Magasin du nouvel article : aucun",
      }),
    );
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    await user.type(field, "Sacs congélation");
    await user.click(
      screen.getByRole("button", { name: "Ajouter Sacs congélation" }),
    );
    expect(
      await within(section("Marché")).findByRole("checkbox", {
        name: /^Sacs congélation/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", {
        name: "Magasin du nouvel article : Marché",
      }),
    ).toBeInTheDocument();
  });

  it("moves an article to another store for this time, and puts it back", async () => {
    const user = await renderScreen();

    await user.click(
      within(section("Marché")).getByRole("button", {
        name: "Options pour Citron",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Citron" });
    expect(within(sheet).getByText("Marché · 1 plat")).toBeInTheDocument();
    expect(
      within(sheet).getByRole("radiogroup", {
        name: "Magasin, pour cette fois",
      }),
    ).toBeInTheDocument();
    expect(
      within(sheet).getByRole("radio", { name: /^Marché/ }),
    ).toHaveTextContent("habituel");
    await user.click(within(sheet).getByRole("radio", { name: "Boulangerie" }));

    expect(
      await screen.findByText(
        "« Citron » déplacé vers Boulangerie, pour cette fois.",
      ),
    ).toBeInTheDocument();
    expect(
      await within(toBuy("Boulangerie")).findByRole("checkbox", {
        name: /^Citron/,
      }),
    ).toHaveTextContent("Déplacé depuis Marché");
    // The ingredient keeps its store in the dish.
    const { dishIngredients, stores } = await readDataset(db);
    const market = stores.find((store) => store.label === "Marché")!;
    expect(
      dishIngredients.find((row) => row.label === "Citron")?.defaultStoreId,
    ).toBe(market.id);

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      await within(toBuy("Marché")).findByRole("checkbox", { name: /^Citron/ }),
    ).toBeInTheDocument();
  });

  it("lists a planned dish without ingredient under its name, to check and move", async () => {
    const data = buildDemoData(TODAY);
    const lasagna = {
      ...newRowDefaults(),
      id: newId(),
      name: "Lasagnes",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
    };
    const planned = mealDishId(TODAY, "dinner", lasagna.id);
    const user = await renderScreen({
      ...data,
      dishes: [...data.dishes, lasagna],
      mealDishes: [
        ...data.mealDishes,
        {
          ...newRowDefaults(),
          id: planned,
          date: TODAY,
          slot: "dinner",
          dishId: lasagna.id,
        },
      ],
    });

    const dish = line(toBuy("Sans magasin"), "Lasagnes");
    expect(dish).toHaveTextContent("Plat à prévoir · Dîner de samedi 19");
    expect(dish).not.toHaveTextContent(/pour Lasagnes/);

    await user.click(dish);
    await waitFor(() =>
      expect(line(taken("Sans magasin")!, "Lasagnes")).toBeChecked(),
    );
    expect((await readDataset(db)).shoppingDishes).toEqual([
      expect.objectContaining({
        id: shoppingDishId(planned),
        mealDishId: planned,
        checked: true,
      }),
    ]);

    await user.click(
      within(section("Sans magasin")).getByRole("button", {
        name: "Options pour Lasagnes",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Lasagnes" });
    expect(
      within(sheet).getByText("Sans magasin · 1 plat"),
    ).toBeInTheDocument();
    expect(within(sheet).getByText("Plat à prévoir")).toBeInTheDocument();
    expect(
      within(sheet).getByRole("radio", { name: /^Sans magasin/ }),
    ).toHaveTextContent("habituel");
    await user.click(within(sheet).getByRole("radio", { name: "Marché" }));

    expect(
      await screen.findByText(
        "« Lasagnes » déplacé vers Marché, pour cette fois.",
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(taken("Marché")).toBeInTheDocument());
    const moved = line(taken("Marché")!, "Lasagnes");
    expect(moved).toHaveTextContent("Déplacé, d’habitude sans magasin");
    expect(moved).toHaveTextContent("Plat à prévoir");
    const market = data.stores.find((store) => store.label === "Marché")!;
    expect((await readDataset(db)).shoppingDishes).toEqual([
      expect.objectContaining({ storeId: market.id, checked: true }),
    ]);
  });

  it("puts a dish without ingredient in the default store, and keeps it in « Sans magasin » when put there", async () => {
    const data = buildDemoData(TODAY);
    const market = data.stores.find((store) => store.label === "Marché")!;
    const lasagna = {
      ...newRowDefaults(),
      id: newId(),
      name: "Lasagnes",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
    };
    const user = await renderScreen({
      ...data,
      dishes: [...data.dishes, lasagna],
      mealDishes: [
        ...data.mealDishes,
        {
          ...newRowDefaults(),
          id: mealDishId(TODAY, "dinner", lasagna.id),
          date: TODAY,
          slot: "dinner",
          dishId: lasagna.id,
        },
      ],
      householdSettings: [
        {
          ...newRowDefaults(),
          id: householdSettingsId(),
          defaultStoreId: market.id,
          defaultStoreChosenAt: "2026-12-18T09:00:00.000Z",
          planLength: null,
          planLengthChosenAt: null,
        },
      ],
    });

    const dish = line(toBuy("Marché"), "Lasagnes");
    expect(dish).toHaveTextContent("Plat à prévoir · Dîner de samedi 19");
    expect(dish).not.toHaveTextContent("Déplacé");

    await user.click(
      within(section("Marché")).getByRole("button", {
        name: "Options pour Lasagnes",
      }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Lasagnes" });
    expect(
      within(sheet).getByRole("radio", { name: /^Marché/ }),
    ).toHaveTextContent("habituel");
    expect(sheet).toHaveTextContent(
      "Pour changer le magasin habituel, choisissez-le dans le plat ; sans magasin choisi, c’est le magasin par défaut de l’écran Magasins.",
    );
    await user.click(
      within(sheet).getByRole("radio", { name: "Sans magasin" }),
    );

    await waitFor(() =>
      expect(line(toBuy("Sans magasin"), "Lasagnes")).toHaveTextContent(
        "Déplacé depuis Marché",
      ),
    );
    expect((await readDataset(db)).shoppingDishes).toEqual([
      expect.objectContaining({ storeId: null, storeOverridden: true }),
    ]);
  });

  it("renames and deletes an article typed by hand from its sheet", async () => {
    const user = await renderScreen();

    await user.click(
      screen.getByRole("button", { name: "Options pour Papier toilette" }),
    );
    const sheet = await screen.findByRole("dialog", {
      name: "Papier toilette",
    });
    const name = within(sheet).getByRole("textbox", {
      name: "Nom de l’article",
    });
    await user.clear(name);
    await user.type(name, "Papier toilette recyclé{Enter}");
    expect(
      await screen.findByRole("checkbox", { name: /^Papier toilette recyclé/ }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", {
        name: "Options pour Papier toilette recyclé",
      }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Supprimer l’article" }),
    );
    // At once, without asking (ticket #123).
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: /^Papier toilette/ }),
      ).not.toBeInTheDocument(),
    );
    // Announced as the other messages.
    expect(
      await screen.findByText(
        "« Papier toilette recyclé » supprimé de la liste.",
      ),
    ).toBeInTheDocument();
    expect(
      screen
        .getByText("« Papier toilette recyclé » supprimé de la liste.")
        .closest("[aria-live]"),
    ).toHaveAttribute("aria-live", "polite");
    // The deletion leaves with the next sync, as any other.
    const item = (await readDataset(db)).shoppingItems.find(
      (row) => row.label === "Papier toilette recyclé",
    );
    expect(item?.deletedAt).not.toBeNull();
    expect(
      (await db.mutations.toArray())
        .filter((mutation) => mutation.rowId === item?.id)
        .map((mutation) => mutation.type),
    ).toContain("delete");

    // The message has the focus; once it is gone, the focus is back in the
    // list, on the article that took the place of the deleted one.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    expect(
      screen.queryByText("« Papier toilette recyclé » supprimé de la liste."),
    ).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute("role", "checkbox"),
    );
    expect(toBuy("Supermarché")).toContainElement(
      document.activeElement as HTMLElement,
    );
  });

  it("puts a deleted article back as it was with « Annuler »", async () => {
    const user = await renderScreen();

    await user.click(
      screen.getByRole("button", { name: "Options pour Baguette" }),
    );
    await user.click(
      await screen.findByRole("button", { name: "Supprimer l’article" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: /^Baguette/ }),
      ).not.toBeInTheDocument(),
    );
    // Announced as the other messages.
    expect(
      await screen.findByText("« Baguette » supprimé de la liste."),
    ).toBeInTheDocument();
    expect(
      screen
        .getByText("« Baguette » supprimé de la liste.")
        .closest("[aria-live]"),
    ).toHaveAttribute("aria-live", "polite");

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    // Same store, still taken, and the focus on it.
    const baguette = await screen.findByRole("checkbox", {
      name: /^Baguette/,
    });
    expect(taken("Boulangerie")).toContainElement(baguette);
    expect(baguette).toBeChecked();
    await waitFor(() => expect(baguette).toHaveFocus());
    const row = (await readDataset(db)).shoppingItems.find(
      (item) => item.label === "Baguette",
    );
    expect(row).toMatchObject({ deletedAt: null, checked: true });
  });

  it("takes an article of the menu out of the list, the menu as it is, and puts it back with « Annuler » (ticket #159)", async () => {
    const data = buildDemoData(TODAY);
    const lasagna = {
      ...newRowDefaults(),
      id: newId(),
      name: "Lasagnes",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
    };
    const user = await renderScreen({
      ...data,
      dishes: [...data.dishes, lasagna],
      mealDishes: [
        ...data.mealDishes,
        {
          ...newRowDefaults(),
          id: mealDishId(TODAY, "dinner", lasagna.id),
          date: TODAY,
          slot: "dinner",
          dishId: lasagna.id,
        },
      ],
    });
    const menuBefore = (await readDataset(db)).mealDishes;
    expect(screen.getByText("33 à acheter · 1 pris")).toBeInTheDocument();

    // An ingredient of a planned dish.
    await user.click(screen.getByRole("button", { name: "Options pour Thym" }));
    const sheet = await screen.findByRole("dialog", { name: "Thym" });
    expect(
      within(sheet).getByText("Le plat reste prévu dans le menu."),
    ).toBeInTheDocument();
    await user.click(
      within(sheet).getByRole("button", { name: "Supprimer l’article" }),
    );
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: /^Thym/ }),
      ).not.toBeInTheDocument(),
    );
    expect(
      await screen.findByText("« Thym » supprimé de la liste."),
    ).toBeInTheDocument();
    expect(screen.getByText("32 à acheter · 1 pris")).toBeInTheDocument();

    // A dish without ingredient.
    await user.click(
      screen.getByRole("button", { name: "Options pour Lasagnes" }),
    );
    const dishSheet = await screen.findByRole("dialog", { name: "Lasagnes" });
    expect(
      within(dishSheet).getByText("Le plat reste prévu dans le menu."),
    ).toBeInTheDocument();
    await user.click(
      within(dishSheet).getByRole("button", { name: "Supprimer l’article" }),
    );
    expect(
      await screen.findByText("« Lasagnes » supprimé de la liste."),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.queryByRole("checkbox", { name: /^Lasagnes/ }),
      ).not.toBeInTheDocument(),
    );
    expect(screen.getByText("31 à acheter · 1 pris")).toBeInTheDocument();
    // The menu is not touched.
    expect((await readDataset(db)).mealDishes).toEqual(menuBefore);

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    expect(
      await screen.findByRole("checkbox", { name: /^Lasagnes/ }),
    ).not.toBeChecked();
    expect(screen.getByText("32 à acheter · 1 pris")).toBeInTheDocument();
    expect((await readDataset(db)).shoppingDishes).toEqual([
      expect.objectContaining({ removed: false }),
    ]);
  });

  it("says nothing of the menu under « Supprimer l’article » for an article typed by hand", async () => {
    const user = await renderScreen();
    await user.click(
      screen.getByRole("button", { name: "Options pour Baguette" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Baguette" });
    expect(
      within(sheet).getByRole("button", { name: "Supprimer l’article" }),
    ).toBeInTheDocument();
    expect(
      within(sheet).queryByText("Le plat reste prévu dans le menu."),
    ).not.toBeInTheDocument();
  });

  describe("« Vider » the taken articles of a store (ticket #162)", () => {
    const clearButton = (store: string) =>
      screen.queryByRole("button", {
        name: `Vider les articles pris de ${store}`,
      });
    /**
     * Clears a store a minute later: at the same millisecond as a check, the
     * purchase wins (`isRemoved`), and the date is frozen here.
     */
    async function clear(
      user: ReturnType<typeof userEvent.setup>,
      store: string,
    ) {
      vi.setSystemTime(new Date(2026, 11, 19, 10, 1));
      await user.click(clearButton(store)!);
    }
    /** Checks articles of « Marché », and waits for them under « Pris ». */
    async function take(
      user: ReturnType<typeof userEvent.setup>,
      ...labels: string[]
    ) {
      for (const label of labels) {
        await user.click(line(toBuy("Marché"), label));
        await waitFor(() =>
          expect(line(taken("Marché")!, label)).toBeChecked(),
        );
      }
    }

    it("is offered only where articles are taken and shown", async () => {
      const user = await renderScreen();
      // « Œufs » is checked in part in one store: nothing taken there.
      expect(clearButton("Boulangerie")).toBeInTheDocument();
      expect(clearButton("Boulangerie")).toHaveTextContent("Vider");
      expect(clearButton("Marché")).toBeNull();
      expect(clearButton("Supermarché")).toBeNull();
      expect(
        screen.queryByRole("button", { name: /sans magasin$/ }),
      ).toBeNull();

      await user.click(
        screen.getByRole("button", { name: "Masquer les articles pris" }),
      );
      await waitFor(() => expect(clearButton("Boulangerie")).toBeNull());
    });

    it("takes them out of the list at once, the other stores and the menu as they are, and « Annuler » puts them all back", async () => {
      const user = await renderScreen();
      await take(user, "Citron", "Ail");
      const before = await readDataset(db);
      const shown = within(taken("Marché")!)
        .getAllByRole("checkbox")
        .map((box) => box.textContent);

      await clear(user, "Marché");

      const message = await screen.findByText(
        "2 articles pris retirés de Marché.",
      );
      expect(screen.queryByRole("alertdialog")).toBeNull();
      expect(message.closest("[aria-live]")).toHaveAttribute(
        "aria-live",
        "polite",
      );
      await waitFor(() => expect(taken("Marché")).not.toBeInTheDocument());
      expect(clearButton("Marché")).toBeNull();
      expect(
        within(section("Marché")).queryByRole("checkbox", { name: /^Citron/ }),
      ).toBeNull();
      expect(line(taken("Boulangerie")!, "Baguette")).toBeChecked();
      expect(screen.getByText("30 à acheter · 1 pris")).toBeInTheDocument();
      const after = await readDataset(db);
      expect(after.mealDishes).toEqual(before.mealDishes);
      expect(after.dishes).toEqual(before.dishes);
      expect(after.dishIngredients).toEqual(before.dishIngredients);

      await user.click(screen.getByRole("button", { name: "Annuler" }));
      await waitFor(() => expect(taken("Marché")).toBeInTheDocument());
      const back = within(taken("Marché")!).getAllByRole("checkbox");
      expect(back.map((box) => box.textContent)).toEqual(shown);
      for (const box of back) expect(box).toBeChecked();
      expect(screen.getByText("30 à acheter · 3 pris")).toBeInTheDocument();
      await waitFor(() => expect(back[0]).toHaveFocus());
    });

    it("gives the focus back to the first article to buy of the store once the message is gone", async () => {
      const data = buildDemoData(TODAY);
      const baguette = data.shoppingItems.find(
        (item) => item.label === "Baguette",
      )!;
      const user = await renderScreen({
        ...data,
        shoppingItems: [
          ...data.shoppingItems,
          // Added before the others, and folded under « Pas urgent ».
          {
            ...baguette,
            id: newId(),
            label: "Farine",
            checked: false,
            checkedAt: null,
            notUrgent: true,
            notUrgentAt: "2026-12-18T09:00:00.000Z",
            createdAt: "2026-01-02T09:00:00.000Z",
          },
        ],
      });
      await clear(user, "Boulangerie");
      await screen.findByText("1 article pris retiré de Boulangerie.");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
      );
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(line(toBuy("Boulangerie"), "Pain de campagne")).toHaveFocus(),
      );
    });

    it("is in a store where everything is taken, once unfolded; cleared, the store leaves the list", async () => {
      const user = await renderScreen();
      await user.click(line(toBuy("Boulangerie"), "Pain de campagne"));
      const folded = await within(section("Boulangerie")).findByRole("button", {
        name: /Tout est pris · 2/,
      });
      expect(clearButton("Boulangerie")).toBeNull();
      await user.click(folded);

      await clear(user, "Boulangerie");
      await screen.findByText("2 articles pris retirés de Boulangerie.");
      await waitFor(() =>
        expect(
          screen.queryByRole("region", { name: /^Boulangerie/ }),
        ).toBeNull(),
      );
    });

    it("still offers a cleared article typed by hand while typing (ticket #139)", async () => {
      const user = await renderScreen();
      await clear(user, "Boulangerie");
      await screen.findByText("1 article pris retiré de Boulangerie.");
      await user.type(
        screen.getByRole("combobox", { name: "Nouvel article" }),
        "bag",
      );
      expect(
        await screen.findByRole("option", { name: "Baguette, Boulangerie" }),
      ).toBeInTheDocument();
    });

    it("lets the person type in the field while the message appears: the suggestions stay open (ticket #174)", async () => {
      const user = await renderScreen();
      const field = screen.getByRole("combobox", { name: "Nouvel article" });
      await clear(user, "Boulangerie");
      await user.click(field);
      await user.keyboard("ba");
      await screen.findByText("1 article pris retiré de Boulangerie.");
      // The message takes the focus 50 ms after it appears: this timer, set
      // later and longer, always ends after that one.
      await act(() => new Promise((resolve) => setTimeout(resolve, 60)));

      expect(field).toHaveFocus();
      await user.keyboard("g");
      expect(field).toHaveValue("bag");
      expect(
        await screen.findByRole("option", { name: "Baguette, Boulangerie" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Annuler" })).toBeVisible();
    });

    it("clears « Sans magasin » too", async () => {
      const user = await renderScreen();
      const box = within(section("Sans magasin")).getAllByRole("checkbox")[0];
      await user.click(box);
      vi.setSystemTime(new Date(2026, 11, 19, 10, 1));
      await user.click(
        await screen.findByRole("button", {
          name: "Vider les articles pris sans magasin",
        }),
      );
      expect(
        await screen.findByText("1 article pris sans magasin retiré."),
      ).toBeInTheDocument();
      await waitFor(() =>
        expect(taken("Sans magasin")).not.toBeInTheDocument(),
      );
    });

    it("says so when nothing could be written, and keeps the articles", async () => {
      const user = await renderScreen();
      db.shoppingItems.hook("updating", () => {
        throw new Error("disk full");
      });
      await clear(user, "Boulangerie");
      expect(
        await screen.findByText(
          "Les articles pris n’ont pas pu être retirés. Réessayez.",
        ),
      ).toBeInTheDocument();
      expect(line(taken("Boulangerie")!, "Baguette")).toBeChecked();
    });
  });

  describe("the articles added by hand before (ticket #139)", () => {
    /** The demo data, with articles bought long ago and a store deleted. */
    function withHistory(): Dataset {
      const data = buildDemoData(TODAY);
      const storeOf = (label: string) =>
        data.stores.find((store) => store.label === label)!.id;
      const closed = {
        ...newRowDefaults(),
        id: newId(),
        label: "Épicerie fermée",
        position: 9,
        deletedAt: "2026-10-01T09:00:00.000Z",
      };
      const bought = (
        label: string,
        storeId: string | null,
        day: string,
        fields: Partial<Dataset["shoppingItems"][number]> = {},
      ) => ({
        ...newRowDefaults(),
        id: newId(),
        kind: "manual" as const,
        label,
        mealDishId: null,
        dishIngredientId: null,
        storeId,
        storeOverridden: false,
        checked: true,
        checkedAt: `${day}T18:00:00.000Z`,
        notUrgent: null,
        notUrgentAt: null,
        removed: null,
        removedAt: null,
        createdAt: `${day}T09:00:00.000Z`,
        updatedAt: `${day}T18:00:00.000Z`,
        ...fields,
      });
      return {
        ...data,
        stores: [...data.stores, closed],
        shoppingItems: [
          ...data.shoppingItems,
          bought("lessive", storeOf("Marché"), "2025-02-03"),
          bought("Lessive", storeOf("Supermarché"), "2026-11-07"),
          bought("Levure boulangère", closed.id, "2026-09-12"),
          // Deleted by hand: a typing error, not offered.
          bought("Lesive", null, "2026-11-07", {
            checked: false,
            checkedAt: null,
            deletedAt: "2026-11-07T09:01:00.000Z",
          }),
        ],
      };
    }

    const suggestions = () =>
      screen.queryByRole("listbox", { name: "Articles déjà ajoutés" });

    it("offers them while typing, chosen with the arrows and Enter", async () => {
      const user = await renderScreen(withHistory());
      const field = screen.getByRole("combobox", { name: "Nouvel article" });
      expect(field).toHaveAttribute("aria-expanded", "false");

      await user.type(field, "le");
      const list = await screen.findByRole("listbox", {
        name: "Articles déjà ajoutés",
      });
      // One article for two writings; neither the deleted one nor
      // « Papier toilette », still to buy; a deleted store is none.
      const options = within(list).getAllByRole("option");
      expect(
        options.map((option) => option.getAttribute("aria-label")),
      ).toEqual(["Lessive, Supermarché", "Levure boulangère, sans magasin"]);
      expect(field).toHaveAttribute("aria-expanded", "true");
      expect(field).toHaveAttribute("aria-controls", list.id);
      // Said by the screen readers.
      expect(screen.getByText("2 suggestions")).toHaveAttribute(
        "role",
        "status",
      );

      await user.keyboard("{ArrowDown}{ArrowDown}");
      expect(field).toHaveAttribute("aria-activedescendant", options[1]!.id);
      expect(options[1]).toHaveAttribute("aria-selected", "true");
      await user.keyboard("{ArrowUp}");
      expect(field).toHaveAttribute("aria-activedescendant", options[0]!.id);
      await user.keyboard("{Enter}");

      expect(field).toHaveValue("");
      expect(field).toHaveFocus();
      expect(
        await within(section("Supermarché")).findByRole("checkbox", {
          name: /^Lessive/,
        }),
      ).toHaveTextContent("Ajouté à la main");
      // Still to buy now: no longer offered.
      await user.type(field, "less");
      expect(suggestions()).not.toBeInTheDocument();
      expect(field).toHaveAttribute("aria-expanded", "false");
    });

    it("closes with Escape, and opens again with the down arrow", async () => {
      const user = await renderScreen(withHistory());
      const field = screen.getByRole("combobox", { name: "Nouvel article" });

      await user.type(field, "lev");
      expect(await screen.findByRole("option")).toHaveAccessibleName(
        "Levure boulangère, sans magasin",
      );
      await user.keyboard("{Escape}");
      expect(suggestions()).not.toBeInTheDocument();
      expect(field).toHaveValue("lev");

      await user.keyboard("{ArrowDown}");
      expect(field).toHaveAttribute(
        "aria-activedescendant",
        screen.getByRole("option").id,
      );
      // Enter with no suggestion chosen adds the text typed.
      await user.keyboard("{ArrowUp}{Enter}");
      expect(
        await within(section("Sans magasin")).findByRole("checkbox", {
          name: /^lev/,
        }),
      ).toBeInTheDocument();
    });

    it("adds the text typed on Enter, not the suggestion under the pointer", async () => {
      const user = await renderScreen(withHistory());
      const field = screen.getByRole("combobox", { name: "Nouvel article" });

      await user.type(field, "less");
      const option = await screen.findByRole("option", {
        name: "Lessive, Supermarché",
      });
      await user.hover(option);
      expect(option).toHaveAttribute("aria-selected", "false");
      expect(field).not.toHaveAttribute("aria-activedescendant");
      await user.keyboard("{Enter}");

      expect(
        await within(section("Sans magasin")).findByRole("checkbox", {
          name: /^less/,
        }),
      ).toBeInTheDocument();
      const { shoppingItems } = await readDataset(db);
      expect(
        shoppingItems.filter((item) => item.label === "less"),
      ).toMatchObject([{ storeId: null }]);
      // Only the two old ones: the suggestion was not added.
      expect(
        shoppingItems.filter((item) => item.label?.toLowerCase() === "lessive"),
      ).toHaveLength(2);
    });

    it("adds a suggestion pressed to the store just chosen", async () => {
      const user = await renderScreen(withHistory());
      const field = screen.getByRole("combobox", { name: "Nouvel article" });

      await user.click(
        screen.getByRole("button", {
          name: "Magasin du nouvel article : aucun",
        }),
      );
      await user.click(await screen.findByRole("radio", { name: "Marché" }));
      await user.type(field, "less");
      await user.click(
        await screen.findByRole("option", { name: "Lessive, Marché" }),
      );

      expect(field).toHaveValue("");
      expect(field).toHaveFocus();
      expect(
        await within(section("Marché")).findByRole("checkbox", {
          name: /^Lessive/,
        }),
      ).toBeInTheDocument();
      const { shoppingItems } = await readDataset(db);
      expect(
        shoppingItems.filter(
          (item) => item.label === "Lessive" && item.createdAt === null,
        ),
      ).toHaveLength(1);

      // The next one goes back to its own store.
      await user.type(field, "lev");
      expect(
        await screen.findByRole("option", {
          name: "Levure boulangère, sans magasin",
        }),
      ).toBeInTheDocument();
    });
  });

  describe("a list pasted as text (ticket #136)", () => {
    const PASTED = [
      "- [ ] Farine",
      "- [x] Sucre",
      "Œufs",
      "",
      "* [ ] Beurre doux",
      "✓ Lait",
      "1. Yaourts nature",
      "- [ ] farine",
      "Baguette",
      `- [ ] ${"Très long ".repeat(13)}`,
    ].join("\n");

    async function openImport(user: ReturnType<typeof userEvent.setup>) {
      await user.click(
        screen.getByRole("button", { name: "Importer une liste" }),
      );
      return screen.findByRole("dialog", { name: "Importer une liste" });
    }

    it("adds the articles to buy to the store chosen, then takes back exactly them with « Annuler »", async () => {
      const user = await renderScreen();
      const data = await readDataset(db);
      const before = new Set(data.shoppingItems.map((item) => item.id));
      const bakery = data.stores.find((store) => store.label === "Boulangerie");
      const dialog = await openImport(user);
      const preview = within(dialog).getByRole("status");
      expect(preview).toHaveTextContent("Aucun article à importer");
      expect(
        within(dialog).getByRole("button", { name: "Importer" }),
      ).toBeDisabled();

      await user.click(
        within(dialog).getByRole("textbox", { name: "Liste à importer" }),
      );
      await user.paste(PASTED);
      expect(preview).toHaveTextContent(
        [
          "5 articles à importer",
          "2 lignes cochées ignorées",
          "1 ligne trop longue (plus de 120 caractères), non importée",
          "1 doublon réuni",
        ].join(""),
      );
      await user.click(
        within(dialog).getByRole("button", {
          name: "Magasin des articles importés : aucun",
        }),
      );
      await user.click(
        await screen.findByRole("radio", { name: "Boulangerie" }),
      );
      await user.click(
        within(dialog).getByRole("button", { name: "Importer 5 articles" }),
      );

      expect(
        await screen.findByText("5 articles ajoutés à Boulangerie."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      for (const label of ["Farine", "Œufs", "Beurre doux", "Yaourts nature"]) {
        expect(
          await within(section("Boulangerie")).findByRole("checkbox", {
            name: new RegExp(`^${label}`),
          }),
        ).toHaveTextContent("Ajouté à la main");
      }
      const added = (await readDataset(db)).shoppingItems.filter(
        (item) => !before.has(item.id),
      );
      expect(
        added
          .map(({ kind, label, storeId }) => ({ kind, label, storeId }))
          .sort((a, b) => a.label!.localeCompare(b.label!, "fr")),
      ).toEqual(
        ["Baguette", "Beurre doux", "Farine", "Œufs", "Yaourts nature"].map(
          (label) => ({ kind: "manual", label, storeId: bakery!.id }),
        ),
      );
      // The same store for the next article typed by hand.
      expect(
        screen.getByRole("button", {
          name: "Magasin du nouvel article : Boulangerie",
        }),
      ).toBeInTheDocument();

      await user.click(screen.getByRole("button", { name: "Annuler" }));
      await waitFor(() =>
        expect(
          screen.queryByRole("checkbox", { name: /^Farine/ }),
        ).not.toBeInTheDocument(),
      );
      const after = (await readDataset(db)).shoppingItems;
      expect(
        after.filter((item) => item.deletedAt !== null).map((item) => item.id),
      ).toEqual(added.map((item) => item.id));
      // The Baguette that was there stays, taken.
      expect(line(taken("Boulangerie")!, "Baguette")).toBeChecked();
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: "Nouvel article" }),
        ).toHaveFocus(),
      );
    });

    it("keeps the pasted text nowhere", async () => {
      const user = await renderScreen();
      let dialog = await openImport(user);
      await user.click(
        within(dialog).getByRole("textbox", { name: "Liste à importer" }),
      );
      await user.paste(PASTED);
      await user.click(
        within(dialog).getByRole("button", { name: "Importer 5 articles" }),
      );
      await screen.findByText("5 articles ajoutés, sans magasin.");

      dialog = await openImport(user);
      expect(
        within(dialog).getByRole("textbox", { name: "Liste à importer" }),
      ).toHaveValue("");
      // Neither the lines left out nor the text: only the articles added.
      for (const table of db.tables) {
        const rows = JSON.stringify(await table.toArray());
        expect(rows).not.toContain("Sucre");
        expect(rows).not.toContain("- [ ]");
      }
    });

    it("gives the focus back to its button when closed", async () => {
      const user = await renderScreen();
      const dialog = await openImport(user);
      await user.click(within(dialog).getByRole("button", { name: "Fermer" }));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Importer une liste" }),
        ).toHaveFocus(),
      );
    });
  });

  it("explains where the list comes from when it is empty", async () => {
    const data = buildDemoData(TODAY);
    await renderScreen({ ...data, mealDishes: [], shoppingItems: [] });

    expect(
      screen.getByRole("heading", { name: "Rien à acheter pour l’instant" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Prévoir un repas" }),
    ).toHaveAttribute("href", "/");
    expect(screen.getByText("Rien à acheter")).toBeInTheDocument();
    expect(
      screen.getByRole("combobox", { name: "Nouvel article" }),
    ).toBeInTheDocument();
  });
});
