import { render, screen } from "@testing-library/react";
import { expect, test } from "vitest";

import { DishesScreen } from "./dishes/dishes-screen";
import { HistoryScreen } from "./history/history-screen";
import { ShoppingScreen } from "./shopping/shopping-screen";
import { WeekScreen } from "./week/week-screen";

test.each([
  { title: "Cette semaine", Screen: WeekScreen },
  { title: "Plats", Screen: DishesScreen },
  { title: "Liste de courses", Screen: ShoppingScreen },
  { title: "Historique", Screen: HistoryScreen },
])("$title screen shows its title and the sync status", ({ title, Screen }) => {
  render(<Screen />);

  expect(
    screen.getByRole("heading", { level: 1, name: title }),
  ).toBeInTheDocument();
  expect(screen.getByRole("status")).toHaveTextContent(
    "Synchronisation : à jour",
  );
});
