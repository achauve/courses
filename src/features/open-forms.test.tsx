import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { advanceCursor } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb } from "@/lib/local-db/testing";
import { addDays, toCivilDate } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { dishCategoryId, householdSettingsId, newId } from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";
import { TABLE_NAMES, type TableName } from "@/lib/model/tables";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { stubScreenWidth } from "@/test/browser";

import { CategoriesScreen } from "./categories/categories-screen";
import { DishesScreen } from "./dishes/dishes-screen";
import { RegularItemsScreen } from "./regular-items/regular-items-screen";
import { ShoppingScreen } from "./shopping/shopping-screen";
import { StoresScreen } from "./stores/stores-screen";
import { WeekScreen } from "./week/week-screen";

/** The version of everything when the form opens, then after the other phone. */
const [OPENED, LATER, LATEST] = [10, 20, 30];
const DELETED_AT = "2026-12-24T10:00:00.000Z";

interface SmallForm {
  name: string;
  Screen: ComponentType;
  table: TableName;
  /** The column the form changes, and its value when the form opens. */
  column: string;
  value: string;
  /** What the other phone writes there, and what is typed here. */
  theirs: string;
  mine: string;
  open: (user: UserEvent, value: string) => Promise<unknown>;
  field: string | RegExp;
  /**
   * The version announced, when the change of the other phone comes before
   * the first key, and after the last one: that of the value the form shows.
   */
  early: number;
  late: number;
}

const click = (name: string) => async (user: UserEvent) =>
  user.click(await screen.findByRole("button", { name }));

const cell = (dish: string, column: number) => {
  const header = screen.getByRole("rowheader", { name: new RegExp(dish) });
  return header.closest("tr")!.children[column] as HTMLElement;
};

const FORMS: SmallForm[] = [
  {
    name: "a category",
    Screen: CategoriesScreen,
    table: "categories",
    column: "label",
    value: "Rapide",
    theirs: "Express",
    mine: "Vite fait",
    open: (user, value) => click(`Modifier ${value}`)(user),
    field: "Nom",
    early: OPENED,
    late: OPENED,
  },
  {
    name: "a store",
    Screen: StoresScreen,
    table: "stores",
    column: "label",
    value: "Marché",
    theirs: "Halles",
    mine: "Primeur",
    open: (user, value) => click(`Renommer ${value}`)(user),
    field: "Nom",
    early: OPENED,
    late: OPENED,
  },
  {
    name: "a free text",
    Screen: WeekScreen,
    table: "mealNotes",
    column: "label",
    value: "Chez les voisins",
    theirs: "Restaurant du port",
    mine: "Pique-nique",
    open: async (user, value) => {
      await user.click(
        await screen.findByRole("button", { name: new RegExp(`^${value} `) }),
      );
      await user.click(
        await screen.findByRole("menuitem", { name: "Modifier le texte" }),
      );
    },
    field: /^Modifier le texte libre/,
    early: OPENED,
    late: OPENED,
  },
  {
    // Follows the other phone until something is typed.
    name: "a regular item",
    Screen: RegularItemsScreen,
    table: "regularItems",
    column: "label",
    value: "Lait",
    theirs: "Lait entier",
    mine: "Lait bio",
    open: (user, value) => click(`Modifier ${value}`)(user),
    field: "Nom",
    early: LATER,
    late: OPENED,
  },
  {
    name: "an article of the list",
    Screen: ShoppingScreen,
    table: "shoppingItems",
    column: "label",
    value: "Papier toilette",
    theirs: "Papier recyclé",
    mine: "Papier doux",
    open: (user, value) => click(`Options pour ${value}`)(user),
    field: "Nom de l’article",
    early: LATER,
    late: OPENED,
  },
  {
    // Says under the cell what the other phone wrote: Enter answers it.
    name: "the name in the table of dishes",
    Screen: DishesScreen,
    table: "dishes",
    column: "name",
    value: "Ratatouille",
    theirs: "Tian",
    mine: "Ratatouille niçoise",
    open: (user, value) => user.click(cell(value, 1)),
    field: "Nom",
    early: LATER,
    late: LATER,
  },
  {
    name: "the link in the table of dishes",
    Screen: DishesScreen,
    table: "dishes",
    column: "recipeUrl",
    value: "https://recettes.example.test/ratatouille",
    theirs: "https://recettes.example.test/tian",
    mine: "https://recettes.example.test/nicoise",
    open: (user) => user.click(cell("Ratatouille", 5)),
    field: "Lien de la recette",
    early: LATER,
    late: LATER,
  },
];

