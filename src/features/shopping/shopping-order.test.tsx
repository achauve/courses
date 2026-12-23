import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { seedLocalDb } from "@/lib/local-db/seed";
import { readSnapshot, selectShoppingList } from "@/lib/local-db/queries";
import { createLocalStore } from "@/lib/local-db/store";
import { createTestDb } from "@/lib/local-db/testing";
import { buildDemoData } from "@/lib/model/demo-data";

import { ShoppingScreen } from "./shopping-screen";

// Saturday 19 December 2026, in the morning. The demo data is fictitious.
const TODAY = "2026-12-19";

let db: LocalDb;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 11, 19, 10));
  db = createTestDb();
});

afterEach(async () => {
  vi.useRealTimers();
  await db.delete();
});

function show() {
  return render(
    <LocalDbProvider db={db}>
      <ShoppingScreen />
    </LocalDbProvider>,
  );
}

async function renderScreen() {
  await seedLocalDb(db, buildDemoData(TODAY));
  const user = userEvent.setup();
  const view = show();
  await screen.findByRole("form", { name: "Ajouter un article" });
  return { user, view };
}

const section = (name: string) =>
  screen.getByRole("region", { name: new RegExp(`^(Ordre · )?${name}`) });
const toBuy = (store: string) =>
  screen.getByRole("list", { name: `À acheter · ${store}` });
/** The labels of a list, in their order, as their lines key them. */
const labels = (list: HTMLElement) =>
  [...list.querySelectorAll<HTMLElement>(":scope > li[data-line]")].map(
    (row) => row.dataset.line!.split("|")[1],
  );
const later = (store: string) =>
  within(section(store)).queryByRole("button", { name: /^Pas urgent · / });

/** Waits for the heading of « Pas urgent » of a store. */
const findLater = (store: string) =>
  waitFor(() => {
    const button = later(store);
    if (button === null) throw new Error(`No « Pas urgent » in ${store}`);
    return button;
  });

async function markNotUrgent(
  user: ReturnType<typeof userEvent.setup>,
  label: string,
) {
  await user.click(
    screen.getByRole("button", { name: `Options pour ${label}` }),
  );
  const sheet = await screen.findByRole("dialog", { name: label });
  // The action comes first in the sheet.
  expect(within(sheet).getAllByRole("button")[1]).toHaveTextContent(
    "Passer en pas urgent",
  );
  await user.click(
    within(sheet).getByRole("button", { name: "Passer en pas urgent" }),
  );
}

