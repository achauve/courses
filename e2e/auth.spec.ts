import { expect, test } from "@playwright/test";

import {
  askForCode,
  codeOf,
  emailCount,
  familyMemberOf,
  linkOf,
  memberOf,
  resetSignIn,
  typeCode,
  waitForNotice,
  withDatabase,
} from "./auth";
import { SYNC_SCHEMA_VERSION } from "../src/lib/sync/protocol";

import { dishLine } from "./dish-line";
import { readLocalDb } from "./local-db";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/**
 * Sign-in on the production build, from the request to the synced data. The
 * server captures its emails in a local folder (see auth-env.ts): nothing is
 * sent. Each browser project signs in as its own member, one test at a time.
 *
 * The pace of sign-in requests (5 an hour and 1 a minute by address, 20 an
 * hour by origin) is never reached: these tests and e2e/lock.spec.ts run in
 * the `-sign-in` projects, one test at a time by browser (workers: 1), and
 * each test starts by forgetting the requests made before (`resetSignIn`).
 * At any moment, the requests counted are those of the test running in
 * each browser: at most 1 by address, since a test that asks twice for the
 * same address forgets in between, and 4 by origin (2 by test at most, the
 * one of an address without account; the two browsers are one origin,
 * `x-real-ip` being absent). A retry starts by forgetting them too.
 */
test.describe.configure({ mode: "serial" });

const indicator = (page: import("@playwright/test").Page) =>
  page.getByRole("status").and(page.locator("[data-sync-status]")).first();

/** A sync asked with the cookies of the page; its origin, as a browser does. */
const pullFrom = (page: import("@playwright/test").Page) =>
  page.request.post("/api/sync/pull", {
    data: { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
    headers: { origin: new URL(page.url()).origin },
  });

test.beforeEach(async ({}, testInfo) => {
  await resetSignIn(memberOf(testInfo).id);
});

test("signs in with the code, sends what waited on the device, and signs out", async ({
  page,
}, testInfo) => {
  const member = memberOf(testInfo);
  const dishName = `Gratin ${testInfo.project.name} ${Date.now()}`;

  // Never signed in: the application is locked, only the sign-in page.
  await page.goto("/plats");
  await expect(page).toHaveURL("/connexion");
  const email = await askForCode(page, member.email);
  expect(email.text).toContain(`${codeOf(email)}`);
  const typedAt = Date.now();
  await typeCode(page, codeOf(email));

  // Signed in: the application opens, and syncs at once.
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  // The member is told of it (ticket #255).
  const notice = await waitForNotice(member.email, typedAt);
  expect(notice.text).toContain("vient de se connecter à votre compte");
  await page.goto("/plats");
  await press(
    page
      .getByRole("button", { name: /^(Nouveau plat|Ajouter un premier plat)$/ })
      .filter({ visible: true })
      .first(),
  );
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("textbox", { name: "Nom" }).fill(dishName);
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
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
  expect((await pullFrom(page)).status()).toBe(200);

  // The session cookie: HttpOnly, out of reach of the page.
  const cookies = await page.context().cookies();
  expect(
    cookies.find((cookie) => cookie.name === "courses_session"),
  ).toMatchObject({
    httpOnly: true,
    sameSite: "Lax",
  });
  expect(await page.evaluate(() => document.cookie)).not.toContain(
    "courses_session",
  );

  // Signing out ends the session on the server and empties the device.
  await press(
    page.getByRole("link", { name: `Compte de ${member.displayName}` }).first(),
  );
  await press(page.getByRole("button", { name: "Se déconnecter" }));
  await expect(page.getByRole("status")).toContainText(
    "Vous êtes déconnecté. Les menus, plats et listes ont été effacés de cet appareil.",
  );
  await expect
    .poll(async () => (await readLocalDb(page)).meta)
    .toEqual([{ key: "signedOut", value: { revocationPending: false } }]);
  const { counts } = await readLocalDb(page);
  // Only the starting categories, and the mark checked above.
  expect({ ...counts, categories: 0, meta: 0 }).toEqual(
    Object.fromEntries(Object.keys(counts).map((name) => [name, 0])),
  );
  expect((await pullFrom(page)).status()).toBe(401);
  // Only the sign-in screen is left, with no address filled in.
  await page.goto("/plats");
  await expect(page).toHaveURL("/connexion");
  await expect(page.getByLabel("Adresse e-mail")).toHaveValue("");

  // Signing in again brings the data back from the server.
  await resetSignIn(member.id);
  const again = await askForCode(page, member.email);
  await typeCode(page, codeOf(again));
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  await page.goto("/plats");
  await expect(dishLine(page, dishName)).toBeVisible();
});

test("offline, asks before losing the changes that could not leave", async ({
  page,
  context,
}, testInfo) => {
  const member = memberOf(testInfo);
  await visitAndWaitForServiceWorker(page);
  await page.goto("/connexion");
  await typeCode(page, codeOf(await askForCode(page, member.email)));
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");

  await context.setOffline(true);
  await press(
    page
      .getByRole("link", { name: "Plats", exact: true })
      .filter({ visible: true })
      .first(),
  );
  await expect(page).toHaveURL("/plats");
  await press(
    page
      .getByRole("button", { name: /^(Nouveau plat|Ajouter un premier plat)$/ })
      .filter({ visible: true })
      .first(),
  );
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("textbox", { name: "Nom" }).fill("Plat hors ligne");
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "1");

  await press(
    page.getByRole("link", { name: `Compte de ${member.displayName}` }).first(),
  );
  await press(page.getByRole("button", { name: "Se déconnecter" }));
  const question = page.getByRole("alertdialog", {
    name: "Perdre les modifications non envoyées ?",
  });
  await expect(question).toContainText(
    "Une modification n’a pas pu être envoyée.",
  );

  // Cancelled: nothing is erased.
  await press(question.getByRole("button", { name: "Annuler" }));
  await expect(question).toBeHidden();
  expect((await readLocalDb(page)).counts.mutations).toBe(1);

  // Confirmed: the device is emptied, offline.
  await press(page.getByRole("button", { name: "Se déconnecter" }));
  await press(
    page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Se déconnecter quand même" }),
  );
  await expect(page.getByRole("status")).toContainText("Vous êtes déconnecté.");
  const purged = await readLocalDb(page);
  expect(purged.counts.mutations).toBe(0);
  expect(purged.counts.dishes).toBe(0);
  expect(purged.meta).toEqual([
    { key: "signedOut", value: { revocationPending: true } },
  ]);

  // Back online, the session is revoked: the cookie opens nothing anymore.
  await context.setOffline(false);
  await expect
    .poll(async () => (await readLocalDb(page)).meta)
    .toEqual([{ key: "signedOut", value: { revocationPending: false } }]);
  expect((await pullFrom(page)).status()).toBe(401);
});