const today = toCivilDate(new Date());

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  await db.delete();
});

/** The demo data as received from the server, in the version of the opening. */
function received(): Dataset {
  const data = buildDemoData(today);
  data.dishes.find((dish) => dish.name === "Ratatouille")!.recipeUrl =
    "https://recettes.example.test/ratatouille";
  data.mealNotes = [
    {
      ...newRowDefaults(),
      id: newId(),
      date: today,
      slot: "dinner",
      label: "Chez les voisins",
    },
  ];
  for (const table of TABLE_NAMES) {
    for (const row of data[table]) row.serverVersion = OPENED;
  }
  return data;
}

/** Changes the width of the screen. */
let resize: (width: number) => void;

async function show(
  { Screen, table, column, value }: SmallForm,
  prepare?: (data: Dataset) => void,
) {
  resize = stubScreenWidth(1280);
  const data = received();
  prepare?.(data);
  await seedLocalDb(db, data);
  await advanceCursor(db, OPENED);
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <LocalDbProvider db={db}>
        <Screen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  if (Screen === DishesScreen) await screen.findByRole("grid");
  const row = (data[table] as unknown as Record<string, unknown>[]).find(
    (candidate) => candidate[column] === value,
  )!;
  return { user: userEvent.setup(), id: row.id as string };
}

/** What a sync brings: `change`, up to `version`. */
const write = async (
  table: TableName,
  id: string,
  changes: Record<string, unknown>,
  version = LATER,
) => {
  await db.table(table).update(id, { ...changes, serverVersion: version });
  await advanceCursor(db, version);
};
const receive = (...change: Parameters<typeof write>) =>
  act(() => write(...change));

/** Time for the screen to follow the database, when nothing shows it did. */
const settle = () => act(() => new Promise((done) => setTimeout(done, 50)));

const fieldOf = (form: SmallForm) =>
  screen.findByRole("textbox", { name: form.field });

async function typeMine(user: UserEvent, form: SmallForm) {
  const field = await fieldOf(form);
  await user.clear(field);
  await user.type(field, form.mine);
}

const closed = (form: SmallForm) =>
  waitFor(() =>
    expect(screen.queryByRole("textbox", { name: form.field })).toBeNull(),
  );

const queued = async () =>
  (await db.mutations.orderBy("seq").toArray()).map(
    ({ type, table, rowId, fields, baseVersion }) => ({
      type,
      table,
      rowId,
      fields,
      baseVersion,
    }),
  );
const rowOf = ({ table }: SmallForm, id: string) => db.table(table).get(id);

