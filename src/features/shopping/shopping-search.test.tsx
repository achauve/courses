import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";

import { ShoppingScreen } from "./shopping-screen";

// Saturday 19 December 2026, in the morning. The data is fictitious.
const TODAY = "2026-12-19";

let db: LocalDb;
const scrollTo = vi.fn();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 10));
  vi.stubGlobal("scrollTo", scrollTo.mockClear());
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await db.delete();
});

type State = "toBuy" | "later" | "taken";

/** « Pâte » in every section of the list, among other articles. */
const ARTICLES: [store: string | null, label: string, state: State][] = [
  ["Supermarché", "Lait", "toBuy"],
  ["Supermarché", "Pâtes", "toBuy"],
  ["Supermarché", "Riz", "toBuy"],
  ["Marché", "Poires", "toBuy"],
  ["Marché", "PÂTE feuilletée", "later"],
  ["Marché", "Pommes", "taken"],
  ["Boulangerie", "Pâté en croûte", "taken"],
  [null, "Piles", "toBuy"],
];

async function renderScreen(articles = ARTICLES) {
  const data = buildDemoData(TODAY);
  const model = data.shoppingItems.find((item) => item.kind === "manual")!;
  await seedLocalDb(db, {
    ...data,
    mealDishes: [],
    shoppingItems: articles.map(([store, label, state], index) => ({
      ...model,
      id: newId(),
      label,
      storeId: data.stores.find((item) => item.label === store)?.id ?? null,
      checked: state === "taken",
      checkedAt: state === "taken" ? "2026-12-19T08:00:00.000Z" : null,
      notUrgent: state === "later" ? true : null,
      notUrgentAt: state === "later" ? "2026-12-18T09:00:00.000Z" : null,
      createdAt: `2026-12-18T09:00:0${index}.000Z`,
    })),
  });
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <ShoppingScreen />
    </LocalDbProvider>,
  );
  await screen.findByRole("searchbox", { name: "Rechercher un article" });
  return user;
}

const field = () =>
  screen.getByRole("searchbox", { name: "Rechercher un article" });
const clearButton = () =>
  screen.queryByRole("button", { name: "Effacer la recherche" });
const stores = () =>
  screen
    .queryAllByRole("heading", { level: 2 })
    .map((heading) => heading.textContent);
/** Every article shown, by the name of its list (without its sync mark). */
const shown = () =>
  Object.fromEntries(
    screen
      .queryAllByRole("list")
      .filter((list) => / · /.test(list.getAttribute("aria-label") ?? ""))
      .map((list) => [
        list.getAttribute("aria-label"),
        within(list)
          .getAllByRole("checkbox")
          .map(
            (box) =>
              box.querySelector(".wrap-anywhere")!.firstChild!.textContent,
          ),
      ]),
  );
const box = (name: RegExp) => screen.getByRole("checkbox", { name });

const WHOLE_LIST = {
  "À acheter · Supermarché": ["Lait", "Pâtes", "Riz"],
  "À acheter · Marché": ["Poires"],
  "Pris · Marché": ["Pommes"],
  "À acheter · Sans magasin": ["Piles"],
};

