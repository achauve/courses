import { expect, test, type Page } from "./fixtures";

import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

const screens = [
  { link: "Menus", path: "/", heading: "Menus" },
  { link: "Plats", path: "/plats", heading: "Plats" },
  { link: "Courses", path: "/courses", heading: "Liste de courses" },
  { link: "Historique", path: "/historique", heading: "Historique" },
];
// Reached from a screen, not from the navigation.
const subScreens = [
  { path: "/plats/categories", heading: "Catégories" },
  { path: "/courses/magasins", heading: "Magasins" },
  { path: "/courses/reguliers", heading: "Articles réguliers" },
  // Reached from the counter of conflicts, shown only when there are some.
  { path: "/conflits", heading: "Conflits à trier" },
  // Reached from the account.
  { path: "/appareils", heading: "Appareils connectés" },
];

async function expectScreen(
  page: Page,
  screen: { path: string; heading: string },
) {
  await expect(page).toHaveURL(screen.path);
  await expect(
    page.getByRole("heading", { level: 1, name: screen.heading }),
  ).toBeVisible();
}

test.describe("offline", () => {
  test("after a first visit, every screen opens without network", async ({
    page,
    context,
  }) => {
    const pageErrors: Error[] = [];
    page.on("pageerror", (error) => pageErrors.push(error));
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);

    for (const screen of [...screens, ...subScreens]) {
      // A full document load, as when the app is started from the home screen.
      await page.goto(screen.path);
      await expectScreen(page, screen);

      // The shell reads the local database while loading: it opens offline.
      await expect
        .poll(() =>
          page.evaluate(async () =>
            (await indexedDB.databases()).map((database) => database.name),
          ),
        )
        .toContain("courses");

      // The styles and the fonts come from the cache too.
      const heading = page.getByRole("heading", { level: 1 });
      await expect(heading).toHaveCSS("font-family", /Fraunces/);
      expect(
        await page.evaluate(async () => {
          await document.fonts.ready;
          return document.fonts.check("600 26px Fraunces");
        }),
      ).toBe(true);
    }

    expect(pageErrors).toEqual([]);
  });

  test("the sign-in page opens without network too", async ({
    page,
    context,
  }) => {
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);

    await page.goto("/connexion");

    // Signed in: the page shows the account.
    await expect(
      page.getByRole("heading", { level: 1, name: /^Bonjour / }),
    ).toBeVisible();
  });

  test("navigation between the screens works without network", async ({
    page,
    context,
  }) => {
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);
    const navigation = page.getByRole("navigation", {
      name: "Navigation principale",
    });

    for (const screen of [...screens.slice(1), screens[0]]) {
      await press(
        navigation.getByRole("link", { name: screen.link, exact: true }),
      );
      await expectScreen(page, screen);
    }
  });

  test("an asset asked with a deployment identifier comes from the precache", async ({
    page,
    context,
  }) => {
    // Hosts such as Vercel give the build an identifier, and Next.js then asks
    // for every asset as `...?dpl=<id>`. This build has none: ask for one that
    // the page never requested, so that only the precache can answer.
    await visitAndWaitForServiceWorker(page);
    const chunk = await page.evaluate(
      () =>
        Array.from(document.scripts)
          .map((script) => new URL(script.src, location.href).pathname)
          .find((path) => path.startsWith("/_next/static/chunks/")) ?? null,
    );
    expect(chunk).not.toBeNull();
    await context.setOffline(true);

    const status = await page.evaluate(async (path) => {
      const response = await fetch(`${path}?dpl=dpl_never_requested`);
      return response.status;
    }, chunk);

    expect(status).toBe(200);
  });

  test("a screen opened for the first time offline still loads", async ({
    page,
    context,
  }) => {
    // Only the home page is ever visited online.
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);

    await page.goto("/historique");
    await expectScreen(page, screens[3]);
  });
});

test.describe("installation", () => {
  test("exposes a web app manifest with icons", async ({ page, request }) => {
    await page.goto("/");
    const href = await page
      .locator('link[rel="manifest"]')
      .getAttribute("href");
    expect(href).toBeTruthy();

    const response = await request.get(href!);
    expect(response.ok()).toBe(true);
    const manifest = await response.json();

    expect(manifest).toMatchObject({
      name: "Menus & courses",
      start_url: "/",
      display: "standalone",
      lang: "fr",
    });
    const sizes = manifest.icons.map((icon: { sizes: string }) => icon.sizes);
    expect(sizes).toEqual(expect.arrayContaining(["192x192", "512x512"]));
    for (const icon of manifest.icons) {
      const iconResponse = await request.get(icon.src);
      expect(iconResponse.ok(), icon.src).toBe(true);
      expect(iconResponse.headers()["content-type"]).toBe(icon.type);
    }
  });

  test("declares the iOS home screen tags", async ({ page }) => {
    await page.goto("/");

    await expect(page.locator('link[rel="apple-touch-icon"]')).toHaveAttribute(
      "sizes",
      "180x180",
    );
    await expect(
      page.locator('meta[name="apple-mobile-web-app-title"]'),
    ).toHaveAttribute("content", "Menus");
    await expect(
      page.locator('meta[name="mobile-web-app-capable"]'),
    ).toHaveAttribute("content", "yes");
  });

  test("explains how to install the app, on iPhone only", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/");
    const panel = page.getByRole("region", { name: "Installer l’application" });

    if (isMobile) {
      // iPhone: no install dialog exists, the steps are spelled out.
      await expect(panel).toBeVisible();
      await expect(panel.getByRole("listitem")).toHaveCount(3);
      await expect(panel).toContainText("Partager");
      await expect(panel).toContainText("Sur l’écran d’accueil");
    } else {
      // Desktop Chromium under automation does not offer installation.
      await expect(panel).toBeHidden();
    }
  });

  test("the service worker script is never cached by the browser", async ({
    request,
  }) => {
    const response = await request.get("/sw.js");

    expect(response.ok()).toBe(true);
    expect(response.headers()["content-type"]).toContain("javascript");
    expect(response.headers()["cache-control"]).toContain("no-cache");
  });
});

test.describe("a version the server refuses", () => {
  test.use({ cutSync: false });

  test("says so in full and offers the update, on every screen", async ({
    page,
  }) => {
    // In the page, like the sync cut off by the fixtures.
    await page.addInitScript(() => {
      const send = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        return new URL(url, location.href).pathname.startsWith("/api/sync/")
          ? Promise.resolve(
              Response.json({ error: "client_too_old" }, { status: 426 }),
            )
          : send(input, init);
      };
    });

    for (const path of ["/", "/courses"]) {
      await page.goto(path);
      const notice = page
        .getByRole("status")
        .filter({ hasText: "Mise à jour requise. La synchronisation" });
      await expect(notice).toBeVisible();
      await expect(
        notice.getByRole("button", { name: "Mettre à jour" }),
      ).toBeVisible();
    }
  });
});
