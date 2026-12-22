import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeDeviceSetting } from "@/lib/local-db/meta";
import { listPendingMutations } from "@/lib/local-db/mutations";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { dishCategoryId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";
import type { SyncStatus } from "@/lib/sync/engine";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { DISHES_VIEW_SETTING, DishesScreen } from "./dishes-screen";

const today = toCivilDate(new Date());

let db: LocalDb;
let data: Dataset;

beforeEach(() => {
  db = createTestDb();
  data = buildDemoData(today);
  data.dishes.find((dish) => dish.name === "Ratatouille")!.recipeUrl =
    "https://www.cuisine.example/ratatouille";
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

async function renderScreen(status: SyncStatus = "synced") {
  stubScreenWidth(1280);
  await seedLocalDb(db, data);
  await storeDeviceSetting(db, DISHES_VIEW_SETTING, "table");
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status })}>
      <LocalDbProvider db={db}>
        <DishesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  await screen.findByRole("grid", { name: "Plats" });
  return user;
}

const dishId = (name: string) =>
  data.dishes.find((dish) => dish.name === name)!.id;

// The check boxes first (ticket #107).
const COLUMNS = ["", "Nom", "Type", "Catégories", "Ingrédients", "Recette"];

/** The cell of a dish under a column, by the name of the column. */
function cell(dish: string, column: string) {
  const row = screen
    .getByRole("rowheader", { name: new RegExp(`^${dish}`) })
    .closest("tr")!;
  const cells = [...row.children] as HTMLElement[];
  return cells[COLUMNS.indexOf(column)]!;
}

const names = () =>
  screen
    .getAllByRole("rowheader")
    .map((header) => header.querySelector("[title]")?.textContent);

/** The mutations queued since `before`, as table, row and fields. */
async function queuedSince(before: number) {
  return (await listPendingMutations(db))
    .slice(before)
    .map(({ table, rowId, type, fields }) => ({ table, rowId, type, fields }));
}
const queuedCount = async () => (await listPendingMutations(db)).length;

