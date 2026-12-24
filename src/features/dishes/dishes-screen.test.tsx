import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { advanceCursor, storeMembers } from "@/lib/local-db/meta";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createLocalStore } from "@/lib/local-db/store";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { formatConflictDate } from "./dish-text";
import { DishesScreen } from "./dishes-screen";

// The demo week starts today: the gratin is planned for tonight's dinner.
const demo = () => buildDemoData(toCivilDate(new Date()));
const dishIdOf = (data: Dataset, name: string) =>
  data.dishes.find((dish) => dish.name === name)!.id;

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

/** The screen on a phone: the list (the table is in `dishes-table.test.tsx`). */
async function renderScreen(data?: Dataset) {
  stubScreenWidth(390);
  if (data) await seedLocalDb(db, data);
  const user = userEvent.setup();
  // Synchronised, as nominally: a change waiting for the server is marked
  // only while the sync is not up to date.
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  return user;
}

const dishList = () => screen.findByRole("list", { name: "Plats" });

/** Text of each line of the list, in order. */
async function rows(): Promise<string[]> {
  const list = await dishList();
  return within(list)
    .getAllByRole("button")
    .map((row) => row.textContent ?? "");
}

/** The line of a dish: its gesture opens the form of the dish. */
const row = (dish: string) =>
  screen.findByRole("button", { name: `Modifier ${dish}` });

async function openForm(
  user: ReturnType<typeof userEvent.setup>,
  dish: string,
) {
  await user.click(await row(dish));
  return screen.findByRole("dialog", { name: "Modifier le plat" });
}

/** The ingredients of a form, with their store, in order. */
const ingredientStores = (form: HTMLElement) =>
  within(form)
    .getAllByRole("button", { name: /^Magasin de / })
    .map((button) => button.getAttribute("aria-label"));

const save = (user: ReturnType<typeof userEvent.setup>) =>
  user.click(screen.getByRole("button", { name: "Enregistrer" }));

async function liveDishes() {
  const { dishes } = await readDataset(db);
  return dishes.filter((dish) => dish.deletedAt === null);
}