describe("« Pas urgent » (ticket #138)", () => {
  it("sends an article down from its sheet, folded with its name, with « Annuler »", async () => {
    const { user } = await renderScreen();

    await markNotUrgent(user, "Papier toilette");

    expect(
      await screen.findByText(
        "Papier toilette passe en pas urgent, pour cette liste.",
      ),
    ).toBeVisible();
    const toggle = await waitFor(() => {
      const button = later("Supermarché");
      expect(button).not.toBeNull();
      return button!;
    });
    expect(toggle).toHaveTextContent("Pas urgent · 1");
    expect(toggle).toHaveTextContent("Papier toilette");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(labels(toBuy("Supermarché"))).not.toContain("papier toilette");
    expect(
      within(section("Supermarché")).getByRole("heading", { level: 2 }),
    ).toHaveTextContent("12 à acheter");

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(later("Supermarché")).toBeNull());
    expect(labels(toBuy("Supermarché"))).toContain("papier toilette");
  });

  it("counts it apart, under the title", async () => {
    const { user } = await renderScreen();
    expect(screen.getByText("32 à acheter · 1 pris")).toBeVisible();

    await markNotUrgent(user, "Papier toilette");

    // Each count in a piece of its own.
    const counts = await screen.findByText(
      (_, element) =>
        element?.tagName === "SPAN" &&
        element.textContent === "31 à acheter · 1 pas urgent · 1 pris",
    );
    expect(
      [...counts.querySelectorAll(".whitespace-nowrap")].map(
        (count) => count.textContent,
      ),
    ).toEqual(["31 à acheter", "1 pas urgent", "1 pris"]);
  });

  it("says « Rien d’urgent » when only articles « pas urgent » are left, and shows them", async () => {
    await seedLocalDb(db, buildDemoData(TODAY));
    const store = createLocalStore(db);
    for (const item of selectShoppingList(await readSnapshot(db), TODAY)
      .lines) {
      if (!item.checked) await store.shopping.setNotUrgent(item, true);
    }
    const user = userEvent.setup();
    show();

    expect(
      await screen.findByRole("heading", { name: "Rien d’urgent" }),
    ).toBeVisible();
    expect(screen.getByText("Il reste 32 articles pas urgents.")).toBeVisible();

    await user.click(
      screen.getByRole("button", { name: "Voir les articles pas urgents" }),
    );
    await waitFor(() =>
      expect(later("Supermarché")).toHaveAttribute("aria-expanded", "true"),
    );
    expect(
      screen.getByRole("list", { name: "Pas urgent · Supermarché" }),
    ).toBeVisible();
  });

  it("stays unfolded on this device, store by store", async () => {
    const { user, view } = await renderScreen();
    await markNotUrgent(user, "Papier toilette");
    const toggle = await findLater("Supermarché");

    await user.click(toggle);
    await waitFor(() =>
      expect(toggle).toHaveAttribute("aria-expanded", "true"),
    );
    const list = await screen.findByRole("list", {
      name: "Pas urgent · Supermarché",
    });
    // Still to buy: not struck through, checkable.
    expect(
      within(list).getByRole("checkbox", { name: /^Papier toilette/ }),
    ).not.toBeChecked();

    view.unmount();
    show();
    await waitFor(() =>
      expect(later("Supermarché")).toHaveAttribute("aria-expanded", "true"),
    );
  });

  it("puts an article back to buy from its line", async () => {
    const { user } = await renderScreen();
    await markNotUrgent(user, "Papier toilette");
    await user.click(await findLater("Supermarché"));
    await waitFor(() =>
      expect(later("Supermarché")).toHaveAttribute("aria-expanded", "true"),
    );

    await user.click(
      await screen.findByRole("button", {
        name: "Remettre à acheter : Papier toilette",
      }),
    );

    await waitFor(() => expect(later("Supermarché")).toBeNull());
    expect(labels(toBuy("Supermarché"))).toContain("papier toilette");
  });

  it("goes to « Pris » when it is checked", async () => {
    const { user } = await renderScreen();
    await markNotUrgent(user, "Papier toilette");
    await user.click(await findLater("Supermarché"));
    await waitFor(() =>
      expect(later("Supermarché")).toHaveAttribute("aria-expanded", "true"),
    );

    await user.click(
      within(
        await screen.findByRole("list", { name: "Pas urgent · Supermarché" }),
      ).getByRole("checkbox", { name: /^Papier toilette/ }),
    );

    const taken = await screen.findByRole("list", {
      name: "Pris · Supermarché",
    });
    await waitFor(() =>
      expect(
        within(taken).getByRole("checkbox", { name: /^Papier toilette/ }),
      ).toBeChecked(),
    );
    expect(later("Supermarché")).toBeNull();
  });
});

