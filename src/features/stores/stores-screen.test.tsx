import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeMembers } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";

import { formatConflictDate } from "@/features/dishes/dish-text";

import { StoresScreen } from "./stores-screen";

const TODAY = "2026-12-19";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

const demo = () => buildDemoData(TODAY);

async function renderScreen(data: Dataset = demo()) {
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <StoresScreen />
    </LocalDbProvider>,
  );
  await screen.findByRole("textbox", { name: "Nouveau magasin" });
  return user;
}

const list = () =>
  screen.getByRole("list", {
    name: "Magasins, dans l’ordre de la liste de courses",
  });
const rows = () => within(list()).getAllByRole("listitem");
/** The names of the stores, in order, « Sans magasin » last. */
const names = () =>
  rows().map((row) => row.querySelector(".font-medium")?.textContent);

/** Ingredients of live dishes carrying the store. */
function ingredientsOf(data: Dataset, label: string | null): number {
  const store = data.stores.find((item) => item.label === label);
  return data.dishIngredients.filter(
    (row) => (row.defaultStoreId ?? null) === (store?.id ?? null),
  ).length;
}

async function liveStores() {
  const { stores } = await readDataset(db);
  return stores
    .filter((store) => store.deletedAt === null)
    .sort((a, b) => a.position - b.position);
}

