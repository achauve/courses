import { expect, test, type Page } from "./fixtures";
import { press } from "./press";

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

test("home page is the week screen, in French", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Menus · Menus & courses");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(
    page.getByRole("heading", { level: 1, name: "Menus" }),
  ).toBeVisible();
});

test("navigates between the four screens", async ({ page }) => {
  await page.goto("/");
  const navigation = mainNavigation(page);

  // Visit every screen, then come back to the first one.
  for (const screen of [...screens.slice(1), screens[0]]) {
    const link = navigation.getByRole("link", {
      name: screen.link,
      exact: true,
    });

    await press(link);

    await expect(page).toHaveURL(screen.path);
    await expect(
      page.getByRole("heading", { level: 1, name: screen.heading }),
    ).toBeVisible();
    await expect(link).toHaveAttribute("aria-current", "page");
    await expect(navigation.locator('[aria-current="page"]')).toHaveCount(1);
  }
});

test("every screen can be opened directly", async ({ page }) => {
  for (const screen of screens) {
    await page.goto(screen.path);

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

for (const { colorScheme, background } of [
  { colorScheme: "light", background: "rgb(248, 243, 234)" },
  { colorScheme: "dark", background: "rgb(26, 22, 18)" },
] as const) {
  test(`follows the system ${colorScheme} theme`, async ({ page }) => {
    await page.emulateMedia({ colorScheme });
    await page.goto("/");

    await expect(page.locator("body")).toHaveCSS(
      "background-color",
      background,
    );
  });
}

test("switches theme when the system preference changes", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/\bdark\b/);

  await page.emulateMedia({ colorScheme: "dark" });
  await expect(page.locator("html")).toHaveClass(/\bdark\b/);
});