describe("the list of dishes", () => {
  it("invites to add a first dish when there is none", async () => {
    const user = await renderScreen();

    expect(
      await screen.findByRole("heading", {
        name: "Votre carnet de plats est vide",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText("Aucun plat pour l’instant")).toBeInTheDocument();
    expect(screen.queryByRole("searchbox")).not.toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Ajouter un premier plat" }),
    );
    expect(
      await screen.findByRole("dialog", { name: "Nouveau plat" }),
    ).toBeInTheDocument();
  });

  it("shows the dishes in alphabetical order with categories and ingredients", async () => {
    await renderScreen(demo());

    const lines = await rows();
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe("Curry de lentillesMijoté4 ingrédients");
    // A main says nothing of its course; a starter or a dessert does.
    expect(lines[1]).toBe("Gratin dauphinoisAu four4 ingrédients");
    expect(lines[2]).toBe("Mousse au chocolatDessertFroid2 ingrédients");
    expect(lines[8]).toBe("Salade niçoiseRapideFroid5 ingrédients");
    expect(lines[10]).toBe("TabouléEntréeFroid5 ingrédients");
    expect(screen.getByText("11 plats")).toBeInTheDocument();
    expect(screen.getByText("4 catégories")).toBeInTheDocument();
  });

  it("searches by name without minding accents or capitals", async () => {
    const user = await renderScreen(demo());
    await dishList();

    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
      "pates",
    );

    await waitFor(async () =>
      expect(await rows()).toEqual(["Pâtes à la carbonaraRapide4 ingrédients"]),
    );
    expect(screen.getByText(/1 plat sur 11/)).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Effacer la recherche" }),
    );
    await waitFor(async () => expect(await rows()).toHaveLength(11));
    expect(screen.queryByText(/sur 10/)).not.toBeInTheDocument();
  });

  it("filters on several categories at once, keeping the dishes that have them all (ticket #154)", async () => {
    const user = await renderScreen(demo());
    const filter = await screen.findByRole("group", {
      name: "Filtrer par catégorie",
    });
    const chip = (name: string) => within(filter).getByRole("button", { name });
    const pressed = () =>
      within(filter)
        .getAllByRole("button", { pressed: true })
        .map((button) => button.textContent);
    expect(pressed()).toEqual(["Tous"]);

    await user.click(chip("Froid"));
    await waitFor(async () =>
      expect(await rows()).toEqual([
        "Mousse au chocolatDessertFroid2 ingrédients",
        "Salade niçoiseRapideFroid5 ingrédients",
        "TabouléEntréeFroid5 ingrédients",
      ]),
    );
    expect(pressed()).toEqual(["Froid"]);
    expect(screen.getByText(/3 plats sur 11/)).toBeInTheDocument();

    // A second one narrows the list: Taboulé is cold, not quick.
    await user.click(chip("Rapide"));
    await waitFor(async () =>
      expect(await rows()).toEqual(["Salade niçoiseRapideFroid5 ingrédients"]),
    );
    // The chips keep their order.
    expect(pressed()).toEqual(["Rapide", "Froid"]);
    expect(screen.getByText(/1 plat sur 11/)).toBeInTheDocument();

    // Unchecked, by keyboard: the other one stays.
    chip("Rapide").focus();
    await user.keyboard(" ");
    await waitFor(async () => expect(await rows()).toHaveLength(3));
    expect(pressed()).toEqual(["Froid"]);

    // The last one unchecked: back to « Tous ».
    await user.click(chip("Froid"));
    await waitFor(async () => expect(await rows()).toHaveLength(11));
    expect(pressed()).toEqual(["Tous"]);

    // « Tous » clears them all.
    await user.click(chip("Froid"));
    await user.click(chip("Rapide"));
    await waitFor(async () => expect(await rows()).toHaveLength(1));
    await user.click(chip("Tous"));
    await waitFor(async () => expect(await rows()).toHaveLength(11));
    expect(pressed()).toEqual(["Tous"]);

    // Nothing has them all: every category is named.
    await user.click(chip("Froid"));
    await user.click(chip("Au four"));
    expect(
      await screen.findByRole("heading", {
        name: "Aucun plat dans «\u00a0Froid\u00a0» et «\u00a0Au four\u00a0»",
      }),
    ).toBeVisible();
    expect(
      screen.getByText(
        "Les plats rangés dans toutes ces catégories s’afficheront ici.",
      ),
    ).toBeVisible();
  });

  it("drops from the filter a category deleted meanwhile, and keeps the others (ticket #154)", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const filter = await screen.findByRole("group", {
      name: "Filtrer par catégorie",
    });
    const chip = (name: string) => within(filter).getByRole("button", { name });
    await user.click(chip("Froid"));
    await user.click(chip("Rapide"));
    await waitFor(async () => expect(await rows()).toHaveLength(1));

    // Deleted on another device, say.
    const quick = data.categories.find((item) => item.label === "Rapide")!.id;
    await createLocalStore(db).categories.remove(quick);

    await waitFor(async () => expect(await rows()).toHaveLength(3));
    expect(
      within(filter).queryByRole("button", { name: "Rapide" }),
    ).not.toBeInTheDocument();
    expect(chip("Froid")).toHaveAttribute("aria-pressed", "true");
    expect(chip("Tous")).toHaveAttribute("aria-pressed", "false");

    await user.click(chip("Froid"));
    await waitFor(async () => expect(await rows()).toHaveLength(11));
    expect(chip("Tous")).toHaveAttribute("aria-pressed", "true");
  });

  it("filters by course, with the search and the category, and keeps it over the form", async () => {
    const user = await renderScreen(demo());
    const courses = await screen.findByRole("group", {
      name: "Filtrer par type",
    });
    const chip = (name: string) =>
      within(courses).getByRole("button", { name });
    expect(chip("Tous")).toHaveAttribute("aria-pressed", "true");

    await user.click(chip("Entrées"));
    expect(await rows()).toEqual([
      "Soupe de potironEntréeMijoté3 ingrédients",
      "TabouléEntréeFroid5 ingrédients",
    ]);
    expect(screen.getByText(/2 plats sur 11/)).toBeInTheDocument();

    // With the search…
    await user.type(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
      "tab",
    );
    await waitFor(async () =>
      expect(await rows()).toEqual(["TabouléEntréeFroid5 ingrédients"]),
    );
    // …kept while a dish is opened and closed.
    const form = await openForm(user, "Taboulé");
    await user.click(
      within(form).getByRole("button", { name: "Fermer sans enregistrer" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(await rows()).toEqual(["TabouléEntréeFroid5 ingrédients"]);
    expect(chip("Entrées")).toHaveAttribute("aria-pressed", "true");

    // With a category that has none of them.
    await user.clear(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
    );
    await user.click(
      within(
        screen.getByRole("group", { name: "Filtrer par catégorie" }),
      ).getByRole("button", { name: "Rapide" }),
    );
    expect(
      await screen.findByRole("heading", {
        name: "Aucun plat parmi les entrées de «\u00a0Rapide\u00a0»",
      }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Tout afficher" }));
    expect(await rows()).toHaveLength(11);
    expect(chip("Tous")).toHaveAttribute("aria-pressed", "true");
  });

  it("offers to create the dish searched for when nothing matches", async () => {
    const user = await renderScreen(demo());
    await dishList();

    await user.type(screen.getByRole("searchbox"), "tajine");

    expect(
      await screen.findByRole("heading", {
        name: "Aucun plat nommé «\u00a0tajine\u00a0»",
      }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list", { name: "Plats" })).toBeNull();

    await user.click(
      screen.getByRole("button", { name: "Créer «\u00a0Tajine\u00a0»" }),
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
    expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Tajine",
    );
  });

  it("flags a conflict copy right after its original", async () => {
    const data = demo();
    const conflictAt = "2026-12-18T18:42:00.000Z";
    data.dishes.push({
      ...data.dishes[0],
      id: newId(),
      // Alone, this name would be sorted after "Taboulé".
      name: "Tian de pommes de terre",
      conflictOf: dishIdOf(data, "Gratin dauphinois"),
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt,
    });
    const user = await renderScreen(data);
    const flag = `Conflit · ${formatConflictDate(conflictAt)}`;

    const lines = await rows();
    expect(lines[1]).toMatch(/^Gratin dauphinois/);
    expect(lines[2]).toBe(
      `Tian de pommes de terre${flag}Le nom seul, sans ses ingrédients`,
    );
    expect(lines[4]).toMatch(/^Omelette/);

    // The line says it is in conflict, and so does its form.
    const copy = await row("Tian de pommes de terre");
    expect(copy).toHaveAccessibleDescription(
      `${flag} Le nom seul, sans ses ingrédients`,
    );
    await user.click(copy);
    const form = await screen.findByRole("dialog", {
      name: "Modifier le plat",
    });
    expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Tian de pommes de terre",
    );
    expect(within(form).getByText(flag)).toBeInTheDocument();
    expect(within(form).getByRole("note")).toHaveTextContent(
      "Version conservée à part.",
    );

    // The other version opens in its form as well.
    await user.click(
      within(form).getByRole("button", { name: "Voir l’autre version" }),
    );
    await waitFor(() =>
      expect(
        within(
          screen.getByRole("dialog", { name: "Modifier le plat" }),
        ).getByRole("textbox", { name: "Nom" }),
      ).toHaveValue("Gratin dauphinois"),
    );
  });

  it("flags a dish kept in spite of a deletion, with the author's name", async () => {
    const data = demo();
    const conflictAt = "2026-12-18T18:42:00.000Z";
    const author = newId();
    Object.assign(
      data.dishes.find((dish) => dish.name === "Taboulé")!,
      {
        conflictKind: "delete",
        conflictBy: author,
        conflictAt,
      },
    );
    await storeMembers(db, [{ id: author, displayName: "Camille" }]);
    await renderScreen(data);

    await waitFor(async () =>
      expect((await rows())[10]).toBe(
        `TabouléConflit · suppression par Camille, ${formatConflictDate(conflictAt)}EntréeFroid5 ingrédients`,
      ),
    );
  });
});

describe("a dish opened from the list", () => {
  it("opens straight in its form, and closes back to the list as it was", async () => {
    const user = await renderScreen(demo());
    await user.type(
      await screen.findByRole("searchbox", { name: "Rechercher un plat" }),
      "poulet",
    );
    await user.click(screen.getByRole("button", { name: "Au four" }));

    const line = await row("Poulet rôti et légumes");
    expect(line).toHaveAccessibleDescription("Au four 4 ingrédients");
    await user.click(line);

    const form = await screen.findByRole("dialog", {
      name: "Modifier le plat",
    });
    expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Poulet rôti et légumes",
    );
    expect(
      within(form).getByRole("button", { name: "Au four" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(ingredientStores(form)).toEqual([
      "Magasin de Poulet fermier : Marché",
      "Magasin de Carottes : Marché",
      "Magasin de Pommes de terre : Marché",
      "Magasin de Thym : aucun",
    ]);

    await user.click(
      within(form).getByRole("button", { name: "Fermer sans enregistrer" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    // The search and the filter are as they were, and so is the focus.
    expect(
      screen.getByRole("searchbox", { name: "Rechercher un plat" }),
    ).toHaveValue("poulet");
    expect(screen.getByRole("button", { name: "Au four" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(await rows()).toEqual([
      "Poulet rôti et légumesAu four4 ingrédients",
    ]);
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Modifier Poulet rôti et légumes" }),
      ).toHaveFocus(),
    );
  });
});

describe("the form of a dish", () => {
  it("creates a dish with categories, ingredients and stores", async () => {
    const user = await renderScreen(demo());
    await dishList();
    await user.click(
      screen.getAllByRole("button", { name: "Nouveau plat" })[0],
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
    const name = within(form).getByRole("textbox", { name: "Nom" });
    await waitFor(() => expect(name).toHaveFocus());

    // Enter goes from the name to the ingredients, then chains them.
    await user.keyboard("Tajine d’agneau{Enter}");
    const draft = within(form).getByRole("textbox", {
      name: "Nouvel ingrédient",
    });
    expect(draft).toHaveFocus();
    await user.keyboard("Agneau{Enter}");
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("");

    // The first line has no store; choose one among those of the household.
    await user.click(
      within(form).getByRole("button", { name: "Magasin de Agneau : aucun" }),
    );
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument(),
    );

    // The next line takes the store of the previous one.
    expect(
      within(form).getByRole("button", {
        name: "Magasin du nouvel ingrédient : Marché",
      }),
    ).toBeInTheDocument();
    await user.click(draft);
    await user.keyboard("Abricots secs{Enter}");
    expect(
      within(form).getByRole("button", {
        name: "Magasin de Abricots secs : Marché",
      }),
    ).toBeInTheDocument();

    // A store created on the spot is chosen for the line.
    await user.keyboard("Ras el-hanout{Enter}");
    await user.click(
      within(form).getByRole("button", {
        name: "Magasin de Ras el-hanout : Marché",
      }),
    );
    await user.type(
      await screen.findByRole("textbox", { name: "Nouveau magasin" }),
      "Épicerie{Enter}",
    );
    expect(
      await within(form).findByRole("button", {
        name: "Magasin de Ras el-hanout : Épicerie",
      }),
    ).toBeInTheDocument();
    // The other lines keep theirs.
    expect(
      within(form).getByRole("button", {
        name: "Magasin de Abricots secs : Marché",
      }),
    ).toBeInTheDocument();

    await user.click(within(form).getByRole("button", { name: "Mijoté" }));
    await user.click(within(form).getByRole("button", { name: "Au four" }));
    await user.click(within(form).getByRole("button", { name: "Au four" }));
    expect(
      within(form).getByRole("button", { name: "Mijoté" }),
    ).toHaveAttribute("aria-pressed", "true");
    // A text left in the adding line is saved too.
    await user.type(draft, "Semoule");
    await save(user);

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(async () =>
      expect((await rows())[11]).toBe("Tajine d’agneauMijoté4 ingrédients"),
    );
    expect(screen.getByText("12 plats")).toBeInTheDocument();

    expect(ingredientStores(await openForm(user, "Tajine d’agneau"))).toEqual([
      "Magasin de Agneau : Marché",
      "Magasin de Abricots secs : Marché",
      "Magasin de Ras el-hanout : Épicerie",
      "Magasin de Semoule : Épicerie",
    ]);
  });

  it("chains ingredients with the « + », the cursor staying in the line (ticket #178)", async () => {
    const user = await renderScreen(demo());
    await dishList();
    await user.click(
      screen.getAllByRole("button", { name: "Nouveau plat" })[0],
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
    await user.type(
      within(form).getByRole("textbox", { name: "Nom" }),
      "Tarte aux pommes",
    );
    const add = within(form).getByRole("button", {
      name: "Ajouter l’ingrédient",
    });
    const draft = within(form).getByRole("textbox", {
      name: "Nouvel ingrédient",
    });
    // The button comes before the field.
    expect(
      add.compareDocumentPosition(draft) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const left = vi.fn();
    draft.addEventListener("blur", left);

    await user.click(draft);
    await user.keyboard("Pâte brisée");
    await user.click(add);
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("");
    expect(
      within(form).getByText("Pâte brisée ajouté, 1 ingrédient"),
    ).toHaveAttribute("aria-live", "polite");
    // The keyboard of a phone closes as soon as the field loses the focus,
    // even for an instant.
    expect(left).not.toHaveBeenCalled();

    await user.click(
      within(form).getByRole("button", {
        name: "Magasin de Pâte brisée : aucun",
      }),
    );
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup")).not.toBeInTheDocument(),
    );

    await user.click(draft);
    left.mockClear();
    await user.keyboard("  Pommes ");
    await user.click(add);
    expect(draft).toHaveFocus();
    expect(
      within(form).getByText("Pommes ajouté, 2 ingrédients"),
    ).toBeInTheDocument();
    await user.keyboard("Cannelle");
    await user.click(add);
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("");
    expect(left).not.toHaveBeenCalled();
    // Each line takes the store of the previous one.
    expect(ingredientStores(form)).toEqual([
      "Magasin de Pâte brisée : Marché",
      "Magasin de Pommes : Marché",
      "Magasin de Cannelle : Marché",
    ]);

    await save(user);
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(ingredientStores(await openForm(user, "Tarte aux pommes"))).toEqual([
      "Magasin de Pâte brisée : Marché",
      "Magasin de Pommes : Marché",
      "Magasin de Cannelle : Marché",
    ]);
  });

  it("puts the cursor in the empty line with the « + », and adds nothing (ticket #178)", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Taboulé");
    const add = within(form).getByRole("button", {
      name: "Ajouter l’ingrédient",
    });
    const draft = within(form).getByRole("textbox", {
      name: "Nouvel ingrédient",
    });
    const before = ingredientStores(form);

    await user.click(add);
    expect(draft).toHaveFocus();
    // Spaces are not an ingredient, for the « + » nor for Enter.
    await user.keyboard("  ");
    await user.click(add);
    expect(draft).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(draft).toHaveFocus();
    expect(ingredientStores(form)).toEqual(before);
    expect(within(form).queryByText(/ajouté/)).not.toBeInTheDocument();
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("adds with Enter as with the « + », and announces the same ingredient again (ticket #178)", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Mousse au chocolat");
    const draft = within(form).getByRole("textbox", {
      name: "Nouvel ingrédient",
    });

    await user.click(draft);
    await user.keyboard("Vanille{Enter}");
    expect(draft).toHaveFocus();
    expect(draft).toHaveValue("");
    expect(
      within(form).getByText("Vanille ajouté, 3 ingrédients"),
    ).toBeInTheDocument();

    await user.click(
      within(form).getByRole("button", { name: "Supprimer Vanille" }),
    );
    await user.click(draft);
    await user.keyboard("V");
    expect(within(form).queryByText(/ajouté/)).not.toBeInTheDocument();
    await user.keyboard("anille");
    // From the keyboard, on the button itself.
    within(form).getByRole("button", { name: "Ajouter l’ingrédient" }).focus();
    await user.keyboard("{Enter}");
    expect(draft).toHaveFocus();
    expect(
      within(form).getByText("Vanille ajouté, 3 ingrédients"),
    ).toBeInTheDocument();
  });

  it("chooses, changes and takes off the store of a dish without ingredient (ticket #124)", async () => {
    const user = await renderScreen(demo());
    await dishList();
    await user.click(
      screen.getAllByRole("button", { name: "Nouveau plat" })[0],
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });
    await user.type(
      within(form).getByRole("textbox", { name: "Nom" }),
      "Pizza",
    );

    // Offered while the dish has no ingredient, and said what it is for.
    const group = within(form).getByRole("group", { name: "Magasin du plat" });
    expect(group).toHaveAccessibleDescription(
      "Sans ingrédient, le plat lui-même figure dans la liste de courses, rangé dans ce magasin. Sans magasin choisi, il va dans le magasin par défaut.",
    );
    const draft = within(form).getByRole("textbox", {
      name: "Nouvel ingrédient",
    });
    await user.type(draft, "Pâte");
    expect(
      within(form).queryByRole("group", { name: "Magasin du plat" }),
    ).toBeNull();
    await user.clear(draft);

    await user.click(
      within(form).getByRole("button", { name: "Magasin du plat : aucun" }),
    );
    expect(
      await screen.findByRole("radiogroup", { name: "Magasin de Pizza" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: "Boulangerie" }));
    expect(
      await within(form).findByRole("button", {
        name: "Magasin du plat : Boulangerie",
      }),
    ).toBeInTheDocument();
    await save(user);

    await waitFor(async () =>
      expect(await rows()).toContain("PizzaAucun ingrédient · Boulangerie"),
    );
    const { stores } = await readDataset(db);
    const baker = stores.find((store) => store.label === "Boulangerie")!;
    expect(
      (await liveDishes()).find((dish) => dish.name === "Pizza"),
    ).toMatchObject({ defaultStoreId: baker.id });

    // Taken off: the dish has no store of its own any more.
    const again = await openForm(user, "Pizza");
    await user.click(
      within(again).getByRole("button", {
        name: "Magasin du plat : Boulangerie",
      }),
    );
    await user.click(
      await screen.findByRole("radio", { name: "Sans magasin" }),
    );
    await save(user);
    await waitFor(async () =>
      expect(await rows()).toContain("PizzaAucun ingrédient"),
    );
    expect(
      (await liveDishes()).find((dish) => dish.name === "Pizza"),
    ).toMatchObject({ defaultStoreId: null });
  });

  it("creates a category on the fly, checked for the dish", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Taboulé");
    const categories = within(form).getByRole("group", { name: "Catégories" });

    await user.click(
      within(categories).getByRole("button", { name: "Nouvelle catégorie" }),
    );
    const field = within(categories).getByRole("textbox", {
      name: "Nom de la nouvelle catégorie",
    });
    expect(field).toHaveFocus();
    // Enter adds the category: it does not save the dish.
    await user.keyboard("Végé{Enter}");

    const chip = await within(categories).findByRole("button", {
      name: "Végé",
    });
    expect(chip).toHaveAttribute("aria-pressed", "true");
    expect(
      within(categories).getByRole("button", { name: "Nouvelle catégorie" }),
    ).toHaveFocus();
    expect(screen.getByRole("dialog", { name: "Modifier le plat" })).toBe(form);

    // A name already taken checks the existing category.
    await user.click(
      within(categories).getByRole("button", { name: "Nouvelle catégorie" }),
    );
    await user.keyboard(" rapide {Enter}");
    expect(
      within(categories).getByRole("button", { name: "Rapide" }),
    ).toHaveAttribute("aria-pressed", "true");

    await save(user);
    await waitFor(async () =>
      expect((await rows())[10]).toBe(
        "TabouléEntréeRapideFroidVégé5 ingrédients",
      ),
    );
    const { categories: stored } = await readDataset(db);
    expect(stored.filter((category) => category.label === "Végé")).toEqual([
      expect.objectContaining({ color: "sand", icon: null }),
    ]);
  });

  it("gives up a new category with Escape, the form staying open", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Taboulé");

    await user.click(
      within(form).getByRole("button", { name: "Nouvelle catégorie" }),
    );
    await user.keyboard("Plat du dimanche{Escape}");

    expect(
      within(form).queryByRole("textbox", {
        name: "Nom de la nouvelle catégorie",
      }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("dialog", { name: "Modifier le plat" })).toBe(form);
    const { categories } = await readDataset(db);
    expect(categories).toHaveLength(4);
  });

  it("requires a name", async () => {
    const user = await renderScreen();
    await user.click(
      await screen.findByRole("button", { name: "Ajouter un premier plat" }),
    );
    const form = await screen.findByRole("dialog", { name: "Nouveau plat" });

    await save(user);

    const name = within(form).getByRole("textbox", { name: "Nom" });
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "Donnez un nom au plat.",
    );
    expect(name).toBeInvalid();
    expect(name).toHaveAccessibleDescription("Donnez un nom au plat.");
    expect(name).toHaveFocus();
    expect(await liveDishes()).toHaveLength(0);

    await user.keyboard("Soupe");
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("makes a main of a new dish, and changes the course of a dish", async () => {
    const data = demo();
    const user = await renderScreen(data);
    await user.click(
      await screen.findByRole("button", { name: "Nouveau plat" }),
    );
    const created = await screen.findByRole("dialog", { name: "Nouveau plat" });
    const type = within(created).getByRole("group", { name: "Type" });
    expect(within(type).getByRole("radio", { name: "Plat" })).toBeChecked();
    await user.click(
      within(created).getByRole("button", { name: "Fermer sans enregistrer" }),
    );

    const form = await openForm(user, "Gratin dauphinois");
    expect(within(form).getByRole("radio", { name: "Plat" })).toBeChecked();
    await user.click(within(form).getByRole("radio", { name: "Entrée" }));
    expect(within(form).getByRole("radio", { name: "Entrée" })).toBeChecked();
    // The arrows move the choice, as in any group of radio buttons.
    await user.keyboard("{ArrowRight}");
    expect(within(form).getByRole("radio", { name: "Plat" })).toBeChecked();
    await user.keyboard("{ArrowRight}");
    expect(within(form).getByRole("radio", { name: "Dessert" })).toBeChecked();
    await save(user);

    const dishId = dishIdOf(data, "Gratin dauphinois");
    await waitFor(async () =>
      expect((await db.dishes.get(dishId))?.course).toBe("dessert"),
    );
    await waitFor(async () =>
      expect(await row("Gratin dauphinois")).toHaveTextContent(
        "Gratin dauphinoisDessertAu four4 ingrédients",
      ),
    );
  });

  it("saves the link of the recipe, completed with https, and opens it from the form", async () => {
    const data = demo();
    const user = await renderScreen(data);
    let form = await openForm(user, "Gratin dauphinois");
    // No link yet: nothing to open.
    expect(
      within(form).queryByRole("link", { name: /Ouvrir la recette/ }),
    ).not.toBeInTheDocument();

    const field = within(form).getByRole("textbox", {
      name: "Lien de la recette",
    });
    expect(field).toHaveAttribute("type", "url");
    expect(field).toHaveAccessibleDescription(
      "Facultatif. L’adresse de la page où se trouve la recette.",
    );
    await user.type(field, "www.example.test/gratin");
    await save(user);

    const dishId = dishIdOf(data, "Gratin dauphinois");
    await waitFor(async () =>
      expect((await db.dishes.get(dishId))?.recipeUrl).toBe(
        "https://www.example.test/gratin",
      ),
    );
    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );

    form = await openForm(user, "Gratin dauphinois");
    expect(
      within(form).getByRole("textbox", { name: "Lien de la recette" }),
    ).toHaveValue("https://www.example.test/gratin");
    const open = within(form).getByRole("link", {
      name: "Ouvrir la recette, dans un nouvel onglet",
    });
    expect(open).toHaveAttribute("href", "https://www.example.test/gratin");
    expect(open).toHaveAttribute("target", "_blank");
    expect(open).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("refuses an address that is not http or https, and saves nothing", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const form = await openForm(user, "Gratin dauphinois");
    const field = within(form).getByRole("textbox", {
      name: "Lien de la recette",
    });

    await user.type(field, "javascript:alert(1)");
    await save(user);

    const message =
      "Seules les adresses web en http:// ou https:// sont acceptées.";
    expect(await within(form).findByRole("alert")).toHaveTextContent(message);
    expect(field).toBeInvalid();
    expect(field).toHaveAccessibleDescription(
      `${message} Facultatif. L’adresse de la page où se trouve la recette.`,
    );
    expect(field).toHaveFocus();
    expect(
      (await db.dishes.get(dishIdOf(data, "Gratin dauphinois")))?.recipeUrl,
    ).toBeNull();
    expect(await db.mutations.count()).toBe(0);

    await user.clear(field);
    expect(within(form).queryByRole("alert")).not.toBeInTheDocument();
  });

  it("removes the link when its field is emptied", async () => {
    const data = demo();
    const dishId = dishIdOf(data, "Gratin dauphinois");
    data.dishes = data.dishes.map((dish) =>
      dish.id === dishId
        ? { ...dish, recipeUrl: "https://recettes.example.test/gratin" }
        : dish,
    );
    const user = await renderScreen(data);
    const form = await openForm(user, "Gratin dauphinois");

    await user.clear(
      within(form).getByRole("textbox", { name: "Lien de la recette" }),
    );
    await save(user);

    await waitFor(async () =>
      expect((await db.dishes.get(dishId))?.recipeUrl).toBeNull(),
    );
  });

  it("changes a dish: labels, deletion and order of the lines", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Gratin dauphinois");
    const labels = () =>
      within(form)
        .getAllByRole("textbox", { name: /^Ingrédient \d+$/ })
        .map((input) => (input as HTMLInputElement).value);
    expect(within(form).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Gratin dauphinois",
    );
    expect(labels()).toEqual([
      "Pommes de terre",
      "Crème fraîche",
      "Lait",
      "Ail",
    ]);

    // In-place edit; Enter goes to the next label, not to the store.
    const second = within(form).getByRole("textbox", { name: "Ingrédient 2" });
    await user.clear(second);
    await user.type(second, "Crème entière{Enter}");
    expect(
      within(form).getByRole("textbox", { name: "Ingrédient 3" }),
    ).toHaveFocus();

    await user.click(
      within(form).getByRole("button", { name: "Supprimer Lait" }),
    );
    expect(labels()).toEqual(["Pommes de terre", "Crème entière", "Ail"]);

    // A press on the handle opens the menu that moves the line.
    await user.click(
      within(form).getByRole("button", { name: "Déplacer Ail" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Monter" }));
    expect(labels()).toEqual(["Pommes de terre", "Ail", "Crème entière"]);
    expect(screen.getByText("Ail, position 2 sur 3")).toBeInTheDocument();

    await user.click(
      within(form).getByRole("button", { name: "Déplacer Pommes de terre" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Monter" }),
    ).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Descendre" }));
    expect(labels()).toEqual(["Ail", "Pommes de terre", "Crème entière"]);

    await user.click(within(form).getByRole("button", { name: "Mijoté" }));
    const name = within(form).getByRole("textbox", { name: "Nom" });
    await user.clear(name);
    await user.type(name, "Gratin de mamie");
    await save(user);

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(async () =>
      expect((await rows())[1]).toBe(
        "Gratin de mamieAu fourMijoté3 ingrédients",
      ),
    );
    expect(ingredientStores(await openForm(user, "Gratin de mamie"))).toEqual([
      "Magasin de Ail : Marché",
      "Magasin de Pommes de terre : Marché",
      "Magasin de Crème entière : Supermarché",
    ]);
  });

  it("chooses a store with the keyboard, and an existing one rather than a twin", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Gratin dauphinois");

    // The focus starts on the store of the line; arrows move among the stores.
    await user.click(
      within(form).getByRole("button", {
        name: "Magasin de Lait : Supermarché",
      }),
    );
    const checked = await screen.findByRole("radio", { name: "Supermarché" });
    expect(checked).toBeChecked();
    await waitFor(() => expect(checked).toHaveFocus());
    await user.keyboard("{ArrowDown}{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Boulangerie" })).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(screen.getByRole("radio", { name: "Sans magasin" })).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(
      await within(form).findByRole("button", {
        name: "Magasin de Lait : aucun",
      }),
    ).toBeInTheDocument();

    // "marché" exists as "Marché": it is chosen, not created again.
    await user.click(
      within(form).getByRole("button", { name: "Magasin de Lait : aucun" }),
    );
    await user.type(
      await screen.findByRole("textbox", { name: "Nouveau magasin" }),
      " marché {Enter}",
    );
    expect(
      await within(form).findByRole("button", {
        name: "Magasin de Lait : Marché",
      }),
    ).toBeInTheDocument();
    expect((await readDataset(db)).stores).toHaveLength(3);
  });

  it("closes the menu of a handle alone with Escape", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Gratin dauphinois");

    await user.click(
      within(form).getByRole("button", { name: "Déplacer Lait" }),
    );
    await screen.findByRole("menu", { name: "Déplacer Lait" });
    await user.keyboard("{Escape}");

    await waitFor(() =>
      expect(screen.queryByRole("menu")).not.toBeInTheDocument(),
    );
    expect(form).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("asks before leaving with unsaved changes", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Ratatouille");
    const name = within(form).getByRole("textbox", { name: "Nom" });
    await user.type(name, " niçoise");

    await user.click(within(form).getByRole("button", { name: "Annuler" }));
    const question = await screen.findByRole("alertdialog", {
      name: "Quitter sans enregistrer ?",
    });
    await user.click(
      within(question).getByRole("button", { name: "Continuer la saisie" }),
    );
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(name).toHaveValue("Ratatouille niçoise");

    await user.click(
      within(form).getByRole("button", { name: "Fermer sans enregistrer" }),
    );
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Quitter sans enregistrer ?",
        }),
      ).getByRole("button", { name: "Quitter" }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect((await rows())[7]).toMatch(/^Ratatouille/);
    expect(await row("Ratatouille")).not.toHaveTextContent("niçoise");
  });

  it("closes at once when nothing has changed", async () => {
    const user = await renderScreen(demo());
    const form = await openForm(user, "Ratatouille");

    await user.click(within(form).getByRole("button", { name: "Annuler" }));

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("deletes a dish after saying which coming meals lose it", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const form = await openForm(user, "Gratin dauphinois");

    await user.click(
      within(form).getByRole("button", { name: "Supprimer ce plat" }),
    );
    const question = await screen.findByRole("alertdialog", {
      name: "Supprimer «\u00a0Gratin dauphinois\u00a0» ?",
    });
    expect(question).toHaveTextContent(
      /Ce plat est prévu au dîner de \p{L}+ \d+ : il sera retiré de ce repas\. Les repas déjà passés gardent sa trace dans l’historique\./u,
    );

    await user.click(within(question).getByRole("button", { name: "Annuler" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(await liveDishes()).toHaveLength(11);

    await user.click(
      within(form).getByRole("button", { name: "Supprimer ce plat" }),
    );
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", {
        name: "Supprimer",
      }),
    );

    await waitFor(() =>
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
    );
    await waitFor(async () => expect(await rows()).toHaveLength(10));
    expect(
      screen.queryByRole("button", { name: "Modifier Gratin dauphinois" }),
    ).toBeNull();
    // The dish leaves tonight's dinner as well.
    const gratin = dishIdOf(data, "Gratin dauphinois");
    const { mealDishes } = await readDataset(db);
    expect(
      mealDishes.filter(
        (meal) => meal.dishId === gratin && meal.deletedAt === null,
      ),
    ).toHaveLength(0);
  });

  it("says so when the dish to delete is in no coming meal", async () => {
    const data = demo();
    data.mealDishes = [];
    const user = await renderScreen(data);
    const form = await openForm(user, "Taboulé");

    await user.click(
      within(form).getByRole("button", { name: "Supprimer ce plat" }),
    );

    expect(
      await screen.findByRole("alertdialog", {
        name: "Supprimer «\u00a0Taboulé\u00a0» ?",
      }),
    ).toHaveTextContent("Ce plat n’est prévu dans aucun repas à venir.");
  });
});

describe("a dish changed on the other phone while its form is open (ticket #190)", () => {
  const LINK = "https://example.test/gratin";

  async function openGratin() {
    const data = demo();
    const id = dishIdOf(data, "Gratin dauphinois");
    // Everything comes from the server, up to version 10.
    for (const row of [...data.dishes, ...data.dishIngredients]) {
      row.serverVersion = 10;
    }
    await advanceCursor(db, 10);
    const user = await renderScreen(data);
    const form = await openForm(user, "Gratin dauphinois");
    return { user, form, id };
  }

  const lines = async (id: string) =>
    (await db.dishIngredients.where("dishId").equals(id).toArray()).sort(
      (a, b) => a.position - b.position,
    );
  const liveLabels = async (id: string) =>
    (await lines(id))
      .filter((line) => line.deletedAt === null)
      .map((line) => line.label);

  /** A sync brings what the other phone did, in version 20. */
  const receive = (change: () => Promise<unknown>) =>
    act(async () => {
      await change();
      await advanceCursor(db, 20);
    });
  const deleteLine = (id: string, label: string) =>
    receive(async () => {
      const line = (await lines(id)).find((row) => row.label === label)!;
      await db.dishIngredients.update(line.id, {
        deletedAt: "2026-12-24T10:00:00.000Z",
        serverVersion: 20,
      });
    });

  const typeLink = (
    user: ReturnType<typeof userEvent.setup>,
    form: HTMLElement,
  ) =>
    user.type(
      within(form).getByRole("textbox", { name: "Lien de la recette" }),
      LINK,
    );

  /** Presses « Enregistrer », which closes the form. */
  async function saveAndClose(
    user: ReturnType<typeof userEvent.setup>,
    form: HTMLElement,
  ) {
    await save(user);
    await waitFor(() => expect(form).not.toBeInTheDocument());
  }

  const queued = async () =>
    (await db.mutations.toArray()).map(
      ({ type, table, fields, baseVersion, knownVersion }) => ({
        type,
        table,
        fields,
        baseVersion,
        knownVersion,
      }),
    );

  it.each([
    { when: "before the first key is pressed", early: true },
    { when: "just before « Enregistrer »", early: false },
  ])(
    "writes the link alone, from the version it showed: change received $when",
    async ({ early }) => {
      const { user, form, id } = await openGratin();
      const byOther = () =>
        receive(async () => {
          const [line] = await lines(id);
          await db.dishes.update(id, { name: "Gratin", serverVersion: 20 });
          await db.dishIngredients.add({
            ...line!,
            id: newId(),
            label: "Sucre",
            position: 9,
            serverVersion: 20,
          });
        });

      if (early) await byOther();
      await typeLink(user, form);
      if (!early) await byOther();
      await saveAndClose(user, form);

      expect(await db.dishes.get(id)).toMatchObject({
        name: "Gratin",
        recipeUrl: LINK,
      });
      expect(await liveLabels(id)).toContain("Sucre");
      expect(await queued()).toEqual([
        {
          type: "update",
          table: "dishes",
          fields: { recipeUrl: LINK },
          baseVersion: 10,
          knownVersion: 10,
        },
      ]);
    },
  );

  it("sends a name changed on both sides from the version it showed", async () => {
    const { user, form, id } = await openGratin();
    await receive(() =>
      db.dishes.update(id, { name: "Gratin", serverVersion: 20 }),
    );

    await user.type(
      within(form).getByRole("textbox", { name: "Nom" }),
      " à la crème",
    );
    await saveAndClose(user, form);

    expect(await queued()).toEqual([
      {
        type: "update",
        table: "dishes",
        fields: { name: "Gratin dauphinois à la crème" },
        baseVersion: 10,
        knownVersion: 10,
      },
    ]);
  });

  it("saves the link when an ingredient was deleted, which stays deleted", async () => {
    const { user, form, id } = await openGratin();
    await deleteLine(id, "Ail");

    await typeLink(user, form);
    await saveAndClose(user, form);

    expect(await db.dishes.get(id)).toMatchObject({ recipeUrl: LINK });
    expect(await liveLabels(id)).toEqual([
      "Pommes de terre",
      "Crème fraîche",
      "Lait",
    ]);
  });

  it("brings back an ingredient deleted meanwhile when it was given a new name", async () => {
    const { user, form, id } = await openGratin();
    await deleteLine(id, "Ail");

    await user.type(
      within(form).getByRole("textbox", { name: "Ingrédient 4" }),
      " rose",
    );
    await saveAndClose(user, form);

    expect(await queued()).toEqual([
      {
        type: "update",
        table: "dishIngredients",
        fields: { label: "Ail rose", deletedAt: null },
        baseVersion: 10,
        knownVersion: 10,
      },
    ]);
  });

  it("saves when the ingredient moved was deleted meanwhile, which stays deleted", async () => {
    const { user, form, id } = await openGratin();
    await deleteLine(id, "Ail");

    await typeLink(user, form);
    // To the first place: one place up would move the line above instead.
    for (let place = 4; place > 1; place--) {
      await user.click(
        within(form).getByRole("button", { name: "Déplacer Ail" }),
      );
      await user.click(await screen.findByRole("menuitem", { name: "Monter" }));
    }
    await saveAndClose(user, form);

    expect((await queued()).map(({ fields }) => fields)).toEqual([
      { recipeUrl: LINK },
    ]);
    expect(await liveLabels(id)).toEqual([
      "Pommes de terre",
      "Crème fraîche",
      "Lait",
    ]);
  });

  it("starts again from what it shows when opened again after « Enregistrer »", async () => {
    const { user, form, id } = await openGratin();
    await typeLink(user, form);
    await saveAndClose(user, form);
    // Sent, in version 20; then the other phone renames it, in version 30.
    await act(async () => {
      await db.dishes.update(id, { name: "Gratin", serverVersion: 30 });
      await db.mutations.clear();
      await advanceCursor(db, 30);
    });

    await waitFor(() =>
      expect(screen.queryByText("Gratin dauphinois")).toBeNull(),
    );
    const again = await openForm(user, "Gratin");
    const name = within(again).getByRole("textbox", { name: "Nom" });
    expect(name).toHaveValue("Gratin");
    await user.type(name, " à la crème");
    await saveAndClose(user, again);

    expect(await queued()).toEqual([
      {
        type: "update",
        table: "dishes",
        fields: { name: "Gratin à la crème" },
        baseVersion: 30,
        knownVersion: 30,
      },
    ]);
  });

  it("deletes the dish from the version it showed", async () => {
    const { user, form, id } = await openGratin();
    await receive(() =>
      db.dishes.update(id, { name: "Gratin", serverVersion: 20 }),
    );

    await user.click(
      within(form).getByRole("button", { name: "Supprimer ce plat" }),
    );
    const question = await screen.findByRole("alertdialog");
    await user.click(
      within(question).getByRole("button", { name: "Supprimer" }),
    );
    await waitFor(() => expect(form).not.toBeInTheDocument());

    expect((await queued())[0]).toEqual({
      type: "delete",
      table: "dishes",
      fields: {},
      baseVersion: 10,
      knownVersion: 10,
    });
  });
});
