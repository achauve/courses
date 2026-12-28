import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";
import { newId } from "../src/lib/model/ids";

import { expect, type Page } from "./fixtures";
import { fillLocalDb } from "./local-db";
import { readRows } from "./local-rows";
import { secondVersion, test } from "./next-version";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/**
 * A network that the phone shows, but where nothing gets through (ticket
 * #318): the requests are neither refused nor answered. Without network, they
 * fail at once, which is another case (e2e/pwa.spec.ts).
 *
 * No browser here can end its network process as iOS does in the background.
 * The last journey plays what the page is left with then: message channels that
 * deliver nothing any more. Its requests also stop reaching the service worker,
 * until a document is loaded; that part is not played.
 */
const tabs = [
  { path: "/plats", heading: "Plats" },
  { path: "/courses", heading: "Liste de courses" },
  { path: "/historique", heading: "Historique" },
  { path: "/", heading: "Menus" },
];

/** Each one from the screen before it, by a link of that screen. */
const otherScreens = [
  { path: "/conflits", heading: "Conflits à trier" },
  { path: "/plats", heading: "Plats" },
  { path: "/plats/categories", heading: "Catégories" },
  { path: "/courses", heading: "Liste de courses" },
  { path: "/courses/magasins", heading: "Magasins" },
  { path: "/courses", heading: "Liste de courses" },
  { path: "/courses/reguliers", heading: "Articles réguliers" },
  { path: "/", heading: "Menus" },
  { path: "/connexion", heading: /^Bonjour / },
  { path: "/appareils", heading: "Appareils connectés" },
];

/** The demo data, with a conflict: the link to its screen shows with one. */
function withConflict() {
  const data = buildDemoData(toCivilDate(new Date()));
  const dish = data.dishes[0];
  data.dishes.push({
    ...dish,
    id: newId(),
    name: "Un autre nom",
    conflictOf: dish.id,
    conflictKind: "edit",
    conflictBy: newId(),
    conflictAt: "2026-12-18T18:42:00.000Z",
  });
  return data;
}

/**
 * Opens a screen by a link of the page. Well before a request would be given
 * up, and in the same page: loading its document is what the application falls
 * back on, not how it changes screens.
 */
async function openByLink(
  page: Page,
  { path, heading }: { path: string; heading: string | RegExp },
) {
  if (path === "/courses/reguliers") {
    await press(page.getByRole("button", { name: "Articles réguliers" }));
  }
  await page.evaluate(() => Object.assign(window, { samePage: true }));
  await press(
    page
      .getByRole("link")
      .and(page.locator(`[href="${path}"]`))
      .filter({ visible: true })
      .first(),
  );
  await expect(
    page.getByRole("heading", { level: 1, name: heading }),
  ).toBeVisible({ timeout: 2_000 });
  await expect(page).toHaveURL(path);
  expect(await page.evaluate(() => "samePage" in window), path).toBe(true);
}

test.beforeEach(async ({ page }) => {
  // The sync waits too, in the page as in the fixtures: the server of the
  // tests would refuse this device before it falls silent.
  await page.addInitScript(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      return new URL(url, location.href).pathname.startsWith("/api/sync/")
        ? new Promise(() => {})
        : send(input, init);
    };
  });
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, withConflict());
});

test("just after an update, every screen opens on a network that never answers", async ({
  page,
  deployment,
}) => {
  deployment.release();
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    await registration!.update();
  });
  const update = page.getByRole("button", { name: "Mettre à jour" });
  await expect(update).toBeVisible();

  deployment.fallSilent();
  await press(update);
  await expect(secondVersion(page)).toHaveCount(1);

  for (const screen of [...tabs, ...otherScreens]) {
    await openByLink(page, screen);
  }
  expect(deployment.routerRequests).toEqual([]);
});

test("in a shop, ticking and changing screens wait for nothing, from any screen and after minutes", async ({
  page,
  deployment,
}) => {
  for (const screen of tabs) await openByLink(page, screen);
  deployment.fallSilent();

  // Opened again on another screen than the one the visit began with.
  // WebKit ends the load of a page with its manifest, asked of the server: the
  // screen does not wait for it, nor does this test.
  await page.goto("/courses", { waitUntil: "commit" });
  const taken = page.getByRole("list", { name: "Pris · Marché" });
  for (const name of [/^Citron/, /^Carottes/]) {
    await press(
      page
        .getByRole("list", { name: "À acheter · Marché" })
        .getByRole("checkbox", { name }),
    );
    await expect(taken.getByRole("checkbox", { name })).toBeChecked();
    for (const screen of [tabs[0], tabs[2], tabs[3], tabs[1]]) {
      await openByLink(page, screen);
    }
    await expect(taken.getByRole("checkbox", { name })).toBeChecked();
    // What the router keeps in memory is good for five minutes.
    await page.clock.setSystemTime(Date.now() + 6 * 60_000);
  }
  expect(await readRows(page, "mutations")).toHaveLength(2);
  expect(deployment.routerRequests).toEqual([]);
});

test("a page whose message channels are dead still opens the next screen", async ({
  page,
  deployment,
}) => {
  await page.addInitScript(() => {
    const ports: MessagePort[] = [];
    window.MessageChannel = class extends MessageChannel {
      constructor() {
        super();
        ports.push(this.port1);
      }
    };
    Object.assign(window, { cut: () => ports.forEach((port) => port.close()) });
  });
  await page.goto("/historique");
  await expect(
    page.getByRole("heading", { level: 1, name: "Historique" }),
  ).toBeVisible();
  deployment.fallSilent();
  await page.evaluate(() => (window as unknown as { cut(): void }).cut());

  await press(
    page
      .getByRole("navigation", { name: "Navigation principale" })
      .getByRole("link", { name: "Courses" }),
  );
  await expect(
    page.getByRole("heading", { level: 1, name: "Liste de courses" }),
  ).toBeVisible({ timeout: 2_000 });

  // The document put the page in order: the next screens open as usual.
  await openByLink(page, tabs[0]);
  expect(deployment.routerRequests).toEqual([]);
});
