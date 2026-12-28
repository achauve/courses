import { toCivilDate } from "../src/lib/model/dates";
import { buildDemoData } from "../src/lib/model/demo-data";

import { expect, type Page } from "./fixtures";
import { fillLocalDb } from "./local-db";
import { readRows } from "./local-rows";
import { SECOND_VERSION, secondVersion, test } from "./next-version";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/**
 * Going to a new version of the application, really served by a server and
 * installed by the browser (ticket #301).
 *
 * Not played here, and only tested with a fake service worker
 * (src/lib/pwa/service-worker.test.ts): iOS ending the network process of the
 * application in the background, after which its registration is dead (#287).
 */
const notice = (page: Page, text: string) =>
  page.getByRole("status").filter({ hasText: text });
const updateButton = (page: Page) =>
  page.getByRole("button", { name: "Mettre à jour" });

/** The version set aside, if any, and whether the active one runs the page. */
const workers = (page: Page) =>
  page.evaluate(async () => {
    const registration = await navigator.serviceWorker.getRegistration();
    return {
      waiting: registration?.waiting?.state,
      activeRunsThePage:
        registration?.active === navigator.serviceWorker.controller,
    };
  });

/**
 * Opens a screen, and waits until the application follows its service worker:
 * before that, it would let the return of the network go by.
 */
async function openFollowingUpdates(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(
    () => (window as { registered?: boolean }).registered,
  );
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    const container = navigator.serviceWorker;
    const register = container.register.bind(container);
    container.register = async (...args) => {
      const registration = await register(...args);
      // In the turn after the one where the application receives it.
      setTimeout(() => Object.assign(window, { registered: true }), 0);
      return registration;
    };
  });
});

test("a new version waits for « Mettre à jour », then keeps the ticks not sent yet", async ({
  page,
  context,
  deployment,
}) => {
  const pageErrors: Error[] = [];
  page.on("pageerror", (error) => pageErrors.push(error));
  await visitAndWaitForServiceWorker(page);
  await fillLocalDb(page, buildDemoData(toCivilDate(new Date())));
  await openFollowingUpdates(page, "/courses");

  // In the shop, without network: two articles are taken.
  await context.setOffline(true);
  const toBuy = page.getByRole("list", { name: "À acheter · Marché" });
  const taken = page.getByRole("list", { name: "Pris · Marché" });
  const articles = [/^Citron/, /^Carottes/];
  for (const name of articles) {
    await press(toBuy.getByRole("checkbox", { name }));
    await expect(taken.getByRole("checkbox", { name })).toBeChecked();
  }
  const waitingTicks = await readRows(page, "mutations");
  expect(waitingTicks).toHaveLength(articles.length);

  // A version is put online, and the phone finds the network again.
  deployment.release();
  await expect(updateButton(page)).toHaveCount(0);
  await context.setOffline(false);
  await expect(notice(page, "Nouvelle version disponible.")).toBeVisible();

  // It is on the device, and stays aside: also when the page is opened again.
  const aside = { waiting: "installed", activeRunsThePage: true };
  expect(await workers(page)).toEqual(aside);
  await expect(secondVersion(page)).toHaveCount(0);
  await openFollowingUpdates(page, "/courses");
  await expect(notice(page, "Nouvelle version disponible.")).toBeVisible();
  expect(await workers(page)).toEqual(aside);
  await expect(secondVersion(page)).toHaveCount(0);

  // Without network again, so that the page can only come from the device.
  await context.setOffline(true);
  await press(updateButton(page));
  await expect(secondVersion(page)).toHaveCount(1);
  await expect(updateButton(page)).toHaveCount(0);
  expect(await workers(page)).toEqual({
    waiting: undefined,
    activeRunsThePage: true,
  });

  // The ticks are still there, and still to be sent.
  for (const name of articles) {
    await expect(taken.getByRole("checkbox", { name })).toBeChecked();
  }
  expect(await readRows(page, "mutations")).toEqual(waitingTicks);
  expect(pageErrors).toEqual([]);
});

test.describe("a version the server refuses", () => {
  test.use({ cutSync: false });

  test("says so in full on every screen, and offers the update, which leads to the new version", async ({
    page,
    deployment,
  }) => {
    // In the page, like the sync cut off by the fixtures. The second version
    // is not refused: for it, the server is out of reach.
    await page.addInitScript((secondVersionTag) => {
      const send = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!new URL(url, location.href).pathname.startsWith("/api/sync/")) {
          return send(input, init);
        }
        return document.querySelector(secondVersionTag)
          ? Promise.reject(new TypeError("Failed to fetch"))
          : Promise.resolve(
              Response.json({ error: "client_too_old" }, { status: 426 }),
            );
      };
    }, SECOND_VERSION);

    const refusal = notice(page, "Mise à jour requise. La synchronisation");
    await visitAndWaitForServiceWorker(page);
    for (const path of ["/", "/courses"]) {
      await openFollowingUpdates(page, path);
      await expect(refusal).toBeVisible();
      await expect(
        refusal.getByRole("button", { name: "Mettre à jour" }),
      ).toBeVisible();
    }

    // Nothing newer online yet: the button can be pressed again.
    await press(updateButton(page));
    await expect(updateButton(page)).toBeEnabled();
    await expect(refusal).toBeVisible();

    deployment.release();
    await press(updateButton(page));
    await expect(secondVersion(page)).toHaveCount(1);
    await expect(page).toHaveURL("/courses");
    await expect(
      page.getByRole("heading", { level: 1, name: "Liste de courses" }),
    ).toBeVisible();
    await expect(refusal).toHaveCount(0);
  });
});
