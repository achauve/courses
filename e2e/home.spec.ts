import { expect, test } from "@playwright/test";

test("home page shows the app title in French", async ({ page }) => {
  await page.goto("/");

  await expect(page).toHaveTitle("Courses");
  await expect(page.locator("html")).toHaveAttribute("lang", "fr");
  await expect(
    page.getByRole("heading", { level: 1, name: "Courses" }),
  ).toBeVisible();
});