test("signs in a third or fourth member of the family, who reads and writes as the first two (ticket #135)", async ({
  page,
}, testInfo) => {
  const member = familyMemberOf(testInfo);
  await resetSignIn(member.id);
  const dishName = `Taboulé ${testInfo.project.name} ${Date.now()}`;

  await page.goto("/");
  await expect(page).toHaveURL("/connexion");
  const email = await askForCode(page, member.email);
  await typeCode(page, codeOf(email));

  // Signed in under the identity of its own number, the data of the
  // household received.
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  await expect(
    page.getByRole("link", { name: `Compte de ${member.displayName}` }).first(),
  ).toBeVisible();
  const pulled = await pullFrom(page);
  expect(pulled.status()).toBe(200);
  expect((await pulled.json()).members).toContainEqual({
    id: member.id,
    displayName: member.displayName,
  });
  expect(member.id).not.toBe(memberOf(testInfo).id);

  await page.goto("/plats");
  await press(
    page
      .getByRole("button", { name: /^(Nouveau plat|Ajouter un premier plat)$/ })
      .filter({ visible: true })
      .first(),
  );
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("textbox", { name: "Nom" }).fill(dishName);
  await press(form.getByRole("button", { name: "Enregistrer", exact: true }));
  await expect(page.getByRole("dialog")).toHaveCount(0);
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
});

test("signs in with the link of the email", async ({ page }, testInfo) => {
  const member = memberOf(testInfo);
  await page.goto("/connexion");
  const email = await askForCode(page, member.email);

  await page.goto(linkOf(email));

  await expect(page).toHaveURL("/");
  await expect(
    page.getByRole("link", { name: `Compte de ${member.displayName}` }).first(),
  ).toBeVisible();
  expect((await pullFrom(page)).status()).toBe(200);
});

test("refuses a wrong code, then an expired one", async ({
  page,
}, testInfo) => {
  const member = memberOf(testInfo);
  await page.goto("/connexion");
  const email = await askForCode(page, member.email);
  const right = codeOf(email);

  await typeCode(page, right === "000000" ? "111111" : "000000");
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Code incorrect. Vérifiez les six chiffres : il vous reste 2 essais.",
  );

  // Ten minutes later, as far as the server knows.
  await withDatabase((client) =>
    client.query(
      "update auth_challenges set expires_at = now() where member_id = $1",
      [member.id],
    ),
  );
  await typeCode(page, right);
  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Ce code a expiré. Demandez-en un nouveau : il arrive en quelques secondes.",
  );
  await expect(
    page.getByRole("button", { name: "Recevoir un nouveau code" }),
  ).toBeVisible();
  expect((await pullFrom(page)).status()).toBe(401);
});

test("answers an address without account as any other, and sends it nothing", async ({
  page,
}, testInfo) => {
  const intruder = `intrus-${testInfo.project.name}-${Date.now()}@example.test`;
  const since = Date.now();
  await page.goto("/connexion");

  await page.getByLabel("Adresse e-mail").fill(intruder);
  await press(page.getByRole("button", { name: "Recevoir mon code" }));

  // The step of the code, with the words any address gets (ticket #114).
  await expect(
    page.getByRole("heading", { name: "Consultez votre messagerie" }),
  ).toBeVisible();
  await expect(page.getByRole("main")).toContainText(
    `Si un compte existe pour ${intruder}, un code à six chiffres vient de lui être envoyé.`,
  );
  await expect(page.getByRole("main").getByRole("alert")).toHaveCount(0);

  // A code typed is refused as a wrong one.
  await typeCode(page, "000000");
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "il vous reste 2 essais",
  );

  // Back to the address in one gesture, to correct it.
  await press(page.getByRole("button", { name: "Changer d'adresse" }));
  await expect(page.getByLabel("Adresse e-mail")).toHaveValue(intruder);

  // An email for a member, asked after: once it is there, none went to the
  // address without account.
  await askForCode(page, memberOf(testInfo).email);
  expect(await emailCount(intruder, since)).toBe(0);
  await withDatabase(async (client) => {
    await client.query("delete from auth_challenges where member_id is null");
  });
});