describe("the mode « Ordonner » (ticket #138)", () => {
  const ordering = (store: string) =>
    screen.getByRole("list", { name: `Ordre · ${store}` });
  const order = (store: string) => labels(ordering(store));
  /** The grip of a line of the mode, by its label key. */
  const grip = (store: string, key: string) =>
    [...ordering(store).querySelectorAll<HTMLElement>("li[data-line]")]
      .find((row) => row.dataset.line!.endsWith(`|${key}`))!
      .querySelector<HTMLButtonElement>("button")!;
  const nameOf = (store: string, key: string) =>
    grip(store, key).getAttribute("aria-label")!.slice("Déplacer ".length);
  const enter = async (
    user: ReturnType<typeof userEvent.setup>,
    store: string,
  ) => {
    await user.click(
      screen.getByRole("button", { name: `Ordonner les articles, ${store}` }),
    );
    return screen.findByRole("list", { name: `Ordre · ${store}` });
  };

  it("opens one store at a time, whose lines no longer check", async () => {
    const { user } = await renderScreen();

    const list = await enter(user, "Supermarché");

    expect(
      within(section("Supermarché")).getByRole("heading", { level: 2 }),
    ).toHaveTextContent("Ordre · Supermarché");
    expect(within(list).queryByRole("checkbox")).toBeNull();
    expect(
      within(section("Supermarché")).getByText(
        /Glissez un article par sa poignée/,
      ),
    ).toBeVisible();
    // The other stores stay checkable.
    expect(within(toBuy("Marché")).getAllByRole("checkbox").length).toBe(16);

    await enter(user, "Marché");
    expect(
      screen.queryByRole("list", { name: "Ordre · Supermarché" }),
    ).toBeNull();
  });

  it("moves a line with the menu of its grip, written at once", async () => {
    const { user } = await renderScreen();
    await enter(user, "Supermarché");
    const [first, second] = order("Supermarché");

    await user.click(grip("Supermarché", second));
    await user.click(await screen.findByRole("menuitem", { name: "Monter" }));

    await waitFor(() =>
      expect(order("Supermarché").slice(0, 2)).toEqual([second, first]),
    );
    await waitFor(async () =>
      expect(await db.shoppingPlaces.count()).toBeGreaterThan(0),
    );
  });

  it("moves a line with the keyboard: Space, the arrows, Space; Escape cancels", async () => {
    const { user } = await renderScreen();
    await enter(user, "Supermarché");
    const before = order("Supermarché");
    const handle = grip("Supermarché", before[2]);

    handle.focus();
    await user.keyboard(" ");
    expect(
      within(section("Supermarché")).getByText(
        `« ${nameOf("Supermarché", before[2])} » saisi, 3e place sur 13. Flèches pour déplacer, Espace pour poser, Échap pour annuler.`,
      ),
    ).toBeInTheDocument();
    await user.keyboard("{ArrowUp}");
    expect(order("Supermarché")[1]).toBe(before[2]);
    await user.keyboard("{Escape}");
    expect(order("Supermarché")).toEqual(before);
    expect(await db.shoppingPlaces.count()).toBe(0);

    handle.focus();
    await user.keyboard(" ");
    await user.keyboard("{Home}");
    await user.keyboard(" ");
    expect(
      within(section("Supermarché")).getByText(
        `${nameOf("Supermarché", before[2])} posé, première place sur 13.`,
      ),
    ).toBeInTheDocument();
    await waitFor(() => expect(order("Supermarché")[0]).toBe(before[2]));
  });

  it("sends a line « Pas urgent » under the last article to buy", async () => {
    const { user } = await renderScreen();
    await enter(user, "Sans magasin");
    const [first, last] = order("Sans magasin");
    expect(
      within(section("Sans magasin")).getByText(
        "Glissez ici ce qui peut attendre",
      ),
    ).toBeVisible();

    const handle = grip("Sans magasin", last);
    const name = nameOf("Sans magasin", last);
    handle.focus();
    await user.keyboard(" ");
    await user.keyboard("{ArrowDown}");
    expect(
      within(section("Sans magasin")).getByText(`${name} passe en pas urgent.`),
    ).toBeInTheDocument();
    await user.keyboard(" ");

    await user.click(screen.getByRole("button", { name: "Terminé" }));
    await waitFor(() =>
      expect(later("Sans magasin")).toHaveTextContent("Pas urgent · 1"),
    );
    expect(labels(toBuy("Sans magasin"))).toEqual([first]);
  });

  it("« Terminé » keeps the order, with an « Annuler » that takes it all back", async () => {
    const { user } = await renderScreen();
    await enter(user, "Supermarché");
    const before = order("Supermarché");
    const handle = grip("Supermarché", before[0]);
    handle.focus();
    await user.keyboard(" ");
    await user.keyboard("{End}");
    await user.keyboard(" ");
    await waitFor(() => expect(order("Supermarché").at(-1)).toBe(before[0]));

    await user.click(screen.getByRole("button", { name: "Terminé" }));
    expect(
      await screen.findByText("Ordre retenu pour Supermarché."),
    ).toBeVisible();
    await waitFor(() =>
      expect(labels(toBuy("Supermarché"))[0]).toBe(before[1]),
    );

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(labels(toBuy("Supermarché"))).toEqual(before));
  });

  it("goes back to the order of addition, with « Annuler »", async () => {
    const { user } = await renderScreen();
    await enter(user, "Supermarché");
    const before = order("Supermarché");
    const handle = grip("Supermarché", before[0]);
    handle.focus();
    await user.keyboard(" ");
    await user.keyboard("{End}");
    await user.keyboard(" ");
    await waitFor(() => expect(order("Supermarché").at(-1)).toBe(before[0]));

    // A moment later: a place chosen at the very time of the return to the
    // order of addition still counts.
    vi.setSystemTime(new Date(2026, 11, 19, 10, 5));
    await user.click(
      screen.getByRole("button", { name: "Revenir à l’ordre d’ajout" }),
    );
    expect(
      await screen.findByText("Ordre d’ajout pour Supermarché."),
    ).toBeVisible();
    await waitFor(() => expect(order("Supermarché")).toEqual(before));

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(order("Supermarché").at(-1)).toBe(before[0]));
  });
});
