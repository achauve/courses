import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeMembers } from "@/lib/local-db/meta";
import { seedLocalDb } from "@/lib/local-db/seed";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";
import { newId } from "@/lib/model/ids";
import type { Dataset } from "@/lib/model/schema";

import { RegularItemsScreen } from "./regular-items-screen";

const TODAY = "2026-12-19";
/** The regular items of the demo data, in order. */
const DEMO = ["Lait", "Beurre", "Pain de mie", "Papier toilette", "Piles"];

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await db.delete();
});

const demo = () => buildDemoData(TODAY);

async function renderScreen(data: Dataset = demo()) {
  await seedLocalDb(db, data);
  const user = userEvent.setup();
  render(
    <LocalDbProvider db={db}>
      <RegularItemsScreen />
    </LocalDbProvider>,
  );
  await screen.findByRole("textbox", { name: "Nouvel article régulier" });
  return user;
}

const field = () =>
  screen.getByRole("textbox", { name: "Nouvel article régulier" });
const button = (name: string) => screen.getByRole("button", { name });
const rows = () =>
  within(
    screen.getByRole("list", {
      name: "Articles réguliers, dans l’ordre du foyer",
    }),
  ).getAllByRole("listitem");
const names = () =>
  rows().map((row) => row.querySelector(".font-medium")?.textContent);