describe.each(FORMS)(
  "$name left open while the other phone changes it (ticket #190)",
  (form) => {
    const { table, column, value, theirs, mine } = form;

    it.each([
      { when: "before the first key", early: true, version: form.early },
      { when: "after the last key", early: false, version: form.late },
    ])(
      "announces the version of the value it shows: change received $when",
      async ({ early, version }) => {
        const { user, id } = await show(form);
        await form.open(user, value);
        await fieldOf(form);

        if (early) await receive(table, id, { [column]: theirs });
        if (early && version === LATER) {
          await waitFor(async () =>
            expect(await fieldOf(form)).toHaveValue(theirs),
          );
        }
        await typeMine(user, form);
        if (!early) await receive(table, id, { [column]: theirs });
        if (!early && version === LATER) {
          expect(await screen.findByText(/Modifié sur un autre/)).toBeVisible();
        }
        expect(await fieldOf(form)).toHaveValue(mine);
        await user.keyboard("{Enter}");
        await closed(form);

        expect(await queued()).toEqual([
          {
            type: "update",
            table,
            rowId: id,
            fields: { [column]: mine },
            baseVersion: version,
          },
        ]);
      },
    );

    it("does not pretend a change that is not shown yet was seen", async () => {
      const { user, id } = await show(form);
      await form.open(user, value);
      await typeMine(user, form);
      const field = await fieldOf(form);

      await act(async () => {
        // In one transaction, as a sync writes it: the screen follows once
        // it is over.
        await db.transaction("rw", db.tables, () =>
          write(table, id, { [column]: theirs }),
        );
        // Pressed before the screen has shown what was received.
        expect(document.body).not.toHaveTextContent(theirs);
        if (field.closest("form")) fireEvent.submit(field.closest("form")!);
        else fireEvent.keyDown(field, { key: "Enter" });
      });
      await closed(form);

      expect(await queued()).toMatchObject([
        { fields: { [column]: mine }, baseVersion: OPENED },
      ]);
    });

    it("writes nothing when nothing was typed", async () => {
      const { user, id } = await show(form);
      await form.open(user, value);
      const field = await fieldOf(form);

      await receive(table, id, { [column]: theirs });
      field.focus();
      await user.keyboard("{Enter}");

      if (form.name !== "an article of the list") await closed(form);
      expect(await queued()).toEqual([]);
      expect(await rowOf(form, id)).toMatchObject({ [column]: theirs });
    });

    it("keeps what is typed when the other phone deletes it, which comes back", async () => {
      const { user, id } = await show(form);
      await form.open(user, value);
      await typeMine(user, form);
      const field = await fieldOf(form);

      await receive(table, id, { deletedAt: DELETED_AT });
      await settle();
      expect(field).toBeInTheDocument();
      expect(field).toHaveValue(mine);
      expect(field).toHaveFocus();
      await user.keyboard("{Enter}");
      await closed(form);

      expect(await queued()).toEqual([
        {
          type: "update",
          table,
          rowId: id,
          fields: { [column]: mine, deletedAt: null },
          baseVersion: OPENED,
        },
      ]);
      expect(await rowOf(form, id)).toMatchObject({
        [column]: mine,
        deletedAt: null,
      });
    });

    it.each([
      { state: "sent", sent: true, version: LATEST },
      // Its own change hides what was received since.
      { state: "not sent yet", sent: false, version: OPENED },
    ])(
      "starts again from what it shows, opened again after a change $state",
      async ({ sent, version }) => {
        const { user, id } = await show(form);
        await form.open(user, value);
        await typeMine(user, form);
        await user.keyboard("{Enter}");
        await closed(form);
        const before = (await queued()).length;

        await receive(table, id, {}, LATEST);
        if (sent) await act(() => db.mutations.clear());
        await settle();
        await form.open(user, mine);
        const field = await fieldOf(form);
        expect(field).toHaveValue(mine);
        field.focus();
        await user.type(field, "s{Enter}");
        await closed(form);

        expect((await queued()).slice(sent ? 0 : before)).toMatchObject([
          { fields: { [column]: `${mine}s` }, baseVersion: version },
        ]);
      },
    );
  },
);

const formNamed = (name: string) => FORMS.find((form) => form.name === name)!;