describe("editing a name in its cell", () => {
  it("writes the name alone, keeps the row in place, then sorts it on leaving the row", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    expect(names()[0]).toBe("Curry de lentilles");
    const gratin = cell("Curry de lentilles", "Nom");
    gratin.focus();

    await user.keyboard("{Enter}");
    const field = within(gratin).getByRole("textbox", { name: "Nom" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("Curry de lentilles");
    await user.clear(field);
    await user.type(field, "Tian de légumes{Enter}");

    await waitFor(() => expect(gratin).toHaveTextContent("Tian de légumes"));
    expect(gratin).toHaveFocus();
    expect(await queuedSince(before)).toEqual([
      {
        table: "dishes",
        rowId: dishId("Curry de lentilles"),
        type: "update",
        fields: { name: "Tian de légumes" },
      },
    ]);
    // Still where it was, for the next change on the row.
    expect(names()[0]).toBe("Tian de légumes");

    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(names().at(-1)).toBe("Tian de légumes"));
  });

  it("starts with a letter typed on the cell, which replaces the name", async () => {
    const user = await renderScreen();
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();

    await user.keyboard("Tarte");

    expect(within(quiche).getByRole("textbox", { name: "Nom" })).toHaveValue(
      "Tarte",
    );
  });

  it("gives back the name of before with Escape, and writes nothing", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();

    await user.keyboard("{F2}");
    await user.keyboard(" au saumon{Escape}");

    expect(within(quiche).queryByRole("textbox")).toBeNull();
    expect(quiche).toHaveTextContent("Quiche lorraine");
    expect(quiche).toHaveFocus();
    expect(await queuedCount()).toBe(before);
  });

  it("refuses an empty name with the text of the form, and writes nothing", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();

    await user.keyboard("{Enter}");
    const field = within(quiche).getByRole("textbox", { name: "Nom" });
    await user.clear(field);
    await user.keyboard("{Enter}");

    expect(field).toHaveFocus();
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field).toHaveAccessibleDescription("Donnez un nom au plat.");
    expect(within(quiche).getByRole("alert")).toHaveTextContent(
      "Donnez un nom au plat.",
    );
    expect(await queuedCount()).toBe(before);

    await user.keyboard("{Escape}");
    expect(quiche).toHaveTextContent("Quiche lorraine");
    expect(await queuedCount()).toBe(before);
  });

  it("writes nothing for a name left as it was, and Tab goes to the next cell that edits", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();

    await user.keyboard("{Enter}");
    await user.keyboard("{Tab}");

    expect(cell("Quiche lorraine", "Type")).toHaveFocus();
    expect(await queuedCount()).toBe(before);
  });

  it("opens with one click, the caret at the end, and a double click does no more", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const quiche = cell("Quiche lorraine", "Nom");

    await user.click(quiche);
    const field = within(quiche).getByRole<HTMLInputElement>("textbox", {
      name: "Nom",
    });
    expect(field).toHaveFocus();
    expect(field.selectionStart).toBe("Quiche lorraine".length);
    expect(field.selectionEnd).toBe("Quiche lorraine".length);
    await user.keyboard("{Escape}");

    // The second press lands on the field the first click opened: it stays
    // open, nothing selected.
    const taboule = cell("Taboulé", "Nom");
    await user.dblClick(taboule);
    const second = within(taboule).getByRole<HTMLInputElement>("textbox", {
      name: "Nom",
    });
    expect(second).toHaveFocus();
    expect(second.selectionStart).toBe(second.selectionEnd);
    await user.keyboard("{Escape}");
    expect(await queuedCount()).toBe(before);
  });

  it("goes from a cell being edited to another in one click, saving the first", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    await user.click(cell("Quiche lorraine", "Nom"));
    await user.keyboard(" aux poireaux");

    const course = cell("Taboulé", "Type");
    await user.click(course);

    expect(within(course).getByRole("listbox")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("rowheader", {
          name: /^Quiche lorraine aux poireaux/,
        }),
      ).not.toContainElement(screen.queryByRole("textbox")),
    );
    expect(await queuedSince(before)).toEqual([
      {
        table: "dishes",
        rowId: dishId("Quiche lorraine"),
        type: "update",
        fields: { name: "Quiche lorraine aux poireaux" },
      },
    ]);
  });

  it("sorts a changed row again once the mouse is released, not under the pointer", async () => {
    const user = await renderScreen();
    const curry = cell("Curry de lentilles", "Nom");
    await user.click(curry);
    const field = within(curry).getByRole("textbox", { name: "Nom" });
    await user.clear(field);
    await user.type(field, "Tian de légumes{Enter}");
    await waitFor(() => expect(curry).toHaveTextContent("Tian de légumes"));
    expect(names()[0]).toBe("Tian de légumes");

    const target = cell("Ratatouille", "Nom");
    await user.pointer({ keys: "[MouseLeft>]", target });
    // Pressed: the rows have not moved.
    expect(names()[0]).toBe("Tian de légumes");
    await user.pointer({ keys: "[/MouseLeft]", target });

    expect(within(target).getByRole("textbox", { name: "Nom" })).toHaveFocus();
    await waitFor(() => expect(names().at(-1)).toBe("Tian de légumes"));
  });

  it("saves with a click elsewhere, and drops a refused value there", async () => {
    const user = await renderScreen();
    const quiche = cell("Quiche lorraine", "Nom");
    await user.click(quiche);
    await user.keyboard(" aux poireaux");

    await user.click(cell("Taboulé", "Ingrédients").previousElementSibling!);
    await waitFor(() =>
      expect(cell("Quiche lorraine aux poireaux", "Nom")).not.toContainElement(
        screen.queryByRole("textbox"),
      ),
    );

    const before = await queuedCount();
    const taboule = cell("Taboulé", "Nom");
    await user.click(taboule);
    await user.clear(within(taboule).getByRole("textbox"));
    await user.click(cell("Ratatouille", "Type"));
    expect(taboule).toHaveTextContent("Taboulé");
    expect(await queuedCount()).toBe(before);
  });

  it("keeps what is typed when the dish changes on the other device meanwhile", async () => {
    const user = await renderScreen();
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();
    await user.keyboard("{Enter}");
    const field = within(quiche).getByRole("textbox", { name: "Nom" });
    await user.clear(field);
    await user.type(field, "Quiche aux poireaux");

    // A sync brings the change of the other device.
    await db.dishes.update(dishId("Quiche lorraine"), {
      name: "Quiche fine",
      serverVersion: 99,
    });

    expect(await within(quiche).findByRole("status")).toHaveTextContent(
      "Modifié sur un autre appareil pendant votre saisie : « Quiche fine ».",
    );
    expect(field).toHaveValue("Quiche aux poireaux");
    expect(field).toHaveFocus();

    // Escape takes the new value; Enter would have kept the typed one.
    await user.keyboard("{Escape}");
    expect(quiche).toHaveTextContent("Quiche fine");
  });
});

