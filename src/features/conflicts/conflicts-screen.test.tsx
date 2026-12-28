import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeMembers } from "@/lib/local-db/meta";
import { listPendingMutations } from "@/lib/local-db/mutations";
import type { Snapshot } from "@/lib/local-db/queries";
import { sharedReadsOf, type SharedQuery } from "@/lib/local-db/shared-reads";
import { createTestDb } from "@/lib/local-db/testing";
import { mealDishId, newId } from "@/lib/model/ids";
import { newRowDefaults } from "@/lib/model/schema";

import { ConflictsScreen } from "./conflicts-screen";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/conflits",
}));

const BOB = "b0b00000-0000-4000-8000-000000000002";
const AT = "2026-12-18T18:42:00.000Z";

let db: LocalDb;

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 10));
  db = createTestDb();
  await storeMembers(db, [{ id: BOB, displayName: "Bob" }]);
});

afterEach(async () => {
  vi.useRealTimers();
  await db.delete();
});

const synced = (version: number) => ({
  ...newRowDefaults(),
  serverVersion: version,
  createdAt: AT,
  updatedAt: AT,
});

async function renamedDish() {
  const dish = {
    ...synced(3),
    id: newId(),
    name: "Gratin dauphinois",
    recipeUrl: null,
    course: "main" as const,
    defaultStoreId: null,
    mergedInto: null,
  };
  const copy = {
    ...synced(4),
    id: newId(),
    name: "Gratin de mamie",
    recipeUrl: null,
    course: "main" as const,
    defaultStoreId: null,
    mergedInto: null,
    conflictOf: dish.id,
    conflictKind: "edit" as const,
    conflictBy: BOB,
    conflictAt: AT,
  };
  await db.dishes.bulkAdd([dish, copy]);
  await db.dishIngredients.add({
    ...synced(5),
    id: newId(),
    dishId: dish.id,
    label: "Pommes de terre",
    position: 1,
    defaultStoreId: null,
  });
  await db.mealDishes.add({
    ...synced(6),
    id: mealDishId("2026-12-21", "lunch", dish.id),
    date: "2026-12-21",
    slot: "lunch",
    dishId: dish.id,
  });
  return { dish, copy };
}

function renderScreen() {
  const user = userEvent.setup();
  const { unmount } = render(
    <LocalDbProvider db={db}>
      <ConflictsScreen />
    </LocalDbProvider>,
  );
  return Object.assign(user, { unmount });
}

const card = (name: string) => screen.findByRole("listitem", { name });