describe("what is typed, when the other phone moves it out of sight (ticket #190)", () => {
  it("changes the hue of a category without putting its old name back", async () => {
    const form = formNamed("a category");
    const { user, id } = await show(form);
    await form.open(user, form.value);
    await receive("categories", id, { label: form.theirs });

    const hues = screen.getByRole("radiogroup", { name: "Couleur" });
    const [other] = within(hues)
      .getAllByRole("radio")
      .filter((hue) => hue.getAttribute("aria-checked") !== "true");
    await user.click(other!);
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await closed(form);

    expect(await queued()).toMatchObject([{ baseVersion: OPENED }]);
    expect(Object.keys((await queued())[0]!.fields!)).toEqual(["color"]);
    expect((await rowOf(form, id)).label).toBe(form.theirs);
  });

  it("keeps the last store open once the other phone has deleted it", async () => {
    const form = formNamed("a store");
    const { user, id } = await show(form);
    await act(() =>
      db.stores
        .filter((store) => store.id !== id)
        .modify({
          deletedAt: DELETED_AT,
        }),
    );
    await form.open(user, form.value);
    await typeMine(user, form);
    await receive("stores", id, { deletedAt: DELETED_AT });

    await settle();
    expect(await fieldOf(form)).toHaveValue(form.mine);
  });

  it("does not count as seen a name hidden by the failure of a first try", async () => {
    const form = formNamed("the name in the table of dishes");
    const { user, id } = await show(form);
    await form.open(user, form.value);
    await typeMine(user, form);
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("Refused"));
    await user.keyboard("{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(/a échoué/);
    await receive("dishes", id, { name: form.theirs });
    await settle();
    expect(screen.queryByText(/Modifié sur un autre/)).toBeNull();
    await user.keyboard("{Enter}");
    await closed(form);

    expect(await queued()).toMatchObject([
      { fields: { name: form.mine }, baseVersion: OPENED },
    ]);
  });

  it("keeps the cell open when the dish leaves the result of the search", async () => {
    const form = formNamed("the name in the table of dishes");
    const { user, id } = await show(form);
    await user.type(
      screen.getByRole("searchbox", { name: /Rechercher/ }),
      "ratatouille",
    );
    await waitFor(() =>
      expect(screen.getAllByRole("rowheader")).toHaveLength(1),
    );
    await form.open(user, form.value);
    await typeMine(user, form);
    await receive("dishes", id, { name: form.theirs });

    expect(await screen.findByText(/Modifié sur un autre/)).toHaveTextContent(
      "« Tian »",
    );
    expect(await fieldOf(form)).toHaveValue(form.mine);
    expect(await fieldOf(form)).toHaveFocus();
  });

  it.each([
    { what: "moved to another store", change: "store" },
    { what: "given the name of an article of the menu", change: "label" },
  ])("keeps the panel of an article $what", async ({ change }) => {
    const form = formNamed("an article of the list");
    const { user, id } = await show(form);
    await form.open(user, form.value);
    await typeMine(user, form);
    const market = (await db.stores.toArray()).find(
      (store) => store.label === "Marché",
    )!;
    await receive(
      "shoppingItems",
      id,
      change === "store" ? { storeId: market.id } : { label: "Crème fraîche" },
    );

    await settle();
    const field = await fieldOf(form);
    expect(field).toHaveValue(form.mine);
    expect(field).toHaveFocus();
    await user.keyboard("{Enter}");
    await closed(form);
    expect(await queued()).toMatchObject([
      { rowId: id, fields: { label: form.mine }, baseVersion: OPENED },
    ]);
  });
});

