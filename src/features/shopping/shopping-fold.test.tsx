import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { readDeviceSetting, storeDeviceSetting } from "@/lib/local-db/meta";
import { purgeDevice } from "@/lib/local-db/purge";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { ShoppingItem } from "@/lib/model/schema";

import { ShoppingScreen } from "./shopping-screen";
import { FOLDED_STORES } from "./use-folded-stores";

// Saturday 19 December 2026, in the morning. The data is fictitious.
const TODAY = "2026-12-19";

let db: LocalDb;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 10));
  vi.stubGlobal("scrollTo", vi.fn());
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await db.delete();
});

type State = "toBuy" | "later" | "taken";
type Article = [store: string | null, label: string, state: State];

/** « Boulangerie » has no article; everything is taken in « Marché ». */
const ARTICLES: Article[] = [
  ["Supermarché", "Lait", "toBuy"],
  ["Supermarché", "Riz", "toBuy"],
  ["Supermarché", "Moutarde", "later"],
  ["Supermarché", "Sel", "taken"],
  ["Marché", "Pommes", "taken"],
  [null, "Piles", "toBuy"],
];

const data = buildDemoData(TODAY);
const storeId = (label: string | null) =>
  data.stores.find((store) => store.label === label)?.id ?? null;
const model = data.shoppingItems.find((item) => item.kind === "manual")!;
const item = ([store, label, state]: Article, index = 0): ShoppingItem => ({
  ...model,
  id: newId(),
  label,
  storeId: storeId(store),
  checked: state === "taken",
  checkedAt: state === "taken" ? "2026-12-19T08:00:00.000Z" : null,
  notUrgent: state === "later" ? true : null,
  notUrgentAt: state === "later" ? "2026-12-18T09:00:00.000Z" : null,
  createdAt: `2026-12-18T09:00:0${index}.000Z`,
});

const open = async () => {
  const view = render(
    <LocalDbProvider db={db}>
      <ShoppingScreen />
    </LocalDbProvider>,
  );
  await screen.findByRole("searchbox");
  return view;
};

async function renderScreen(articles = ARTICLES) {
  await seedLocalDb(db, {
    ...data,
    mealDishes: [],
    shoppingItems: articles.map(item),
  });
  const { unmount } = await open();
  return { user: userEvent.setup(), unmount };
}

/** The header of a store that folds, null when it does not. */
const header = (store: string) =>
  screen.queryByRole("button", { name: new RegExp(`^${store}.*\\d`) });
const isOpen = (store: string) =>
  header(store)!.getAttribute("aria-expanded") === "true";
const box = (label: string) =>
  screen.queryByRole("checkbox", { name: new RegExp(`^${label}`) });
const button = (name: string) => screen.queryByRole("button", { name });
const kept = async () =>
  JSON.parse((await readDeviceSetting(db, FOLDED_STORES)) ?? "[]") as string[];