describe("ConflictsScreen", () => {
  it("says there is nothing to sort", async () => {
    renderScreen();
    expect(
      await screen.findByRole("heading", { name: "Aucun conflit à trier" }),
    ).toBeInTheDocument();
    expect(screen.getByText("Rien à trier")).toBeInTheDocument();
  });

  it("shows both versions of a dish, the copy as its name alone", async () => {
    await renamedDish();
    renderScreen();

    const conflict = await card("Gratin dauphinois");
    expect(within(conflict).getByText("Plat")).toBeInTheDocument();
    expect(
      within(conflict).getByText(
        "Deux modifications de ce plat se sont croisées. Celle de Bob a été mise de côté : rien n’a été écrasé.",
      ),
    ).toBeInTheDocument();
    const inPlace = within(conflict).getByRole("group", {
      name: "Version en place",
    });
    expect(
      within(inPlace).getByText("1 ingrédient · prévu au déjeuner de lundi"),
    ).toBeInTheDocument();
    const aside = within(conflict).getByRole("group", {
      name: "Version de Bob, mise de côté",
    });
    expect(within(aside).getByText("Gratin de mamie")).toBeInTheDocument();
    expect(
      within(aside).getByText(
        "Le nom seul : ingrédients et repas restent sur l’autre version",
      ),
    ).toBeInTheDocument();
    expect(
      within(conflict).getByRole("button", { name: "Garder les deux plats" }),
    ).toBeInTheDocument();
  });

  it("leads to the stores screen from the card of a store", async () => {
    const store = { ...synced(3), id: newId(), label: "Marché", position: 1 };
    await db.stores.bulkAdd([
      store,
      {
        ...store,
        id: newId(),
        label: "Halles",
        conflictOf: store.id,
        conflictKind: "edit",
        conflictBy: BOB,
        conflictAt: AT,
      },
    ]);
    renderScreen();

    expect(
      within(await card("Marché")).getByRole("link", {
        name: "Voir les magasins",
      }),
    ).toHaveAttribute("href", "/courses/magasins");
  });

  it("writes a choice only once its « Annuler » has gone", async () => {
    const { dish, copy } = await renamedDish();
    const user = renderScreen();

    const conflict = await card("Gratin dauphinois");
    await user.click(
      within(conflict).getByRole("button", { name: "Garder ce nom" }),
    );

    expect(
      await screen.findByText(
        "« Gratin de mamie » gardé, le doublon est supprimé.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole("listitem")).not.toBeInTheDocument();
    expect(await listPendingMutations(db)).toEqual([]);

    // Closing the message writes the choice.
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    await waitFor(async () =>
      expect((await db.dishes.get(copy.id))!.deletedAt).not.toBeNull(),
    );
    expect((await db.dishes.get(dish.id))!.name).toBe("Gratin de mamie");
    expect(
      await screen.findByRole("heading", { name: "Aucun conflit à trier" }),
    ).toBeInTheDocument();
  });

  it("never shows the card nor the counter again while the choice is written", async () => {
    const { copy } = await renamedDish();
    const user = renderScreen();
    await user.click(
      within(await card("Gratin dauphinois")).getByRole("button", {
        name: "Garder ce nom",
      }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
    );

    // Anything that shows up again between the end of « Annuler » and the
    // write reaching the live queries.
    const shown: string[] = [];
    const observer = new MutationObserver(() => {
      if (screen.queryByRole("listitem")) shown.push("card");
      if (document.querySelector("[data-conflict-count]"))
        shown.push("counter");
    });
    observer.observe(document.body, { childList: true, subtree: true });
    try {
      await user.keyboard("{Escape}");
      await waitFor(async () =>
        expect((await db.dishes.get(copy.id))!.deletedAt).not.toBeNull(),
      );
      // The title is there since the choice was made: it does not say that the
      // screen has read the database again. What the screen reads does.
      await waitFor(() => {
        const read = sharedReadsOf(db).peek({
          key: "snapshot",
        } as SharedQuery<Snapshot | undefined>);
        expect(
          read.status === "read" &&
            read.value?.dishes.find((row) => row.id === copy.id)?.deletedAt,
        ).toBeTruthy();
      });
      expect(
        await screen.findByRole("heading", { name: "Aucun conflit à trier" }),
      ).toBeInTheDocument();
    } finally {
      observer.disconnect();
    }
    expect(shown).toEqual([]);
  });

  it("brings the card back, unwritten, on « Annuler »", async () => {
    await renamedDish();
    const user = renderScreen();

    await user.click(
      within(await card("Gratin dauphinois")).getByRole("button", {
        name: "Garder cette version",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Annuler" }));

    expect(await card("Gratin dauphinois")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        screen.getByRole("heading", { level: 2, name: "Gratin dauphinois" }),
      ).toHaveFocus(),
    );
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("writes a choice still waiting when the screen is left", async () => {
    const { copy } = await renamedDish();
    const user = renderScreen();

    await user.click(
      within(await card("Gratin dauphinois")).getByRole("button", {
        name: "Garder les deux plats",
      }),
    );
    expect(
      await screen.findByText("Les deux versions sont gardées."),
    ).toBeInTheDocument();
    expect(await listPendingMutations(db)).toEqual([]);

    act(() => user.unmount());
    await waitFor(async () =>
      expect(await db.dishes.get(copy.id)).toMatchObject({
        deletedAt: null,
        conflictKind: null,
      }),
    );
  });

  it("offers to keep or delete a dish deleted while completed", async () => {
    const dish = {
      ...synced(3),
      id: newId(),
      name: "Curry",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
      conflictKind: "delete" as const,
      conflictBy: BOB,
      conflictAt: AT,
    };
    await db.dishes.add(dish);
    const user = renderScreen();

    const conflict = await card("Curry");
    expect(
      within(conflict).getByText(
        "Bob a supprimé ce plat pendant qu’une autre modification y était faite : rien n’a été supprimé.",
      ),
    ).toBeInTheDocument();
    expect(
      within(conflict).getByText("Il n’est prévu dans aucun repas à venir"),
    ).toBeInTheDocument();
    expect(
      within(conflict).queryByRole("button", { name: /Garder les deux/ }),
    ).not.toBeInTheDocument();

    await user.click(
      within(conflict).getByRole("button", { name: "Supprimer le plat" }),
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Annuler" })).toHaveFocus(),
    );
    await user.keyboard("{Escape}");
    await waitFor(async () =>
      expect((await db.dishes.get(dish.id))!.deletedAt).not.toBeNull(),
    );
  });

  it("opens the card of the dish an ingredient in conflict belongs to", async () => {
    const { dish } = await renamedDish();
    const [line] = await db.dishIngredients.toArray();
    await db.dishIngredients.add({
      ...line!,
      id: newId(),
      label: "Pommes de terre nouvelles",
      serverVersion: 9,
      conflictOf: line!.id,
      conflictKind: "edit",
      conflictBy: BOB,
      conflictAt: "2026-12-18T19:00:00.000Z",
    });
    const user = renderScreen();

    const conflict = await card("Pommes de terre");
    expect(within(conflict).getByText("Ingrédient")).toBeInTheDocument();
    await user.click(
      within(conflict).getByRole("button", { name: "Ouvrir la fiche" }),
    );
    const sheet = await screen.findByRole("dialog", { name: dish.name });
    // The copy of the line shows its mention on the card of the dish.
    const copyLine = within(sheet)
      .getByText("Pommes de terre nouvelles")
      .closest("li")!;
    expect(
      await within(copyLine).findByText(/^Conflit · Bob,/),
    ).toBeInTheDocument();
  });
});