describe("a gesture over what the other phone changed meanwhile (ticket #190)", () => {
  const nameCell = formNamed("the name in the table of dishes");
  const linkCell = formNamed("the link in the table of dishes");
  const article = formNamed("an article of the list");
  const freeText = formNamed("a free text");
  const clickElsewhere = (user: UserEvent) =>
    user.click(screen.getByRole("searchbox", { name: /Rechercher/ }));

  it.each([
    { what: "without having moved", keys: "" },
    {
      what: "after having moved and come back",
      keys: "{Home}{End}{Home}{ArrowDown}",
    },
  ])("writes no course when Enter is pressed $what", async ({ keys }) => {
    const { user, id } = await show(nameCell);
    expect((await db.dishes.get(id))!.course).toBe("main");
    await user.click(cell("Ratatouille", 2));
    await screen.findByRole("listbox");
    if (keys) await user.keyboard(keys);
    await receive("dishes", id, { course: "dessert" });
    await settle();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());

    expect(await queued()).toEqual([]);
  });

  it.each([
    { what: "put on", there: true, when: "after" },
    { what: "taken off", there: false, when: "after" },
    { what: "put on", there: true, when: "between" },
    { what: "taken off", there: false, when: "between" },
  ])(
    "leaves a category $what there $when the two touches of its chip here",
    async ({ there, when }) => {
      const { user, id } = await show(nameCell);
      const links = await db.dishCategories.where({ dishId: id }).toArray();
      const linkOf = (categoryId: string) =>
        links.find((link) => link.categoryId === categoryId);
      const category = (await db.categories.toArray()).find(
        (one) => (linkOf(one.id) === undefined) === there,
      )!;
      await user.click(cell("Ratatouille", 3));
      const chip = within(
        await screen.findByRole("group", { name: /^Catégories de/ }),
      ).getByRole("button", { name: category.label });
      await user.click(chip);
      if (when === "after") await user.click(chip);
      await act(async () => {
        await db.dishCategories.put({
          ...newRowDefaults(),
          id: dishCategoryId(id, category.id),
          dishId: id,
          categoryId: category.id,
          deletedAt: there ? null : DELETED_AT,
          serverVersion: LATER,
        });
        await advanceCursor(db, LATER);
      });
      await settle();
      if (when === "between") await user.click(chip);
      expect(chip).toHaveAttribute("aria-pressed", String(there));
      await user.keyboard("{Enter}");
      await waitFor(() => expect(chip).not.toBeInTheDocument());

      expect(await queued()).toEqual([]);
    },
  );

  it.each([
    { how: "a click elsewhere", leave: clickElsewhere },
    { how: "Tab", leave: (user: UserEvent) => user.keyboard("{Tab}") },
  ])(
    "does not take $how for an answer to the bubble of a cell",
    async ({ leave }) => {
      const { user, id } = await show(nameCell);
      await nameCell.open(user, nameCell.value);
      await typeMine(user, nameCell);
      await receive("dishes", id, { name: nameCell.theirs });
      await screen.findByText(/Modifié sur un autre/);
      await leave(user);
      await closed(nameCell);

      expect(await queued()).toMatchObject([
        { fields: { name: nameCell.mine }, baseVersion: OPENED },
      ]);
    },
  );

  it("writes nothing for a name typed then put back as it was", async () => {
    const { user, id } = await show(nameCell);
    await nameCell.open(user, nameCell.value);
    await user.type(await fieldOf(nameCell), "x{Backspace}");
    await receive("dishes", id, { name: nameCell.theirs });
    await settle();
    await clickElsewhere(user);
    await closed(nameCell);

    expect(await queued()).toEqual([]);
  });

  it("does not open a cell again with its first letter once the table is back", async () => {
    const { user } = await show(nameCell);
    act(() => cell("Ratatouille", 1).focus());
    await user.keyboard("Soupe");
    expect(await fieldOf(nameCell)).toHaveValue("Soupe");
    act(() => resize(500));
    await waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
    act(() => resize(1280));
    await screen.findByRole("grid");

    expect(screen.queryByRole("textbox", { name: nameCell.field })).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("puts back a link taken off from the version it was taken off in", async () => {
    const { user, id } = await show(linkCell);
    act(() => cell("Ratatouille", 5).focus());
    await user.keyboard("{Delete}");
    const undo = await screen.findByRole("button", { name: "Annuler" });
    await act(() => db.mutations.clear());
    await receive("dishes", id, { recipeUrl: linkCell.theirs });
    await user.click(undo);

    await waitFor(async () =>
      expect(await queued()).toMatchObject([
        { fields: { recipeUrl: linkCell.value }, baseVersion: OPENED },
      ]),
    );
  });

  it.each([
    { name: "a category", button: "Supprimer Rapide" },
    { name: "a store", button: "Supprimer Marché" },
  ])(
    "deletes $name from the version the question showed",
    async ({ name, button }) => {
      const form = formNamed(name);
      const { user, id } = await show(form);
      await user.click(await screen.findByRole("button", { name: button }));
      const question = await screen.findByRole("alertdialog");
      await receive(form.table, id, { label: form.theirs });
      await user.click(
        within(question).getByRole("button", { name: "Supprimer" }),
      );

      await waitFor(async () =>
        expect(await queued()).toMatchObject([
          { type: "delete", rowId: id, baseVersion: OPENED },
        ]),
      );
    },
  );

  it.each([
    { what: "moved to a store", role: "radio", name: /^Marché/ },
    { what: "made « pas urgent »", role: "button", name: /pas urgent/ },
    { what: "made regular", role: "button", name: /^Ajouter aux articles/ },
  ])(
    "brings back an article deleted there, $what while a name is typed",
    async ({ role, name }) => {
      const { user, id } = await show(article, (data) => {
        data.regularItems = [];
      });
      await article.open(user, article.value);
      await typeMine(user, article);
      await receive("shoppingItems", id, { deletedAt: DELETED_AT });
      await settle();
      await user.click(screen.getByRole(role, { name }));

      await waitFor(async () => expect(await queued()).toHaveLength(2));
      expect((await queued())[0]).toMatchObject({
        rowId: id,
        fields: { deletedAt: null },
        baseVersion: OPENED,
      });
      expect(await rowOf(article, id)).toMatchObject({ deletedAt: null });
    },
  );

  it("keeps the day of a free text being changed, out of a period made shorter", async () => {
    const settings = householdSettingsId();
    const { user, id } = await show(freeText, (data) => {
      data.mealNotes[0]!.date = addDays(today, 8);
      data.householdSettings = [
        {
          ...newRowDefaults(),
          id: settings,
          defaultStoreId: null,
          defaultStoreChosenAt: null,
          planLength: 10,
          planLengthChosenAt: DELETED_AT,
        },
      ];
    });
    await freeText.open(user, freeText.value);
    await typeMine(user, freeText);
    await receive("householdSettings", settings, { planLength: 7 });
    await settle();

    const field = await fieldOf(freeText);
    expect(field).toHaveValue(freeText.mine);
    expect(field).toHaveFocus();
    await user.keyboard("{Enter}");
    await closed(freeText);
    expect(await queued()).toMatchObject([
      { rowId: id, fields: { label: freeText.mine }, baseVersion: OPENED },
    ]);
    // Its day goes, once done.
    expect(
      screen.queryByRole("button", { name: new RegExp(freeText.mine) }),
    ).toBeNull();
  });

  it("lets a category deleted there go, once its form is cancelled", async () => {
    const form = formNamed("a category");
    const { user, id } = await show(form);
    await form.open(user, form.value);
    await typeMine(user, form);
    await receive("categories", id, { deletedAt: DELETED_AT });
    await settle();
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await closed(form);

    expect(
      screen.queryByRole("button", { name: `Modifier ${form.value}` }),
    ).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("keeps a free text being typed when midnight goes by", async () => {
    const { user } = await show(freeText);
    await freeText.open(user, freeText.value);
    await typeMine(user, freeText);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 24 * 3600 * 1000 });
    act(() => void window.dispatchEvent(new Event("focus")));
    await settle();
    vi.useRealTimers();

    const field = await fieldOf(freeText);
    expect(field).toHaveValue(freeText.mine);
    expect(field).toHaveFocus();
  });

  it("offers no « Annuler » for an article the other phone deleted first", async () => {
    const { user, id } = await show(article);
    await article.open(user, article.value);
    await typeMine(user, article);
    await receive("shoppingItems", id, { deletedAt: DELETED_AT });
    await settle();
    await user.click(
      screen.getByRole("button", { name: "Supprimer l’article" }),
    );
    await closed(article);

    expect(await screen.findByText(/supprimé/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Annuler" })).toBeNull();
    expect(await queued()).toEqual([]);
  });

  it("changes two free texts of one meal at the same time", async () => {
    const { user, id } = await show(freeText, (data) => {
      data.mealNotes.push({
        ...data.mealNotes[0]!,
        id: newId(),
        label: "Gâteau de Léa",
      });
    });
    await freeText.open(user, freeText.value);
    await typeMine(user, freeText);
    await freeText.open(user, "Gâteau de Léa");
    const [first, second] = await screen.findAllByRole("textbox", {
      name: freeText.field,
    });
    expect(first).toHaveValue(freeText.mine);
    expect(second).toHaveValue("Gâteau de Léa");
    await user.type(first!, "{Enter}");

    await waitFor(async () =>
      expect(await queued()).toMatchObject([
        { rowId: id, fields: { label: freeText.mine } },
      ]),
    );
    expect(second).toBeInTheDocument();
  });

  it("writes no store for a regular item given the one it has", async () => {
    const form = formNamed("a regular item");
    const { user, id } = await show(form);
    const { storeId } = (await db.regularItems.get(id))!;
    const stores = await db.stores.toArray();
    const label =
      stores.find((store) => store.id === storeId)?.label ?? "Sans magasin";
    await form.open(user, form.value);
    await user.click(screen.getByRole("button", { name: /^Magasin de/ }));
    const picker = await screen.findByRole("dialog");
    await user.click(within(picker).getByText(label));
    await receive("regularItems", id, {
      storeId: stores.find((store) => store.id !== storeId)!.id,
    });
    await user.click(screen.getByRole("button", { name: "Enregistrer" }));
    await closed(form);

    expect(await queued()).toEqual([]);
  });
});
