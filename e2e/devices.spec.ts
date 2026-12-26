import { expect, test } from "./fixtures";

import { press } from "./press";

/**
 * The screen « Appareils connectés » with a list long enough to scroll on a
 * phone. The routes answer in the page, not with `context.route`, for the
 * reason given in fixtures.ts; e2e/lock.spec.ts goes through the real ones.
 */
const devices = Array.from({ length: 9 }, (_, index) => ({
  id: `0b0f3f5e-8a51-4c8e-9a53-3a4f0a8f1c0${index}`,
  isCurrent: index === 0,
  browser: "chrome",
  system: index === 8 ? "windows" : "mac",
  isInstalled: false,
  connectedAt: "2026-08-03T09:00:00.000Z",
  lastSeenAt: "2026-10-12T09:00:00.000Z",
}));

test("shows the outcome of a gesture made at the bottom of the list", async ({
  page,
}) => {
  await page.addInitScript((list) => {
    const send = window.fetch.bind(window);
    let failing = true;
    window.fetch = async (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      const { pathname } = new URL(url, location.href);
      if (pathname === "/api/auth/devices") {
        return Response.json({ devices: list });
      }
      if (pathname === "/api/auth/devices/disconnect") {
        if (failing) {
          failing = false;
          return Response.json({ error: "unavailable" }, { status: 503 });
        }
        const { id } = JSON.parse(String(init?.body)) as { id: string };
        return Response.json({ disconnected: [id] });
      }
      return send(input, init);
    };
  }, devices);
  await page.goto("/appareils");
  const button = page.getByRole("button", {
    name: "Déconnecter Chrome sur Windows, connecté le 3 août",
  });
  const confirm = page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Déconnecter" });

  await press(button);
  await press(confirm);
  await expect(
    page.getByRole("alert").filter({ hasText: "Déconnexion impossible" }),
  ).toBeInViewport({ ratio: 1 });
  await expect(button).toBeAttached();

  await press(button);
  await press(confirm);
  const note = page
    .getByRole("status")
    .filter({ hasText: "Chrome sur Windows est déconnecté." });
  await expect(note).toBeInViewport({ ratio: 1 });
  await expect(note).toBeFocused();
  await expect(button).toHaveCount(0);
});
