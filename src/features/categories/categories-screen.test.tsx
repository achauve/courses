import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeMembers } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";

import { formatConflictDate } from "@/features/dishes/dish-text";

import { CategoriesScreen } from "./categories-screen";

const demo = () => buildDemoData(toCivilDate(new Date()));
const categoryIdOf = (data: Dataset, label: string) =>
  data.categories.find((category) => category.label === label)!.id;
/** Number of live dishes of `data` that carry the category. */
const carriers = (data: Dataset, label: string) =>
  data.dishCategories.filter(
    (link) =>
      link.deletedAt === null && link.categoryId === categoryIdOf(data, label),
  ).length;

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

async function renderScreen(data?: Dataset) {
  if (data) await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <CategoriesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  await screen.findByRole("list", { name: "Catégories" });
  return user;
}

/** Text of each row of the list, in order. */
const rows = () =>
  within(screen.getByRole("list", { name: "Catégories" }))
    .getAllByRole("listitem")
    .map((item) => item.textContent);

async function liveCategories() {
  const { categories } = await readDataset(db);
  return categories.filter((category) => category.deletedAt === null);
}

describe("the categories screen", () => {
  it("lists the categories as in the mockups, with the dishes that carry them", async () => {
    const data = demo();
    await renderScreen(data);

    const count = (label: string) => {
      const n = carriers(data, label);
      return n === 0 ? "Aucun plat" : n === 1 ? "1 plat" : `${n} plats`;
    };
    expect(rows()).toEqual(
      ["Rapide", "Froid", "Au four", "Mijoté"].map(
        (label) => `${label}${count(label)}`,
      ),
    );
    expect(screen.getByRole("link", { name: "Plats" })).toHaveAttribute(
      "href",
      "/plats",
    );
    expect(
      screen.getByRole("button", { name: "Modifier Rapide" }),
    ).toBeInTheDocument();
  });

  it("creates a category with a hue the others do not use", async () => {
    const user = await renderScreen(demo());
    const field = screen.getByRole("textbox", { name: "Nouvelle catégorie" });

    await user.click(screen.getByRole("button", { name: "Ajouter" }));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Donnez un nom à la catégorie.",
    );

    await user.type(field, " froid {Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Cette catégorie existe déjà.",
    );
    expect(field).toBeInvalid();

    await user.clear(field);
    await user.type(field, "Végé{Enter}");
    await waitFor(() => expect(rows()).toHaveLength(5));
    expect(rows()[4]).toBe("VégéAucun plat");
    expect(field).toHaveValue("");
    expect(field).toHaveFocus();
    expect(await liveCategories()).toContainEqual(
      expect.objectContaining({ label: "Végé", color: "sand", icon: null }),
    );
  });

  it("changes the name, the hue and the pictogram in place", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const edit = screen.getByRole("button", { name: "Modifier Au four" });

    await user.click(edit);
    const form = screen.getByRole("form", {
      name: "Modifier la catégorie Au four",
    });
    const name = within(form).getByRole("textbox", { name: "Nom" });
    expect(name).toHaveFocus();
    await user.clear(name);
    await user.type(name, "Mijoté");
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));
    expect(within(form).getByRole("alert")).toHaveTextContent(
      "Cette catégorie existe déjà.",
    );

    await user.clear(name);
    await user.type(name, "Gratins");
    const colors = within(form).getByRole("radiogroup", { name: "Couleur" });
    expect(within(colors).getByRole("radio", { name: "Sauge" })).toBeChecked();
    await user.click(within(colors).getByRole("radio", { name: "Prune" }));
    // The keyboard walks the pictograms with the arrows.
    const icons = within(form).getByRole("radiogroup", {
      name: "Pictogramme",
    });
    within(icons).getByRole("radio", { name: "Flamme" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(within(icons).getByRole("radio", { name: "Étoile" })).toBeChecked();
    expect(within(icons).getByRole("radio", { name: "Étoile" })).toHaveFocus();
    expect(
      within(form).getByText("Gratins", { selector: "span" }),
    ).toBeInTheDocument();
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));

    const button = await screen.findByRole("button", {
      name: "Modifier Gratins",
    });
    await waitFor(() => expect(button).toHaveFocus());
    expect(
      (await liveCategories()).find(
        (category) => category.id === categoryIdOf(data, "Au four"),
      ),
    ).toMatchObject({ label: "Gratins", color: "plum", icon: "star" });
    // The dishes carry it under its new name: the link does not change.
    expect(rows()[2]).toBe(`Gratins${carriers(data, "Au four")} plats`);
  });

  it("takes the pictogram away, and gives up a change with Escape", async () => {
    const data = demo();
    const user = await renderScreen(data);

    await user.click(screen.getByRole("button", { name: "Modifier Froid" }));
    await user.click(screen.getByRole("radio", { name: "Aucun pictogramme" }));
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await waitFor(async () =>
      expect(
        (await liveCategories()).find((c) => c.label === "Froid")?.icon,
      ).toBeNull(),
    );

    await user.click(screen.getByRole("button", { name: "Modifier Froid" }));
    await user.keyboard("{Control>}a{/Control}Glacé{Escape}");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Modifier Froid" }),
    ).toHaveFocus();
    expect((await liveCategories()).map((c) => c.label)).not.toContain("Glacé");
  });

  it("gives a category the vegetable pictogram, shown on its tag", async () => {
    const data = demo();
    const user = await renderScreen(data);

    await user.click(screen.getByRole("button", { name: "Modifier Mijoté" }));
    const form = screen.getByRole("form", {
      name: "Modifier la catégorie Mijoté",
    });
    await user.click(within(form).getByRole("radio", { name: "Carotte" }));
    expect(within(form).getByRole("radio", { name: "Carotte" })).toBeChecked();
    expect(
      within(form)
        .getByText("Mijoté", { selector: "span" })
        .parentElement!.querySelector("svg.lucide-carrot"),
    ).not.toBeNull();
    await user.click(within(form).getByRole("button", { name: "Enregistrer" }));

    await waitFor(async () =>
      expect(
        (await liveCategories()).find((c) => c.label === "Mijoté")?.icon,
      ).toBe("carrot"),
    );
  });

  it("shows a pictogram only a later version knows as none, and keeps it", async () => {
    const data = demo();
    const id = categoryIdOf(data, "Mijoté");
    const user = await renderScreen({
      ...data,
      categories: data.categories.map((category) =>
        category.id === id ? { ...category, icon: "eggplant" } : category,
      ),
    });

    const row = screen
      .getByRole("button", { name: "Modifier Mijoté" })
      .closest("li")!;
    expect(row.querySelector("svg.lucide-soup")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Modifier Mijoté" }));
    const form = screen.getByRole("form", {
      name: "Modifier la catégorie Mijoté",
    });
    const icons = within(form).getByRole("radiogroup", {
      name: "Pictogramme",
    });
    expect(within(icons).queryByRole("radio", { checked: true })).toBeNull();
    // The keyboard still enters the group, on its first choice.
    expect(
      within(icons).getByRole("radio", { name: "Aucun pictogramme" }),
    ).toHaveAttribute("tabindex", "0");
    // The arrows walk on from there, without choosing « none » first.
    within(icons).getByRole("radio", { name: "Aucun pictogramme" }).focus();
    await user.keyboard("{ArrowRight}");
    expect(within(icons).getByRole("radio", { name: "Éclair" })).toBeChecked();
    await user.keyboard("{Escape}");
    await user.click(screen.getByRole("button", { name: "Modifier Mijoté" }));
    const reopened = screen.getByRole("form", {
      name: "Modifier la catégorie Mijoté",
    });

    // Renaming it writes the name only: the pictogram stays for the others.
    const name = within(reopened).getByRole("textbox", { name: "Nom" });
    await user.clear(name);
    await user.type(name, "Mijotés");
    await user.click(
      within(reopened).getByRole("button", { name: "Enregistrer" }),
    );
    await waitFor(async () =>
      expect((await liveCategories()).find((c) => c.id === id)).toMatchObject({
        label: "Mijotés",
        icon: "eggplant",
      }),
    );
    const mutations = await db.mutations.toArray();
    expect(mutations.at(-1)?.fields).toEqual({ label: "Mijotés" });
  });

  it("deletes a category after saying how many dishes lose it", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const id = categoryIdOf(data, "Rapide");
    const count = carriers(data, "Rapide");

    await user.click(screen.getByRole("button", { name: "Supprimer Rapide" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Supprimer la catégorie «\u00a0Rapide\u00a0» ?",
    });
    expect(dialog).toHaveAccessibleDescription(
      `Elle sera retirée des ${count} plats qui la portent. Les plats eux-mêmes ne sont pas supprimés.`,
    );
    await user.click(within(dialog).getByRole("button", { name: "Annuler" }));
    expect(rows()).toHaveLength(4);

    await user.click(screen.getByRole("button", { name: "Supprimer Rapide" }));
    await user.click(
      within(
        await screen.findByRole("alertdialog", {
          name: "Supprimer la catégorie «\u00a0Rapide\u00a0» ?",
        }),
      ).getByRole("button", { name: "Supprimer" }),
    );

    await waitFor(() => expect(rows()).toHaveLength(3));
    const stored = await readDataset(db);
    expect(
      stored.categories.find((category) => category.id === id)?.deletedAt,
    ).not.toBeNull();
    expect(
      stored.dishes.filter((dish) => dish.deletedAt === null),
    ).toHaveLength(data.dishes.length);
  });

  it("flags a conflict copy right after its original, with its author", async () => {
    const data = demo();
    const conflictAt = "2026-12-18T18:42:00.000Z";
    const author = newId();
    const rapide = data.categories.find((c) => c.label === "Rapide")!;
    data.categories.push({
      ...rapide,
      id: newId(),
      label: "Express",
      conflictOf: rapide.id,
      conflictKind: "edit",
      conflictBy: author,
      conflictAt,
    });
    await storeMembers(db, [{ id: author, displayName: "Alex" }]);
    await renderScreen(data);

    await waitFor(() =>
      expect(rows()[1]).toBe(
        `ExpressConflit · Alex, ${formatConflictDate(conflictAt)}Aucun plat`,
      ),
    );
    expect(rows()[0]).toMatch(/^Rapide/);
    expect(rows()[2]).toMatch(/^Froid/);
  });
});