describe("the stores that fold (ticket #276)", () => {
  it("folds a store into one line, with its articles to buy and their count, and unfolds it", async () => {
    const { user } = await renderScreen();
    expect(isOpen("Supermarché")).toBe(true);

    await user.click(header("Supermarché")!);

    expect(isOpen("Supermarché")).toBe(false);
    // Neither « pas urgent » nor taken in the line.
    expect(header("Supermarché")).toHaveTextContent(
      /^SupermarchéLait, Riz2 à acheter$/,
    );
    // Screen readers have the name and the count.
    expect(header("Supermarché")).toHaveAccessibleName(
      /^Supermarché ?2 à acheter$/,
    );
    expect(box("Lait")).toBeNull();
    expect(button("Ordonner les articles, Supermarché")).toBeNull();
    expect(box("Piles")).toBeVisible();

    await user.click(header("Supermarché")!);
    expect(box("Lait")).toBeVisible();
    expect(button("Ordonner les articles, Supermarché")).toBeVisible();
  });

  it("keeps the folded stores on the device only, until it is wiped", async () => {
    const { user, unmount } = await renderScreen();
    const before = await readDataset(db);

    await user.click(header("Supermarché")!);
    await waitFor(async () =>
      expect(await kept()).toEqual([storeId("Supermarché")]),
    );
    expect(await db.mutations.count()).toBe(0);
    expect(await readDataset(db)).toEqual(before);

    unmount();
    const { unmount: close } = await open();
    expect(isOpen("Supermarché")).toBe(false);
    expect(isOpen("Sans magasin")).toBe(true);

    close();
    await purgeDevice(db, { revocationPending: false });
    expect(await readDeviceSetting(db, FOLDED_STORES)).toBeNull();
  });

  it("folds then unfolds every store with something to buy at once", async () => {
    const { user } = await renderScreen();

    await user.click(button("Tout replier")!);
    expect(isOpen("Supermarché")).toBe(false);
    expect(isOpen("Sans magasin")).toBe(false);
    expect(screen.queryAllByRole("checkbox")).toHaveLength(0);

    // One of them opened again: there is something to fold.
    await user.click(header("Sans magasin")!);
    expect(button("Tout replier")).toBeVisible();
    await user.click(header("Sans magasin")!);

    await user.click(button("Tout déplier")!);
    expect(isOpen("Supermarché")).toBe(true);
    expect(isOpen("Sans magasin")).toBe(true);
    await waitFor(async () => expect(await kept()).toEqual([]));
  });

  it("leaves the stores where everything is taken out of « Tout replier »", async () => {
    const { user } = await renderScreen();

    await user.click(button("Tout replier")!);
    await user.click(button("Tout déplier")!);
    expect(isOpen("Marché")).toBe(false);

    await user.click(header("Marché")!);
    await user.click(button("Tout replier")!);
    expect(isOpen("Marché")).toBe(true);
    // It does not count for the button either.
    expect(button("Tout déplier")).toBeVisible();
    await waitFor(async () =>
      expect(await kept()).toEqual([storeId("Supermarché"), "none"]),
    );
  });

  it("does not fold a store alone in the list, even one folded before", async () => {
    await storeDeviceSetting(
      db,
      FOLDED_STORES,
      JSON.stringify([storeId("Supermarché")]),
    );
    await renderScreen(ARTICLES.slice(0, 2));

    expect(header("Supermarché")).toBeNull();
    expect(box("Lait")).toBeVisible();
    expect(button("Tout replier")).toBeNull();
    expect(button("Tout déplier")).toBeNull();
    expect(screen.queryByText(/^Aucun article pour/)).toBeNull();
    // It is still folded for the next list.
    await act(() => db.shoppingItems.put(item([null, "Piles", "toBuy"])));
    await waitFor(() => expect(isOpen("Supermarché")).toBe(false));
  });

  it("names the stores without any article under the list", async () => {
    await renderScreen();
    expect(
      screen.getByText("Aucun article pour Boulangerie."),
    ).toBeInTheDocument();
  });

  it("looks into the folded stores during a search, then folds them back", async () => {
    const { user } = await renderScreen();
    await user.click(button("Tout replier")!);

    await user.type(screen.getByRole("searchbox"), "l");
    expect(box("Lait")).toBeVisible();
    expect(box("Sel")).toBeVisible();
    expect(box("Piles")).toBeVisible();
    expect(button("Tout replier")).toBeNull();
    expect(button("Tout déplier")).toBeNull();

    await user.click(button("Effacer la recherche")!);
    expect(isOpen("Supermarché")).toBe(false);
    expect(isOpen("Sans magasin")).toBe(false);
    expect(await kept()).toHaveLength(2);
  });

  describe("where everything is taken", () => {
    it("folds by itself, and opens again without a trace on what is kept", async () => {
      const { user } = await renderScreen();
      await user.click(box("Piles")!);
      await waitFor(() =>
        expect(header("Sans magasin")).toHaveTextContent(/Tout est pris · 1$/),
      );
      expect(isOpen("Sans magasin")).toBe(false);

      await user.click(header("Sans magasin")!);
      expect(box("Piles")).toBeChecked();
      await user.click(header("Sans magasin")!);
      expect(box("Piles")).toBeNull();
      expect(await kept()).toEqual([]);

      // Something to buy comes from the other phone: open, as it was.
      await act(() => db.shoppingItems.put(item([null, "Colle", "toBuy"])));
      await waitFor(() => expect(box("Colle")).toBeVisible());
    });

    it("stays open when an article is put back to buy, though it was folded by hand", async () => {
      await storeDeviceSetting(
        db,
        FOLDED_STORES,
        JSON.stringify([storeId("Marché")]),
      );
      const { user } = await renderScreen();
      await user.click(header("Marché")!);

      await user.click(box("Pommes")!);

      await waitFor(() =>
        expect(header("Marché")).toHaveTextContent(/1 à acheter$/),
      );
      expect(box("Pommes")).not.toBeChecked();
      expect(await kept()).not.toContain(storeId("Marché"));
    });

    it("stays folded by hand all along, on the other phone too", async () => {
      const { user } = await renderScreen();
      await user.click(header("Sans magasin")!);
      const [batteries] = await db.shoppingItems
        .filter(({ label }) => label === "Piles")
        .toArray();

      // The other phone takes everything there, then adds an article.
      await act(() => db.shoppingItems.put({ ...batteries!, checked: true }));
      await waitFor(() =>
        expect(header("Sans magasin")).toHaveTextContent(/Tout est pris · 1$/),
      );
      expect(isOpen("Sans magasin")).toBe(false);
      await act(() => db.shoppingItems.put(item([null, "Colle", "toBuy"])));
      await waitFor(() =>
        expect(header("Sans magasin")).toHaveTextContent(/Colle1 à acheter$/),
      );
      expect(isOpen("Sans magasin")).toBe(false);
    });

    it("does not close under the eyes once opened again, though it was folded by hand", async () => {
      await storeDeviceSetting(
        db,
        FOLDED_STORES,
        JSON.stringify([storeId("Marché")]),
      );
      const { user } = await renderScreen();
      await user.click(header("Marché")!);

      // The other phone adds an article.
      await act(() =>
        db.shoppingItems.put(item(["Marché", "Poires", "toBuy"])),
      );
      await waitFor(() => expect(box("Poires")).toBeVisible());
      expect(box("Pommes")).toBeVisible();
      // Opened by hand, it is kept so.
      expect(await kept()).toEqual([]);

      // It folds like any other then, by its header or with all of them.
      await user.click(header("Marché")!);
      expect(isOpen("Marché")).toBe(false);
      await user.click(header("Marché")!);
      expect(isOpen("Marché")).toBe(true);
      await user.click(button("Tout replier")!);
      expect(isOpen("Marché")).toBe(false);
    });

    it("shows and folds the stores of « Revoir les articles pris »", async () => {
      const { user } = await renderScreen([
        ["Supermarché", "Sel", "taken"],
        ["Marché", "Pommes", "taken"],
      ]);
      await user.click(button("Revoir les articles pris")!);
      expect(box("Sel")).toBeVisible();
      expect(box("Pommes")).toBeVisible();

      await user.click(header("Marché")!);
      expect(box("Pommes")).toBeNull();
      expect(box("Sel")).toBeVisible();
      // Nothing is left to buy: there is nothing it could fold.
      expect(button("Tout replier")).toBeNull();
      expect(button("Tout déplier")).toBeNull();
    });
  });

  describe("when an article arrives in a folded store", () => {
    it("unfolds it for an article added here", async () => {
      const { user } = await renderScreen();
      await user.click(button("Tout replier")!);

      await user.type(
        screen.getByRole("combobox", { name: "Nouvel article" }),
        "Colle{Enter}",
      );

      await waitFor(() => expect(box("Colle")).toBeVisible());
      expect(isOpen("Supermarché")).toBe(false);
      expect(await kept()).not.toContain("none");
    });

    it("unfolds it for articles imported here", async () => {
      const { user } = await renderScreen();
      await user.click(button("Tout replier")!);

      await user.click(button("Importer une liste")!);
      const dialog = await screen.findByRole("dialog");
      await user.type(within(dialog).getByRole("textbox"), "Colle");
      await user.click(
        within(dialog).getByRole("button", { name: /^Importer 1 article/ }),
      );

      await waitFor(() => expect(box("Colle")).toBeVisible());
      expect(isOpen("Supermarché")).toBe(false);
    });

    it("unfolds those of the regular items added here", async () => {
      const { user } = await renderScreen();
      await user.click(button("Tout replier")!);

      await user.click(button("Articles réguliers")!);
      const panel = await screen.findByRole("dialog");
      await user.click(
        await within(panel).findByRole("checkbox", {
          name: "Beurre, Supermarché",
        }),
      );
      await user.click(
        await within(panel).findByRole("button", { name: "Ajouter 1 article" }),
      );

      // The panel has a box of this name too.
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      await waitFor(() => expect(box("Beurre")).toBeVisible());
      expect(isOpen("Sans magasin")).toBe(false);
    });

    it("unfolds the store an article is moved to, and the one « Annuler » puts it back in", async () => {
      const { user } = await renderScreen();
      await user.click(header("Supermarché")!);
      await user.click(button("Options pour Piles")!);
      await user.click(
        await screen.findByRole("radio", { name: "Supermarché" }),
      );
      await waitFor(() => expect(isOpen("Supermarché")).toBe(true));
      await waitFor(() => expect(button("Annuler")).toBeVisible());
      await user.click(header("Supermarché")!);

      await user.click(button("Annuler")!);
      await waitFor(() => expect(box("Piles")).toBeVisible());
      // Folded since: « Annuler » leaves it so.
      expect(isOpen("Supermarché")).toBe(false);
    });

    it("unfolds it when « Annuler » puts a deleted article back, the focus on it", async () => {
      const { user } = await renderScreen();
      await user.click(button("Options pour Lait")!);
      await user.click(
        await screen.findByRole("button", { name: "Supprimer l’article" }),
      );
      await waitFor(() => expect(button("Annuler")).toBeVisible());
      await user.click(header("Supermarché")!);

      await user.click(button("Annuler")!);

      await waitFor(() => expect(box("Lait")).toHaveFocus());
    });

    it("only counts what comes from the other phone", async () => {
      const { user } = await renderScreen();
      await user.click(header("Supermarché")!);

      await act(() =>
        db.shoppingItems.put(item(["Supermarché", "Farine", "toBuy"], 9)),
      );

      await waitFor(() =>
        expect(header("Supermarché")).toHaveTextContent(
          /^SupermarchéLait, Riz, Farine3 à acheter$/,
        ),
      );
      expect(isOpen("Supermarché")).toBe(false);
    });
  });

  it("leaves the mode « Ordonner » when every store is folded", async () => {
    const { user } = await renderScreen();
    await user.click(button("Ordonner les articles, Supermarché")!);
    expect(button("Terminé")).toBeVisible();
    // The store being sorted does not fold by its header.
    expect(header("Supermarché")).toBeNull();

    await user.click(button("Tout replier")!);

    expect(button("Terminé")).toBeNull();
    expect(isOpen("Supermarché")).toBe(false);
  });

  it("says so when it cannot be kept, folded all the same", async () => {
    const { user } = await renderScreen();
    vi.spyOn(db.meta, "put").mockRejectedValue(new Error("full"));

    await user.click(header("Supermarché")!);

    expect(isOpen("Supermarché")).toBe(false);
    expect(
      await screen.findByText(
        "Le réglage n’a pas pu être enregistré. Réessayez.",
      ),
    ).toBeVisible();
  });
});
