import { expect, test } from "@playwright/test";

import { SYNC_SCHEMA_VERSION } from "../src/lib/sync/protocol";

/**
 * These tests run on the production build: without a session, the guard of
 * the sync routes refuses everything, whatever the request claims. This is a
 * security requirement, checked here on the real server. Signing in is in
 * auth.spec.ts.
 */

const requests = [
  {
    path: "/api/sync/pull",
    body: { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
  },
  {
    path: "/api/sync/push",
    body: {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: "7b0a5a5e-6f3c-4a43-9a53-0e0d5b0c3a11",
      mutations: [
        {
          id: "1c2b8a4e-9d7f-4b6a-8a3e-5f2d1c0b9a88",
          table: "dishes",
          rowId: "3e9f1d2c-4b5a-4c6d-9e8f-7a6b5c4d3e2f",
          type: "create",
          fields: { name: "Intrus" },
          baseVersion: 0,
          knownVersion: 0,
          actedAt: "2026-12-20T10:00:00.000Z",
        },
      ],
    },
  },
];

for (const { path, body } of requests) {
  test(`${path} refuses a request without a session`, async ({ request }) => {
    const response = await request.post(path, { data: body });

    expect(response.status()).toBe(401);
    expect(await response.json()).toEqual({ error: "unauthenticated" });
    expect(response.headers()["cache-control"]).toBe("no-store");
  });

  test(`${path} is not fooled by forged credentials`, async ({ request }) => {
    const response = await request.post(path, {
      data: body,
      headers: {
        cookie: "session=0d9f1c1e-7c1b-4f0e-9a3d-5b2f6c8e4a10",
        authorization: "Bearer 0d9f1c1e-7c1b-4f0e-9a3d-5b2f6c8e4a10",
        "x-user-id": "0d9f1c1e-7c1b-4f0e-9a3d-5b2f6c8e4a10",
      },
    });

    expect(response.status()).toBe(401);
  });

  test(`${path} only answers to POST`, async ({ request }) => {
    expect((await request.get(path)).status()).toBe(405);
  });
}

test("the app says that signing in again is required, and stays usable", async ({
  page,
}) => {
  const refused = page.waitForResponse(
    (response) =>
      response.url().includes("/api/sync/") && response.status() === 401,
  );
  await page.goto("/");
  await refused;

  // Not an error: the app does not lock, changes wait on the device.
  // The sync indicator, not another status of the page (an install or update
  // notice is one too).
  const indicator = page
    .getByRole("status")
    .and(page.locator("[data-sync-status]"));
  await expect(indicator).toHaveText(/Reconnexion requise pour synchroniser/);
  await expect(
    page.getByRole("heading", { level: 1, name: "Cette semaine" }),
  ).toBeVisible();
});

test("the service worker never answers for the sync routes", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);

  // With the worker in control, a sync request still reaches the server.
  const response = page.waitForResponse((candidate) =>
    candidate.url().endsWith("/api/sync/pull"),
  );
  const status = await page.evaluate(async (schemaVersion) => {
    const answer = await fetch("/api/sync/pull", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ schemaVersion, cursor: 0 }),
    });
    return answer.status;
  }, SYNC_SCHEMA_VERSION);
  expect(status).toBe(401);
  expect((await response).fromServiceWorker()).toBe(false);

  // And nothing of the API was ever put in a cache.
  const cached = await page.evaluate(async () => {
    const urls: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const request of await cache.keys()) urls.push(request.url);
    }
    return urls;
  });
  expect(cached.length).toBeGreaterThan(0);
  expect(cached.filter((url) => url.includes("/api/"))).toEqual([]);
});
