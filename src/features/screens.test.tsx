import { render, screen } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";

import { DishesScreen } from "./dishes/dishes-screen";
import { HistoryScreen } from "./history/history-screen";
import { ShoppingScreen } from "./shopping/shopping-screen";
import { WeekScreen } from "./week/week-screen";

// The history goes to the week view after taking a meal up again.
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/",
}));

test.each([
  { title: "Cette semaine", Screen: WeekScreen },
  { title: "Plats", Screen: DishesScreen },
  { title: "Liste de courses", Screen: ShoppingScreen },
  { title: "Historique", Screen: HistoryScreen },
])("$title screen shows its title and the sync status", ({ title, Screen }) => {
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status: "synced" })}>
      <Screen />
    </SyncEngineProvider>,
  );

  expect(
    screen.getByRole("heading", { level: 1, name: title }),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Synchronisation : à jour",
  );
});
