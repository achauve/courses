import type { Locator, Page } from "@playwright/test";

/**
 * A dish of the dishes screen, by a part of its name: its line of the list on
 * a phone, its row of the table from 1024 px.
 */
export function dishLine(page: Page, name: string | RegExp): Locator {
  const pattern = typeof name === "string" ? new RegExp(name) : name;
  return page
    .getByRole("list", { name: "Plats" })
    .getByRole("button", { name: pattern })
    .or(
      page
        .getByRole("grid", { name: "Plats" })
        .getByRole("rowheader", { name: pattern }),
    );
}