describe("editing the link of the recipe in its cell", () => {
  it("edits with Enter instead of following the link, with the rules of the form", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const recipe = cell("Ratatouille", "Recette");
    recipe.focus();

    await user.keyboard("{Enter}");
    const field = within(recipe).getByRole("textbox", {
      name: "Lien de la recette",
    });
    expect(field).toHaveValue("https://www.cuisine.example/ratatouille");
    await user.clear(field);
    await user.type(field, "ftp://recettes.example/tarte.pdf{Enter}");

    expect(within(recipe).getByRole("alert")).toHaveTextContent(
      "Seules les adresses web en http:// ou https:// sont acceptées.",
    );
    expect(await queuedCount()).toBe(before);

    await user.clear(field);
    await user.type(field, "carnet.example/ratatouille{Enter}");
    await waitFor(() =>
      expect(within(recipe).queryByRole("textbox")).toBe(null),
    );
    expect(await queuedSince(before)).toEqual([
      {
        table: "dishes",
        rowId: dishId("Ratatouille"),
        type: "update",
        fields: { recipeUrl: "https://carnet.example/ratatouille" },
      },
    ]);
  });

  it("opens the recipe with a click on its icon, and edits with a click elsewhere in the cell", async () => {
    const user = await renderScreen();
    const recipe = cell("Ratatouille", "Recette");
    const link = within(recipe).getByRole("link", {
      name: "Recette sur cuisine.example, dans un nouvel onglet",
    });
    // The browser opens the tab: jsdom does not.
    link.addEventListener("click", (event) => event.preventDefault());

    await user.click(link);
    expect(within(recipe).queryByRole("textbox")).toBeNull();

    await user.click(within(recipe).getByText("cuisine.example"));
    expect(
      within(recipe).getByRole("textbox", { name: "Lien de la recette" }),
    ).toHaveFocus();
  });

  it("removes the link when the field is emptied", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const recipe = cell("Ratatouille", "Recette");
    recipe.focus();

    await user.keyboard("{Enter}");
    await user.clear(within(recipe).getByRole("textbox"));
    await user.keyboard("{Enter}");

    await waitFor(() => expect(recipe).toHaveTextContent("Aucun lien"));
    expect((await queuedSince(before))[0]?.fields).toEqual({ recipeUrl: null });
  });

  it("adds a link from an empty cell, a letter typed starting the field", async () => {
    const user = await renderScreen();
    const recipe = cell("Taboulé", "Recette");
    recipe.focus();

    await user.keyboard("cuisine.example/taboule{Enter}");

    await waitFor(() =>
      expect(
        within(recipe).getByRole("link", {
          name: "Recette sur cuisine.example, dans un nouvel onglet",
        }),
      ).toHaveAttribute("href", "https://cuisine.example/taboule"),
    );
  });

  it("removes the link with Delete, with « Annuler », and never a dish", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const recipe = cell("Ratatouille", "Recette");
    recipe.focus();

    await user.keyboard("{Delete}");

    await waitFor(() => expect(recipe).toHaveTextContent("Aucun lien"));
    expect(
      screen.getByText("Lien de la recette retiré de « Ratatouille »."),
    ).toBeVisible();
    // The focus stays in the table.
    expect(recipe).toHaveFocus();

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() =>
      expect(within(recipe).getByRole("link")).toHaveAttribute(
        "href",
        "https://www.cuisine.example/ratatouille",
      ),
    );

    const name = cell("Ratatouille", "Nom");
    name.focus();
    await user.keyboard("{Delete}{Backspace}");
    expect(
      screen.getByRole("rowheader", { name: "Ratatouille" }),
    ).toBeVisible();
    const queued = await queuedSince(before);
    expect(queued.map((mutation) => mutation.fields)).toEqual([
      { recipeUrl: null },
      { recipeUrl: "https://www.cuisine.example/ratatouille" },
    ]);
  });
});

