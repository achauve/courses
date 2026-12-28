import { expect, test, type Page } from "@playwright/test";

import {
  askForCode,
  codeOf,
  memberOf,
  resetSignIn,
  typeCode,
  waitForEmail,
  withDatabase,
} from "./auth";
import { dishLine } from "./dish-line";
import { readLocalDb } from "./local-db";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/**
 * The application opens only on a device signed in (ticket #116), on the
 * production build and its real server. These tests sign in for real: they
 * run in the `-sign-in` projects, one at a time, and keep to the pace of
 * sign-in requests as e2e/auth.spec.ts says.
 */
test.describe.configure({ mode: "serial" });

const SCREENS = [
  "/",
  "/plats",
  "/plats/categories",
  "/courses",
  "/courses/magasins",
  "/courses/reguliers",
  "/historique",
  "/conflits",
  "/appareils",
];

const indicator = (page: Page) =>
  page.getByRole("status").and(page.locator("[data-sync-status]")).first();

test.beforeEach(async ({}, testInfo) => {
  await resetSignIn(memberOf(testInfo).id);
});

/** Opens a screen; the redirection may cut its load short. */
async function visit(page: Page, path: string) {
  try {
    await page.goto(path, { waitUntil: "commit" });
  } catch (error) {
    if (!/interrupted/i.test(String(error))) throw error;
  }
}

/** Signs in on the sign-in page, and waits for the application. */
async function signIn(page: Page, email: string) {
  await page.goto("/connexion");
  await typeCode(page, codeOf(await askForCode(page, email)));
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
}

/** The server no longer takes the sessions of this member. */
async function revokeSessions(memberId: string) {
  await withDatabase((client) =>
    client.query(
      "update auth_sessions set revoked_at = now() where member_id = $1",
      [memberId],
    ),
  );
}

async function addDish(page: Page, name: string) {
  await press(
    page
      .getByRole("button", { name: /^(Nouveau plat|Ajouter un premier plat)$/ })
      .filter({ visible: true })
      .first(),
  );
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("textbox", { name: "Nom" }).fill(name);
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

/** Signs in again from the page of a refused session: same address. */
async function signInAgain(page: Page, email: string) {
  const since = Date.now();
  await press(page.getByRole("button", { name: "Recevoir mon code" }));
  await typeCode(page, codeOf(await waitForEmail(email, since)));
}

test("a device that never signed in shows the sign-in page only, for every screen, offline too", async ({
  page,
  context,
}) => {
  // Every title the documents show, kept across the redirections: none of a
  // screen, not even for an instant before the sign-in page.
  await context.addInitScript(() => {
    const seen = () =>
      JSON.parse(sessionStorage.getItem("titles") ?? "[]") as string[];
    new MutationObserver(() => {
      const titles = [...document.querySelectorAll("h1")].map(
        (title) => title.textContent ?? "",
      );
      sessionStorage.setItem(
        "titles",
        JSON.stringify([...new Set([...seen(), ...titles])]),
      );
    }).observe(document, { childList: true, subtree: true });
  });

  for (const screen of SCREENS) {
    await visit(page, screen);
    await expect(page).toHaveURL("/connexion");
    await expect(
      page.getByRole("heading", { name: "Connexion" }),
    ).toBeVisible();
  }
  expect(await page.evaluate(() => sessionStorage.getItem("titles"))).toBe(
    JSON.stringify(["Connexion"]),
  );
  const { counts } = await readLocalDb(page);
  // Nothing made on the device but the starting categories.
  expect({ ...counts, categories: 0 }).toEqual(
    Object.fromEntries(Object.keys(counts).map((name) => [name, 0])),
  );

  // Offline, from the documents the service worker keeps: the same. The
  // installed application opens on `/`, which is one of them.
  await visitAndWaitForServiceWorker(page);
  await context.setOffline(true);
  for (const screen of ["/", "/courses"]) {
    await visit(page, screen);
    await expect(page).toHaveURL("/connexion");
    await expect(
      page.getByRole("heading", { name: "Connexion" }),
    ).toBeVisible();
  }
});

test("a session the server refuses locks the device, offline too, and signing in again brings everything back", async ({
  page,
  context,
}, testInfo) => {
  const member = memberOf(testInfo);
  const dishName = `Plat verrouillé ${testInfo.project.name} ${Date.now()}`;
  await signIn(page, member.email);
  await visitAndWaitForServiceWorker(page);

  // A change made offline waits on the device.
  await page.goto("/plats");
  await context.setOffline(true);
  await addDish(page, dishName);
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "1");

  // Meanwhile the session ended on the server: back online, the device
  // locks, and keeps everything.
  await revokeSessions(member.id);
  await context.setOffline(false);
  await expect(page).toHaveURL("/connexion");
  await expect(
    page.getByRole("heading", { name: "Reconnectez-vous" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    `Recevez un nouveau code à ${member.email}`,
  );
  await expect(page.getByRole("status")).toContainText(
    "Rien n'est perdu. Votre modification reste enregistrée sur cet appareil et partira dès votre reconnexion.",
  );
  // The address of the account only.
  await expect(page.getByLabel("Adresse e-mail")).toHaveCount(0);
  const locked = await readLocalDb(page);
  expect(locked.counts.mutations).toBe(1);
  expect(locked.meta.map((entry) => entry.key)).toContain("sessionRefused");

  // It stays locked: reloaded, then offline.
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Reconnectez-vous" }),
  ).toBeVisible();
  await context.setOffline(true);
  await page.goto("/plats");
  await expect(page).toHaveURL("/connexion");
  await expect(
    page.getByRole("heading", { name: "Reconnectez-vous" }),
  ).toBeVisible();
  await context.setOffline(false);

  // Signed in again: the change leaves, and everything is there.
  await resetSignIn(member.id);
  await signInAgain(page, member.email);
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "0");
  // The indicator may still show the cycle before the write: the server
  // decides.
  await expect
    .poll(() =>
      withDatabase(
        async (client) =>
          (
            await client.query("select 1 from dishes where name = $1", [
              dishName,
            ])
          ).rowCount,
      ),
    )
    .toBe(1);
  await page.goto("/plats");
  await expect(dishLine(page, dishName)).toBeVisible();
});

