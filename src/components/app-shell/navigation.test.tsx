import { render, screen, within } from "@testing-library/react";
import { usePathname } from "next/navigation";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { LocalDbProvider } from "@/lib/local-db/hooks";
import { createTestDb } from "@/lib/local-db/testing";
import { newId } from "@/lib/model/ids";
import { newRowDefaults } from "@/lib/model/schema";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";

import { isActivePath, navigationItems } from "./navigation";
import { Sidebar } from "./sidebar";
import { TabBar } from "./tab-bar";

vi.mock("next/navigation", () => ({ usePathname: vi.fn() }));

function getNavigation() {
  return screen.getByRole("navigation", { name: "Navigation principale" });
}

describe("isActivePath", () => {
  test("matches the home screen only on the exact path", () => {
    expect(isActivePath("/", "/")).toBe(true);
    expect(isActivePath("/plats", "/")).toBe(false);
  });

  test("matches a screen and its sub-pages", () => {
    expect(isActivePath("/plats", "/plats")).toBe(true);
    expect(isActivePath("/plats/42", "/plats")).toBe(true);
  });

  test("does not match a path that only shares a prefix", () => {
    expect(isActivePath("/plats-du-jour", "/plats")).toBe(false);
    expect(isActivePath("/courses", "/plats")).toBe(false);
  });
});

describe.each([
  { name: "TabBar", Navigation: TabBar },
  { name: "Sidebar", Navigation: Sidebar },
])("$name", ({ Navigation }) => {
  beforeEach(() => {
    vi.mocked(usePathname).mockReturnValue("/");
  });

  test("renders the four entries in order, each linking to its screen", () => {
    render(<Navigation />);

    const links = within(getNavigation()).getAllByRole("link");

    expect(links.map((link) => link.textContent)).toEqual([
      "Semaine",
      "Plats",
      "Courses",
      "Historique",
    ]);
    expect(links.map((link) => link.getAttribute("href"))).toEqual([
      "/",
      "/plats",
      "/courses",
      "/historique",
    ]);
  });

  test.each(navigationItems)(
    "marks $label as the current page on $href",
    ({ href, label }) => {
      vi.mocked(usePathname).mockReturnValue(href);
      render(<Navigation />);

      const links = within(getNavigation()).getAllByRole("link");
      const currentLinks = links.filter((link) =>
        link.hasAttribute("aria-current"),
      );

      expect(currentLinks).toHaveLength(1);
      expect(currentLinks[0]).toHaveAccessibleName(label);
      expect(currentLinks[0]).toHaveAttribute("aria-current", "page");
    },
  );

  test("keeps an entry current on its sub-pages", () => {
    vi.mocked(usePathname).mockReturnValue("/plats/42");
    render(<Navigation />);

    expect(
      within(getNavigation()).getByRole("link", { name: "Plats" }),
    ).toHaveAttribute("aria-current", "page");
  });

  test("marks no entry as current outside the four screens", () => {
    vi.mocked(usePathname).mockReturnValue("/ailleurs");
    render(<Navigation />);

    for (const link of within(getNavigation()).getAllByRole("link")) {
      expect(link).not.toHaveAttribute("aria-current");
    }
  });
});

describe("Sidebar", () => {
  beforeEach(() => {
    vi.mocked(usePathname).mockReturnValue("/");
  });

  test("shows the app name as a link to the home screen", () => {
    render(<Sidebar />);

    expect(
      screen.getByRole("link", { name: "Menus & courses" }),
    ).toHaveAttribute("href", "/");
  });

  test("shows the state of the sync engine at its foot", () => {
    render(
      <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
        <Sidebar />
      </SyncEngineProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Synchronisation : à jour",
    );
  });

  test("does not claim to be up to date before the first sync ends", () => {
    render(
      <SyncEngineProvider engine={idleSyncEngine()}>
        <Sidebar />
      </SyncEngineProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Synchronisation en cours",
    );
  });

  test("says when signing in again is required", () => {
    render(
      <SyncEngineProvider engine={idleSyncEngine({ status: "signedOut" })}>
        <Sidebar />
      </SyncEngineProvider>,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Reconnexion requise pour synchroniser",
    );
  });

  test("shows the number of conflicts to sort, and nothing without one", async () => {
    const db = createTestDb();
    render(
      <LocalDbProvider db={db}>
        <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
          <Sidebar />
        </SyncEngineProvider>
      </LocalDbProvider>,
    );
    expect(screen.queryByText(/à trier/)).not.toBeInTheDocument();

    const flagged = {
      ...newRowDefaults(),
      conflictKind: "delete" as const,
      conflictBy: newId(),
      conflictAt: "2026-12-20T10:00:00.000Z",
    };
    await db.dishes.add({
      ...flagged,
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main",
    });
    expect(await screen.findByText("1 conflit à trier")).toBeInTheDocument();

    await db.stores.add({
      ...flagged,
      id: newId(),
      label: "Marché",
      position: 1,
    });
    expect(await screen.findByText("2 conflits à trier")).toBeInTheDocument();
  });
});
