import { expect, test } from "@playwright/test";

import {
  askForCode,
  codeOf,
  emailCount,
  linkOf,
  memberOf,
  resetSignIn,
  typeCode,
  withDatabase,
} from "./auth";

/**
 * Sign-in on the production build, from the request to the synced data. The
 * server captures its emails in a local folder (see auth-env.ts): nothing is
 * sent. Each browser project signs in as its own member, one test at a time.
 */
test.describe.configure({ mode: "serial" });

const indicator = (page: import("@playwright/test").Page) =>
  page.getByRole("status").and(page.locator("[data-sync-status]")).first();

const pull = { schemaVersion: 3, cursor: 0 };

test.beforeEach(async ({}, testInfo) => {
  await resetSignIn(memberOf(testInfo).id);
});

test("signs in with the code, sends what waited on the device, and signs out", async ({
  page,
}, testInfo) => {
  const member = memberOf(testInfo);
  const dishName = `Gratin ${testInfo.project.name} ${Date.now()}`;

  // Not signed in: the application opens, and keeps changes on the device.
  await page.goto("/plats");
  await expect(
    page.getByRole("status").filter({ hasText: "Connexion requise." }),
  ).toBeVisible();
  // A new browser: the list of dishes is empty.
  await page.getByRole("button", { name: "Ajouter un premier plat" }).click();
  const form = page.getByRole("dialog", { name: "Nouveau plat" });
  await form.getByRole("textbox", { name: "Nom" }).fill(dishName);
  await form.getByRole("button", { name: "Enregistrer", exact: true }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "1");

  await page
    .getByRole("status")
    .filter({ hasText: "Connexion requise." })
    .getByRole("link", { name: "Se connecter" })
    .click();
  await expect(page).toHaveURL("/connexion");
  const email = await askForCode(page, member.email);
  expect(email.text).toContain(`${codeOf(email)}`);
  await typeCode(page, codeOf(email));

  // Signed in: back to the application, which syncs at once.
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
  await expect(indicator(page)).toHaveAttribute("data-pending-changes", "0");
  const stored = await withDatabase(
    async (client) =>
      (await client.query("select 1 from dishes where name = $1", [dishName]))
        .rows,
  );
  expect(stored).toHaveLength(1);
  expect(
    (await page.request.post("/api/sync/pull", { data: pull })).status(),
  ).toBe(200);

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

  // Signing out ends the session on the server; the data stays here.
  await page
    .getByRole("link", { name: `Compte de ${member.displayName}` })
    .first()
    .click();
  await page.getByRole("button", { name: "Se déconnecter" }).click();
  await expect(page.getByRole("status")).toContainText("Vous êtes déconnecté.");
  expect(
    (await page.request.post("/api/sync/pull", { data: pull })).status(),
  ).toBe(401);
  await page.goto("/plats");
  await expect(
    page.getByRole("button", { name: new RegExp(dishName) }),
  ).toBeVisible();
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
  expect(
    (await page.request.post("/api/sync/pull", { data: pull })).status(),
  ).toBe(200);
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
  expect(
    (await page.request.post("/api/sync/pull", { data: pull })).status(),
  ).toBe(401);
});

test("tells an address that is not allowed, and sends it nothing", async ({
  page,
}, testInfo) => {
  const intruder = `intrus-${testInfo.project.name}-${Date.now()}@example.test`;
  const since = Date.now();
  await page.goto("/connexion");

  await page.getByLabel("Adresse e-mail").fill(intruder);
  await page.getByRole("button", { name: "Recevoir mon code" }).click();

  await expect(page.getByRole("main").getByRole("alert")).toHaveText(
    "Cette adresse n'est pas autorisée. Vérifiez qu'il s'agit bien de l'une des deux adresses du foyer.",
  );
  await expect(page.getByLabel("Adresse e-mail")).toHaveValue(intruder);
  expect(await emailCount(intruder, since)).toBe(0);
});