test("a device disconnected from another one is emptied when it comes back online, and says what is lost", async ({
  page,
  context,
  browser,
}, testInfo) => {
  const member = memberOf(testInfo);
  await signIn(page, member.email);
  await visitAndWaitForServiceWorker(page);
  // A change made offline waits on the device.
  await page.goto("/plats");
  await context.setOffline(true);
  await addDish(page, `Plat perdu ${testInfo.project.name} ${Date.now()}`);
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "1");

  // Meanwhile, another device of the same member disconnects it.
  await resetSignIn(member.id);
  const elsewhere = await browser.newContext();
  try {
    const other = await elsewhere.newPage();
    await signIn(other, member.email);
    await other.goto("/connexion");
    await press(other.getByRole("link", { name: "Appareils connectés" }));
    await expect(other).toHaveURL("/appareils");
    const others = other.getByRole("list", { name: "Autres appareils" });
    // The last used comes first: the one that just signed in.
    const button = others
      .getByRole("button", { name: /^Déconnecter .+, connecté le / })
      .first();
    const name = (await button.getAttribute("aria-label"))!
      .replace("Déconnecter ", "")
      .replace(/, connecté le .+$/, "");
    const before = await others.getByRole("listitem").count();

    // Cancelled, nothing is sent, and the focus comes back to the button.
    await button.focus();
    await other.keyboard.press("Enter");
    const dialog = other.getByRole("alertdialog", {
      name: `Déconnecter ${name} ?`,
    });
    await expect(dialog.getByRole("button", { name: "Annuler" })).toBeFocused();
    await other.keyboard.press("Enter");
    await expect(dialog).toBeHidden();
    await expect(button).toBeFocused();
    await expect(others.getByRole("listitem")).toHaveCount(before);

    await other.keyboard.press("Enter");
    await press(dialog.getByRole("button", { name: "Déconnecter" }));
    const note = other
      .getByRole("status")
      .filter({ hasText: `${name} est déconnecté.` });
    await expect(note).toBeFocused();
    await expect(others.getByRole("listitem")).toHaveCount(before - 1);

    await context.setOffline(false);
    await expect(page).toHaveURL("/connexion");
    await expect(page.getByRole("status")).toContainText(
      "Cet appareil a été déconnecté depuis un autre.",
    );
    await expect(page.getByRole("status")).toContainText(
      "Une modification qui n'avait pas pu être envoyée est perdue.",
    );
    await expect(page.getByLabel("Adresse e-mail")).toHaveValue("");
    const emptied = await readLocalDb(page);
    expect(emptied.counts.mutations).toBe(0);
    expect(emptied.counts.dishes).toBe(0);
    expect(emptied.meta.map((entry) => entry.key)).toEqual(["signedOut"]);
    // The cookie goes too.
    await expect
      .poll(async () => (await context.cookies()).map(({ name }) => name))
      .not.toContain("courses_session");

    // The device that asked goes on.
    await other.goto("/plats");
    await expect(indicator(other)).toHaveAttribute(
      "data-sync-status",
      "synced",
    );
  } finally {
    await elsewhere.close();
  }
});