describe("StoresScreen", () => {
  it("lists the stores in the order of the shopping list, « Sans magasin » last", async () => {
    const data = demo();
    await renderScreen(data);

    expect(names()).toEqual([
      "Supermarché",
      "Marché",
      "Boulangerie",
      "Sans magasin",
    ]);
    const market = ingredientsOf(data, "Marché");
    expect(rows()[1]).toHaveTextContent(`Marché${market} ingrédients`);
    expect(rows()[3]).toHaveTextContent(
      `Sans magasin${ingredientsOf(data, null)} ingrédientsToujours en dernier`,
    );
    // « Sans magasin » is neither moved nor deleted.
    expect(within(rows()[3]).queryAllByRole("button")).toHaveLength(0);
    expect(
      screen.getByRole("button", { name: "Déplacer Marché" }),
    ).toHaveAttribute("aria-haspopup", "menu");
  });

  it("creates a store at the end, and refuses a name taken", async () => {
    const user = await renderScreen();
    const field = screen.getByRole("textbox", { name: "Nouveau magasin" });

    await user.type(field, " marché {Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Ce magasin existe déjà.",
    );
    expect(field).toBeInvalid();

    await user.clear(field);
    await user.type(field, "Fromager{Enter}");
    await waitFor(() => expect(names()).toHaveLength(5));
    expect(names()[3]).toBe("Fromager");
    expect(rows()[3]).toHaveTextContent("FromagerAucun ingrédient");
    expect(field).toHaveValue("");
  });

  it("renames a store in place, Escape giving up", async () => {
    const user = await renderScreen();

    await user.click(screen.getByRole("button", { name: "Renommer Marché" }));
    const form = screen.getByRole("form", {
      name: "Renommer le magasin Marché",
    });
    const name = within(form).getByRole("textbox", { name: "Nom" });
    expect(name).toHaveFocus();
    await user.keyboard("{Control>}a{/Control}Halles{Escape}");
    expect(screen.queryByRole("form")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Renommer Marché" }),
    ).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Renommer Marché" }));
    await user.keyboard("{Control>}a{/Control}Halles{Enter}");
    expect(
      await screen.findByRole("button", { name: "Renommer Halles" }),
    ).toHaveFocus();
    expect((await liveStores()).map((store) => store.label)).toEqual([
      "Supermarché",
      "Halles",
      "Boulangerie",
    ]);
  });

  it("moves a store with « Monter / Descendre », the handle keeping the focus", async () => {
    const user = await renderScreen();

    await user.click(
      screen.getByRole("button", { name: "Déplacer Boulangerie" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Monter" }));
    expect(names().slice(0, 3)).toEqual([
      "Supermarché",
      "Boulangerie",
      "Marché",
    ]);
    expect(
      screen.getByText("Boulangerie, position 2 sur 3"),
    ).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Déplacer Boulangerie" }),
      ).toHaveFocus(),
    );
    await waitFor(async () =>
      expect((await liveStores()).map((store) => store.label)).toEqual([
        "Supermarché",
        "Boulangerie",
        "Marché",
      ]),
    );

    // The first store cannot go up, the last one cannot go down.
    await user.click(
      screen.getByRole("button", { name: "Déplacer Supermarché" }),
    );
    expect(
      await screen.findByRole("menuitem", { name: "Monter" }),
    ).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Descendre" }));
    await waitFor(async () =>
      expect((await liveStores()).map((store) => store.label)).toEqual([
        "Boulangerie",
        "Supermarché",
        "Marché",
      ]),
    );
  });

  it("deletes a store after saying how many ingredients go « Sans magasin »", async () => {
    const data = demo();
    const user = await renderScreen(data);
    const count = ingredientsOf(data, "Marché");
    const none = ingredientsOf(data, null);

    await user.click(screen.getByRole("button", { name: "Supprimer Marché" }));
    const dialog = await screen.findByRole("alertdialog", {
      name: "Supprimer le magasin «\u00a0Marché\u00a0» ?",
    });
    expect(dialog).toHaveAccessibleDescription(
      `Ses ${count} ingrédients passeront «\u00a0Sans magasin\u00a0», dans vos plats comme dans la liste de courses. Aucun plat ni ingrédient n’est supprimé.`,
    );
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));

    await waitFor(() =>
      expect(names()).toEqual(["Supermarché", "Boulangerie", "Sans magasin"]),
    );
    expect(rows()[2]).toHaveTextContent(
      `Sans magasin${count + none} ingrédients`,
    );
    const { dishIngredients, dishes } = await readDataset(db);
    expect(dishIngredients).toHaveLength(data.dishIngredients.length);
    expect(dishes.every((dish) => dish.deletedAt === null)).toBe(true);
  });

  it("counts the regular items of the store it asks to delete (ticket #164)", async () => {
    const data = demo();
    const bakery = data.stores.find((store) => store.label === "Boulangerie")!;
    expect(
      data.regularItems.filter((item) => item.storeId === bakery.id),
    ).toHaveLength(1);
    const user = await renderScreen(data);

    await user.click(
      screen.getByRole("button", { name: "Supprimer Boulangerie" }),
    );

    expect(await screen.findByRole("alertdialog")).toHaveAccessibleDescription(
      / et son article régulier passeront /,
    );
  });

  it("chooses, changes and takes back the default store, marked on its row", async () => {
    const user = await renderScreen();
    const choice = screen.getByRole("radiogroup", {
      name: "Magasin par défaut",
    });
    expect(choice).toHaveAccessibleDescription(
      /Les plats sans ingrédient se rangent dans ce magasin/,
    );
    expect(
      within(choice).getByRole("radio", {
        name: "Aucun : «\u00a0Sans magasin\u00a0»",
      }),
    ).toBeChecked();
    expect(within(list()).queryByText("Par défaut")).toBeNull();

    await user.click(within(choice).getByRole("radio", { name: "Marché" }));
    await waitFor(() =>
      expect(
        within(choice).getByRole("radio", { name: "Marché" }),
      ).toBeChecked(),
    );
    const marked = () =>
      rows().filter((row) => within(row).queryByText("Par défaut") !== null);
    expect(marked()).toHaveLength(1);
    expect(marked()[0]).toHaveTextContent(/^Marché/);
    const market = (await liveStores()).find((s) => s.label === "Marché")!;
    expect((await readDataset(db)).householdSettings).toEqual([
      expect.objectContaining({ defaultStoreId: market.id }),
    ]);

    await user.click(
      within(choice).getByRole("radio", { name: "Supermarché" }),
    );
    await waitFor(() => expect(marked()[0]).toHaveTextContent(/^Supermarché/));
    expect(marked()).toHaveLength(1);

    await user.click(
      within(choice).getByRole("radio", {
        name: "Aucun : «\u00a0Sans magasin\u00a0»",
      }),
    );
    await waitFor(() => expect(marked()).toHaveLength(0));
    expect((await readDataset(db)).householdSettings).toEqual([
      expect.objectContaining({ defaultStoreId: null }),
    ]);
  });

  it("has no default store any more once that store is deleted", async () => {
    const user = await renderScreen();
    const choice = screen.getByRole("radiogroup", {
      name: "Magasin par défaut",
    });
    await user.click(within(choice).getByRole("radio", { name: "Marché" }));
    await waitFor(() =>
      expect(within(list()).getByText("Par défaut")).toBeInTheDocument(),
    );

    await user.click(screen.getByRole("button", { name: "Supprimer Marché" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Supprimer" }));

    await waitFor(() =>
      expect(
        within(choice).getByRole("radio", {
          name: "Aucun : «\u00a0Sans magasin\u00a0»",
        }),
      ).toBeChecked(),
    );
    expect(within(list()).queryByText("Par défaut")).toBeNull();
  });

  it("invites to create the first store when there is none", async () => {
    const data = demo();
    const user = await renderScreen({
      ...data,
      stores: [],
      dishIngredients: data.dishIngredients.map((row) => ({
        ...row,
        defaultStoreId: null,
      })),
      shoppingItems: data.shoppingItems.map((item) => ({
        ...item,
        storeId: null,
      })),
    });

    expect(
      screen.getByRole("heading", { name: "Pas encore de magasin" }),
    ).toBeInTheDocument();
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    expect(screen.queryByText(/Il s’ajoute en fin de liste/)).toBeNull();

    await user.type(
      screen.getByRole("textbox", { name: "Nouveau magasin" }),
      "Marché{Enter}",
    );
    await waitFor(() => expect(names()).toEqual(["Marché", "Sans magasin"]));
  });

  it("flags a conflict copy right after its original, with its author", async () => {
    const data = demo();
    const conflictAt = "2026-12-18T18:42:00.000Z";
    const author = newId();
    const market = data.stores.find((store) => store.label === "Marché")!;
    data.stores.push({
      ...market,
      id: newId(),
      label: "Halles",
      conflictOf: market.id,
      conflictKind: "edit",
      conflictBy: author,
      conflictAt,
    });
    await storeMembers(db, [{ id: author, displayName: "Alex" }]);
    await renderScreen(data);

    await waitFor(() =>
      expect(rows()[2]).toHaveTextContent(
        `HallesConflit · Alex, ${formatConflictDate(conflictAt)}`,
      ),
    );
    expect(names()).toEqual([
      "Supermarché",
      "Marché",
      "Halles",
      "Boulangerie",
      "Sans magasin",
    ]);
  });
});