describe("RegularItemsScreen", () => {
  it("lists the articles in the order of the household, each with its store", async () => {
    await renderScreen();
    expect(names()).toEqual(DEMO);
    expect(rows()[2]).toHaveTextContent("Pain de mieBoulangerie");
    expect(rows()[4]).toHaveTextContent("PilesSans magasin");
    expect(button("Déplacer Lait")).toHaveAttribute("aria-haspopup", "menu");
    expect(
      screen.getByRole("link", { name: "Liste de courses" }),
    ).toHaveAttribute("href", "/courses");
  });

  it("adds articles one after the other at the end, keeping the store and the cursor", async () => {
    const user = await renderScreen();
    await user.click(button("Magasin du nouvel article régulier : aucun"));
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    expect(field()).toHaveFocus();
    await user.type(field(), "Miel{Enter}Café{Enter}");

    await waitFor(() => expect(names()).toEqual([...DEMO, "Miel", "Café"]));
    expect(rows()[5]).toHaveTextContent("MielMarché");
    expect(rows()[6]).toHaveTextContent("CaféMarché");
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue("");
    expect(
      await screen.findByText("« Café » ajouté à la fin de la liste."),
    ).toHaveAttribute("role", "status");
  });

  it("refuses a name already there and keeps the text, accents counted", async () => {
    const user = await renderScreen();
    await user.type(field(), "lait{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "« Lait » est déjà dans vos articles réguliers.",
    );
    expect(field()).toBeInvalid();
    expect(field()).toHaveAccessibleDescription(/est déjà dans vos articles/);
    expect(field()).toHaveValue("lait");
    expect(field()).toHaveFocus();

    await user.clear(field());
    await user.type(field(), "Laît{Enter}");
    await waitFor(() => expect(names()).toEqual([...DEMO, "Laît"]));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("changes the name and the store in place, Escape giving up", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    const form = () => screen.getByRole("form", { name: "Modifier Lait" });
    expect(within(form()).getByRole("textbox", { name: "Nom" })).toHaveFocus();
    await user.keyboard("{Control>}a{/Control}Lait entier{Escape}");
    expect(button("Modifier Lait")).toHaveFocus();

    await user.click(button("Modifier Lait"));
    await user.keyboard("{Control>}a{/Control}Lait entier");
    await user.click(button("Magasin de Lait : Supermarché"));
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    // Nothing is written before « Enregistrer ».
    expect(await db.mutations.count()).toBe(0);
    await user.click(button("Enregistrer"));

    await waitFor(() => expect(button("Modifier Lait entier")).toHaveFocus());
    expect(rows()[0]).toHaveTextContent("Lait entierMarché");
    expect(await db.mutations.count()).toBe(1);
  });

  it("keeps the editor open when Escape closes the choice of the store", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    await user.click(button("Magasin de Lait : Supermarché"));
    await screen.findByRole("radio", { name: "Marché" });
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("radio")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("form", { name: "Modifier Lait" })).toBeVisible();
  });

  it("keeps the editor open on an Escape that comes before the focus is in the choice", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    const anchor = button("Magasin de Lait : Supermarché");
    await user.click(anchor);
    await screen.findByRole("radio", { name: "Marché" });
    act(() => anchor.focus());
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(screen.queryByRole("radio")).not.toBeInTheDocument(),
    );
    expect(screen.getByRole("form", { name: "Modifier Lait" })).toBeVisible();
  });

  it("refuses an empty name and that of another article", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    await user.keyboard("{Control>}a{/Control}{Backspace}{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Donnez un nom à l’article.",
    );
    await user.keyboard("beurre{Enter}");
    expect(screen.getByRole("alert")).toHaveTextContent(
      "« Beurre » est déjà dans vos articles réguliers.",
    );
    expect(await db.mutations.count()).toBe(0);
  });

  it("creates a store from the editor and takes it", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Piles"));
    await user.click(button("Magasin de Piles : aucun"));
    await user.type(
      await screen.findByRole("textbox", { name: "Nouveau magasin" }),
      "Quincaillerie{Enter}",
    );
    // The choice closes by itself, with the new store taken.
    await screen.findByRole("button", {
      name: "Magasin de Piles : Quincaillerie",
    });
    expect(screen.queryByRole("radio")).not.toBeInTheDocument();
    await user.click(button("Enregistrer"));
    await waitFor(() =>
      expect(rows()[4]).toHaveTextContent("PilesQuincaillerie"),
    );
  });

  it("moves an article with « Monter / Descendre », the handle keeping the focus", async () => {
    const user = await renderScreen();
    await user.click(button("Déplacer Lait"));
    expect(
      await screen.findByRole("menuitem", { name: "Monter" }),
    ).toHaveAttribute("aria-disabled", "true");
    await user.click(screen.getByRole("menuitem", { name: "Descendre" }));

    await waitFor(() =>
      expect(names().slice(0, 2)).toEqual(["Beurre", "Lait"]),
    );
    expect(screen.getByText("Lait, position 2 sur 5")).toBeInTheDocument();
    await waitFor(() => expect(button("Déplacer Lait")).toHaveFocus());
    const { regularItems } = await readDataset(db);
    const placed = (label: string) =>
      regularItems.find((item) => item.label === label)!.position;
    expect(placed("Lait")).toBeGreaterThan(placed("Beurre"));
  });

  it("deletes at once, focuses the next article, and « Annuler » puts it back in its place", async () => {
    const user = await renderScreen();
    await user.click(button("Supprimer Beurre"));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    await waitFor(() =>
      expect(names()).toEqual(DEMO.filter((name) => name !== "Beurre")),
    );
    expect(button("Modifier Pain de mie")).toHaveFocus();
    expect(
      screen.getByText("« Beurre » supprimé des articles réguliers."),
    ).toBeInTheDocument();

    await user.click(button("Annuler"));
    await waitFor(() => expect(names()).toEqual(DEMO));
    await waitFor(() => expect(button("Modifier Beurre")).toHaveFocus());
    // The shopping list is not touched.
    const tables = (await db.mutations.toArray()).map((m) => m.table);
    expect(new Set(tables)).toEqual(new Set(["regularItems"]));
  });

  it("explains itself when empty, and gives the focus to the field after the last deletion", async () => {
    const data = demo();
    const user = await renderScreen({
      ...data,
      regularItems: data.regularItems.slice(0, 1),
    });
    await user.click(button("Supprimer Lait"));
    expect(
      await screen.findByRole("heading", {
        name: "Pas encore d’article régulier",
      }),
    ).toBeInTheDocument();
    expect(field()).toHaveFocus();
  });

  it("does not block on two articles of one name: one can change store, be renamed or deleted", async () => {
    const data = demo();
    data.regularItems.push({
      ...data.regularItems[0],
      id: newId(),
      position: 9,
    });
    const user = await renderScreen(data);
    expect(names()).toEqual([...DEMO, "Lait"]);

    const last = () => within(rows()[5]);
    await user.click(last().getByRole("button", { name: "Modifier Lait" }));
    await user.click(button("Magasin de Lait : Supermarché"));
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    await user.click(button("Enregistrer"));
    await waitFor(() => expect(rows()[5]).toHaveTextContent("LaitMarché"));

    await user.click(last().getByRole("button", { name: "Modifier Lait" }));
    await user.keyboard("{Control>}a{/Control}Lait bio{Enter}");
    await waitFor(() => expect(names()).toEqual([...DEMO, "Lait bio"]));

    await user.click(button("Supprimer Lait"));
    await waitFor(() =>
      expect(names()).toEqual([...DEMO.slice(1), "Lait bio"]),
    );
  });

  it("shows « Sans magasin » once the store is deleted, in the same place", async () => {
    const data = demo();
    const store = data.stores.find((row) => row.label === "Boulangerie")!;
    store.deletedAt = "2026-12-18T18:42:00.000Z";
    await renderScreen(data);
    expect(names()).toEqual(DEMO);
    expect(rows()[2]).toHaveTextContent("Pain de mieSans magasin");
  });

  it("shows a version set aside under its original, flagged, without its own place or buttons", async () => {
    const data = demo();
    const author = newId();
    data.regularItems.push({
      ...data.regularItems[1],
      id: newId(),
      label: "Beurre demi-sel",
      conflictOf: data.regularItems[1].id,
      conflictKind: "edit",
      conflictBy: author,
      conflictAt: "2026-12-18T18:42:00.000Z",
    });
    await storeMembers(db, [{ id: author, displayName: "Alex" }]);
    await renderScreen(data);

    expect(rows()).toHaveLength(DEMO.length);
    await waitFor(() =>
      expect(rows()[1]).toHaveTextContent(/Beurre demi-selConflit · Alex/),
    );
    expect(
      screen.queryByRole("button", { name: "Modifier Beurre demi-sel" }),
    ).not.toBeInTheDocument();
  });

  it("gives the text back when the write fails", async () => {
    const user = await renderScreen();
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("Refused"));
    await user.type(field(), "Miel{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "L’article n’a pas pu être ajouté. Réessayez.",
    );
    expect(field()).toHaveValue("Miel");
  });

  /** The gesture of the other phone, received while the screen is open. */
  const received = (label: string, changes: Record<string, unknown>) =>
    act(async () => {
      await db.regularItems
        .filter((row) => row.label === label)
        .modify(changes);
    });

  it("keeps a rename received while the store is being changed", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    await received("Lait", { label: "Lait entier" });
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "Nom" })).toHaveValue(
        "Lait entier",
      ),
    );
    await user.click(button("Magasin de Lait entier : Supermarché"));
    await user.click(await screen.findByRole("radio", { name: "Marché" }));
    await user.click(button("Enregistrer"));

    await waitFor(() =>
      expect(rows()[0]).toHaveTextContent("Lait entierMarché"),
    );
    const [mutation] = await db.mutations.toArray();
    expect(Object.keys(mutation.fields!)).toEqual(["storeId"]);
  });

  it("says that the article being changed was deleted, and does not open it again if it comes back", async () => {
    const user = await renderScreen();
    await user.click(button("Modifier Lait"));
    await user.keyboard(" bio");
    await received("Lait", { deletedAt: "2026-12-18T18:42:00.000Z" });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "L’article que vous modifiiez a été supprimé entre-temps.",
    );
    expect(field()).toHaveFocus();

    await received("Lait", { deletedAt: null });
    await waitFor(() => expect(names()).toEqual(DEMO));
    expect(screen.queryByRole("form", { name: "Modifier Lait" })).toBeNull();
    expect(field()).toHaveFocus();
  });

  it("says why « Annuler » puts nothing back when the name was taken meanwhile", async () => {
    const user = await renderScreen();
    await user.click(button("Supprimer Lait"));
    await waitFor(() => expect(names()).toEqual(DEMO.slice(1)));
    await received("Beurre", { label: "Lait" });
    await user.click(button("Annuler"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "« Lait » est déjà dans vos articles réguliers.",
    );
    expect(field()).toHaveFocus();
  });

  it("offers « Annuler » again when putting back fails", async () => {
    const user = await renderScreen();
    await user.click(button("Supprimer Lait"));
    await waitFor(() => expect(names()).toEqual(DEMO.slice(1)));
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("Refused"));
    await user.click(button("Annuler"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "L’article n’a pas pu être remis. Réessayez.",
    );
    await user.click(await screen.findByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(names()).toEqual(DEMO));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