describe("editing the course in its cell", () => {
  it("chooses in a list of three under the cell, which saves and closes", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const course = cell("Quiche lorraine", "Type");
    course.focus();
    expect(course).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    const list = within(course).getByRole("listbox", {
      name: "Type de Quiche lorraine",
    });
    expect(list).toHaveFocus();
    expect(course).toHaveAttribute("aria-expanded", "true");
    expect(
      within(list)
        .getAllByRole("option")
        .map((option) => [option.textContent, option.ariaSelected]),
    ).toEqual([
      ["Entrée", "false"],
      ["Plat", "true"],
      ["Dessert", "false"],
    ]);

    await user.keyboard("{ArrowDown}{Enter}");

    await waitFor(() =>
      expect(within(course).queryByRole("listbox")).toBe(null),
    );
    await waitFor(() => expect(course).toHaveTextContent("Dessert"));
    expect(course).toHaveFocus();
    expect(await queuedSince(before)).toEqual([
      {
        table: "dishes",
        rowId: dishId("Quiche lorraine"),
        type: "update",
        fields: { course: "dessert" },
      },
    ]);
  });

  it("chooses with a click, and closes with Escape without writing", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const course = cell("Taboulé", "Type");

    await user.click(course);
    await user.keyboard("{Escape}");
    expect(within(course).queryByRole("listbox")).toBeNull();
    expect(await queuedCount()).toBe(before);

    // A double click opens the list once: the second press keeps it open.
    await user.dblClick(course);
    expect(within(course).getByRole("listbox")).toHaveFocus();
    await user.click(within(course).getByRole("option", { name: "Dessert" }));
    await waitFor(() =>
      expect(within(course).queryByRole("listbox")).toBe(null),
    );
    await waitFor(() => expect(course).toHaveTextContent("Dessert"));
    expect((await queuedSince(before)).map((m) => m.fields)).toEqual([
      { course: "dessert" },
    ]);
  });
  it("opens once with a double click, even when the list comes under the pointer", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const course = cell("Taboulé", "Type");
    await user.click(course);
    const list = within(course).getByRole("listbox");

    // Brought into view, the list has come under the pointer: the second
    // press of the double click lands on an option.
    const option = within(list).getByRole("option", { name: "Dessert" });
    fireEvent.mouseDown(option, { detail: 2 });
    fireEvent.mouseUp(option, { detail: 2 });
    fireEvent.click(option, { detail: 2 });
    // A choice would write, then close the list: time for both.
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(within(course).getByRole("listbox")).toHaveFocus();
    expect(option).toHaveAttribute("aria-selected", "false");
    expect(await queuedCount()).toBe(before);
  });
});

describe("editing the categories in their cell", () => {
  it("checks with Space, saves with Enter, and writes the categories touched alone", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const categories = cell("Quiche lorraine", "Catégories");
    categories.focus();

    await user.keyboard("{Enter}");
    const group = within(categories).getByRole("group", {
      name: "Catégories de Quiche lorraine",
    });
    const chips = within(group).getAllByRole("button");
    expect(chips[0]).toHaveFocus();
    const pressed = () =>
      chips
        .filter((chip) => chip.getAttribute("aria-pressed") === "true")
        .map((chip) => chip.textContent);
    expect(pressed()).toEqual(["Au four"]);
    const first = chips[0]!.textContent!;

    expect(first).not.toBe("Au four");

    await user.keyboard(" ");
    expect(pressed()).toEqual([first, "Au four"]);
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(within(categories).queryByRole("group")).toBe(null),
    );
    expect(categories).toHaveFocus();
    const queued = await queuedSince(before);
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      table: "dishCategories",
      type: "create",
    });
  });

  it("drops what was changed with Escape", async () => {
    const user = await renderScreen();
    const before = await queuedCount();
    const categories = cell("Quiche lorraine", "Catégories");
    categories.focus();

    await user.keyboard("{Enter}[Space]{Escape}");

    expect(within(categories).queryByRole("group")).toBeNull();
    expect(categories).toHaveFocus();
    expect(await queuedCount()).toBe(before);
  });

  it("saves with a click out of the list, and keeps a category put on meanwhile by the other device", async () => {
    const user = await renderScreen();
    const id = dishId("Taboulé");
    const categories = cell("Taboulé", "Catégories");
    await user.click(categories);
    const group = within(categories).getByRole("group");
    const [first, second] = within(group).getAllByRole("button");
    const wanted = first!.getAttribute("aria-pressed") === "true";
    await user.click(first!);

    // The other device puts the second category on the dish meanwhile.
    const secondId = data.categories.find(
      (category) => category.label === second!.textContent,
    )!.id;
    const linkId = dishCategoryId(id, secondId);
    const existing = await db.dishCategories.get(linkId);
    if (existing) await db.dishCategories.update(linkId, { deletedAt: null });
    else {
      await db.dishCategories.add({
        ...data.dishCategories[0]!,
        id: linkId,
        dishId: id,
        categoryId: secondId,
        deletedAt: null,
      });
    }

    await user.click(cell("Ratatouille", "Nom"));

    await waitFor(() =>
      expect(within(categories).queryByRole("group")).toBe(null),
    );
    const live = (await db.dishCategories.where("dishId").equals(id).toArray())
      .filter((link) => link.deletedAt === null)
      .map((link) => link.categoryId);
    const firstId = data.categories.find(
      (category) => category.label === first!.textContent,
    )!.id;
    expect(live.includes(firstId)).toBe(!wanted);
    expect(live).toContain(secondId);
  });
});

describe("saving a cell offline", () => {
  it("marks the row as waiting to be sent", async () => {
    const user = await renderScreen("offline");
    const quiche = cell("Quiche lorraine", "Nom");
    quiche.focus();

    await user.keyboard("{Enter}{End} fine{Enter}");

    await waitFor(() =>
      expect(
        screen.getByRole("rowheader", { name: /^Quiche lorraine fine/ }),
      ).toHaveTextContent("Modification en attente d’envoi"),
    );
  });
});