describe("the search of an article (ticket #274)", () => {
  it("shows only the articles that match, taken and « pas urgent » included, in their store", async () => {
    const user = await renderScreen();
    expect(shown()).toEqual(WHOLE_LIST);

    await user.type(field(), "pate");

    expect(shown()).toEqual({
      "À acheter · Supermarché": ["Pâtes"],
      "Pas urgent · Marché": ["PÂTE feuilletée"],
      "Pris · Boulangerie": ["Pâté en croûte"],
    });
    // « Sans magasin » has no result: it is not shown. Nothing says that a
    // whole store is taken, or how much is left to buy in it.
    expect(stores()).toEqual([
      "Supermarché1 résultat",
      "Marché1 résultat",
      "Boulangerie1 résultat",
    ]);
    expect(screen.getByText("3 articles trouvés")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("offers nothing that acts on a whole store", async () => {
    const user = await renderScreen();
    const wholeStore = () =>
      screen.queryAllByRole("button", { name: /^(Vider|Ordonner)/ });
    expect(wholeStore()).not.toHaveLength(0);

    await user.type(field(), "p");

    expect(shown()["Pris · Marché"]).toEqual(["Pommes"]);
    expect(wholeStore()).toHaveLength(0);
  });

  it("finds the taken articles that are hidden, and leaves the setting as it is", async () => {
    const user = await renderScreen();
    const hide = () =>
      screen.queryByRole("button", { name: "Masquer les articles pris" });
    await user.click(hide()!);
    await waitFor(() => expect(shown()).not.toHaveProperty("Pris · Marché"));

    await user.type(field(), "pomme");
    expect(shown()).toEqual({ "Pris · Marché": ["Pommes"] });
    expect(hide()).toBeNull();

    await user.clear(field());
    expect(shown()).not.toHaveProperty("Pris · Marché");
    expect(hide()).toHaveAttribute("aria-pressed", "true");
  });

  it("finds an article when everything is taken", async () => {
    const user = await renderScreen([
      ["Marché", "Pommes", "taken"],
      ["Marché", "Poires", "taken"],
    ]);
    const allTaken = () =>
      screen.queryByRole("heading", { name: "Tout est pris" });
    expect(allTaken()).toBeVisible();

    await user.type(field(), "pomme");
    expect(shown()).toEqual({ "Pris · Marché": ["Pommes"] });
    expect(allTaken()).toBeNull();

    await user.click(clearButton()!);
    expect(allTaken()).toBeVisible();
  });

  it("says when nothing matches", async () => {
    const user = await renderScreen();

    await user.type(field(), "Xyz");

    expect(
      screen.getByRole("heading", {
        name: /^Aucun article ne contient «.Xyz.»$/,
      }),
    ).toBeVisible();
    expect(shown()).toEqual({});
    expect(screen.getByText("Aucun article trouvé")).toHaveAttribute(
      "role",
      "status",
    );
  });

  it("is cleared by its button: the list is as it was, at the same place", async () => {
    const user = await renderScreen();
    expect(clearButton()).toBeNull();
    // « Boulangerie », where everything is taken, was unfolded.
    await user.click(screen.getByRole("button", { name: /^Boulangerie/ }));
    const before = { ...WHOLE_LIST, "Pris · Boulangerie": ["Pâté en croûte"] };
    expect(shown()).toEqual(before);

    vi.stubGlobal("scrollY", 140);
    await user.type(field(), "la");
    vi.stubGlobal("scrollY", 0);
    expect(scrollTo).not.toHaveBeenCalled();
    await user.click(clearButton()!);

    expect(field()).toHaveValue("");
    expect(shown()).toEqual(before);
    expect(clearButton()).toBeNull();
    expect(scrollTo.mock.calls).toEqual([[{ top: 140, behavior: "instant" }]]);
  });

  it("keeps the focus where it is when cleared, and in the field from the keyboard", async () => {
    const user = await renderScreen();
    await user.type(field(), "la");
    await user.click(clearButton()!);
    expect(field()).toHaveFocus();

    // The keyboard of the phone was closed: it does not come back.
    await user.type(field(), "la");
    act(() => field().blur());
    await user.click(clearButton()!);
    expect(field()).not.toHaveFocus();

    await user.type(field(), "la");
    await user.tab();
    expect(clearButton()).toHaveFocus();
    await user.keyboard("{Enter}");
    expect(field()).toHaveFocus();
  });

  it("writes nothing", async () => {
    const user = await renderScreen();
    const before = await readDataset(db);
    const meta = await db.meta.toArray();

    await user.type(field(), "pate");
    await user.click(clearButton()!);

    expect(await readDataset(db)).toEqual(before);
    expect(await db.meta.toArray()).toEqual(meta);
    expect(await db.mutations.count()).toBe(0);
  });

  it("checks and unchecks an article, which stays among the results", async () => {
    const user = await renderScreen();
    await user.type(field(), "pates");

    await user.click(box(/^Pâtes/));
    await waitFor(() =>
      expect(shown()).toEqual({ "Pris · Supermarché": ["Pâtes"] }),
    );
    expect(box(/^Pâtes/)).toBeChecked();

    await user.click(box(/^Pâtes/));
    await waitFor(() =>
      expect(shown()).toEqual({ "À acheter · Supermarché": ["Pâtes"] }),
    );

    await user.click(box(/^Pâtes/));
    await waitFor(() => expect(box(/^Pâtes/)).toBeChecked());
    await user.click(clearButton()!);
    await waitFor(() =>
      expect(shown()).toEqual({
        ...WHOLE_LIST,
        "À acheter · Supermarché": ["Lait", "Riz"],
        "Pris · Supermarché": ["Pâtes"],
      }),
    );
  });

  it("opens and deletes an article, and puts it back", async () => {
    const user = await renderScreen();
    await user.type(field(), "pates");

    await user.click(
      screen.getByRole("button", { name: "Options pour Pâtes" }),
    );
    const sheet = await screen.findByRole("dialog", { name: "Pâtes" });
    await user.click(within(sheet).getByRole("button", { name: /^Supprimer/ }));
    expect(
      await screen.findByRole("heading", {
        name: /^Aucun article ne contient/,
      }),
    ).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() =>
      expect(shown()).toEqual({ "À acheter · Supermarché": ["Pâtes"] }),
    );
    expect(field()).toHaveValue("pates");
  });

  it("ends when an article is added, so that it shows up", async () => {
    const user = await renderScreen();
    await user.type(field(), "pate");

    await user.type(
      screen.getByRole("combobox", { name: "Nouvel article" }),
      "Beurre{Enter}",
    );

    expect(field()).toHaveValue("");
    await waitFor(() => expect(box(/^Beurre/)).toBeVisible());
  });

  it("is not offered when there is nothing to search, and spaces search nothing", async () => {
    const user = await renderScreen();
    await user.type(field(), "  ");
    expect(shown()).toEqual(WHOLE_LIST);

    await act(() => db.shoppingItems.clear());
    await screen.findByRole("heading", {
      name: "Rien à acheter pour l’instant",
    });
    expect(screen.queryByRole("searchbox")).toBeNull();
  });

  it("is forgotten when the list becomes empty: what comes next all shows (ticket #276)", async () => {
    const user = await renderScreen([["Marché", "Pommes", "toBuy"]]);
    await user.type(field(), "pomme");
    const [apples] = await db.shoppingItems.toArray();

    await act(() => db.shoppingItems.clear());
    await waitFor(() => expect(screen.queryByRole("searchbox")).toBeNull());
    // The other phone adds an article.
    await act(() =>
      db.shoppingItems.put({ ...apples!, id: newId(), label: "Riz" }),
    );

    expect(await screen.findByRole("searchbox")).toHaveValue("");
    expect(shown()).toEqual({ "À acheter · Marché": ["Riz"] });
  });
});
