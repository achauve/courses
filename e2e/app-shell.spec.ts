import { expect, test, type Page } from "./fixtures";

const screens = [
  { link: "Menus", path: "/", heading: "Menus" },
  { link: "Plats", path: "/plats", heading: "Plats" },
  { link: "Courses", path: "/courses", heading: "Liste de courses" },
  { link: "Historique", path: "/historique", heading: "Historique" },
];

// Only the navigation that fits the viewport is displayed (tab bar or
// sidebar), so this resolves to a single element.
function mainNavigation(page: Page) {
  return page.getByRole("navigation", { name: "Navigation principale" });
}

test("every screen can be opened directly", async ({ page }) => {
  for (const screen of screens) {
    await page.goto(screen.path);

    await expect(page.locator("html")).toHaveAttribute("lang", "fr");
    if (screen.path === "/") {
      await expect(page).toHaveTitle("Menus · Menus & courses");
    }
    await expect(
      page.getByRole("heading", { level: 1, name: screen.heading }),
    ).toBeVisible();
    await expect(
      mainNavigation(page).getByRole("link", {
        name: screen.link,
        exact: true,
      }),
    ).toHaveAttribute("aria-current", "page");
  }
});

test("shows the tab bar below 1024 px and the sidebar from 1024 px", async ({
  page,
}) => {
  const brand = page.getByRole("link", { name: "Menus & courses" });

  await page.setViewportSize({ width: 1023, height: 800 });
  await page.goto("/");
  await expect(mainNavigation(page)).toHaveCSS("position", "fixed");
  await expect(brand).toBeHidden();

  await page.setViewportSize({ width: 1024, height: 800 });
  await expect(mainNavigation(page)).not.toHaveCSS("position", "fixed");
  await expect(brand).toBeVisible();
});

test("shows the sync status", async ({ page }) => {
  await page.goto("/");

  // The real state of the sync engine: the tests cut the sync off as if the
  // network were down (e2e/fixtures.ts).
  const indicator = page
    .getByRole("status")
    .and(page.locator("[data-sync-status]"));
  await expect(indicator).toHaveAttribute("data-sync-status", "offline");
});

test("follows the theme of the system, and its changes", async ({ page }) => {
  const root = page.locator("html");
  const expectBackground = (color: string) =>
    expect(page.locator("body")).toHaveCSS("background-color", color);

  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(root).not.toHaveClass(/\bdark\b/);
  await expectBackground("rgb(248, 243, 234)");

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(root).toHaveClass(/\bdark\b/);
  await expectBackground("rgb(26, 22, 18)");

  // Opened in the dark theme too, not only changed to it.
  await page.reload();
  await expect(root).toHaveClass(/\bdark\b/);
  await expectBackground("rgb(26, 22, 18)");
});