test("a server that cannot answer never locks the device: no network, a 503, a 401 from something else", async ({
  page,
}, testInfo) => {
  const member = memberOf(testInfo);
  await signIn(page, member.email);
  await page.goto("/plats");

  // Played in the page: once the service worker controls it, WebKit sends
  // its requests past the routes of Playwright.
  for (const failure of ["network", "503", "portal"] as const) {
    await page.evaluate((kind) => {
      const send = window.fetch.bind(window);
      window.fetch = (input, init) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!new URL(url, location.href).pathname.startsWith("/api/sync/")) {
          return send(input, init);
        }
        if (kind === "network") {
          return Promise.reject(new TypeError("Failed to fetch"));
        }
        return Promise.resolve(
          kind === "503"
            ? Response.json({ error: "unavailable" }, { status: 503 })
            : // The portal of a public network, or a proxy, between the
              // device and the server.
              new Response(
                "<html><body>Connectez-vous au Wi-Fi</body></html>",
                {
                  status: 401,
                  headers: { "Content-Type": "text/html" },
                },
              ),
        );
      };
    }, failure);
    const dishName = `En magasin ${failure} ${Date.now()}`;
    await addDish(page, dishName);
    await expect(indicator(page)).toHaveAttribute(
      "data-sync-status",
      failure === "network" ? "offline" : "error",
    );
    await expect(page).toHaveURL("/plats");
    await expect(dishLine(page, dishName)).toBeVisible();
    expect(
      (await readLocalDb(page)).meta.map((entry) => entry.key),
    ).not.toContain("sessionRefused");
  }

  // The server back: everything leaves.
  await page.reload();
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "0");
  expect(
    (await readLocalDb(page)).meta.map((entry) => entry.key),
  ).not.toContain("sessionRefused");
});

test(
  "a lock closes the other tabs at once, and signing in again in one opens them",
  onlyOn("chromium", "an application installed on an iPhone has one window"),
  async ({ page, context }, testInfo) => {
    const member = memberOf(testInfo);
    await signIn(page, member.email);
    const other = await context.newPage();
    await other.goto("/courses");
    await expect(
      other.getByRole("heading", { name: "Liste de courses" }),
    ).toBeVisible();

    await revokeSessions(member.id);
    // A sync in the first tab meets the refusal.
    await page.goto("/plats");
    await expect(page).toHaveURL("/connexion");
    // The other one closes without being reloaded.
    await expect(other).toHaveURL("/connexion");
    await expect(
      other.getByRole("heading", { name: "Reconnectez-vous" }),
    ).toBeVisible();

    await resetSignIn(member.id);
    await signInAgain(page, member.email);
    await expect(page).toHaveURL("/");
    await expect(other).toHaveURL("/");
  },
);
