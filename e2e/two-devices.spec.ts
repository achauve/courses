import { expect, test, type Page, type TestInfo } from "@playwright/test";

import { addDays, toCivilDate } from "../src/lib/model/dates";
import { mealDishId, newId } from "../src/lib/model/ids";
import type { TableName } from "../src/lib/model/tables";
import {
  DEFAULT_POLL_INTERVAL,
  SYNC_REQUEST_TIMEOUT,
} from "../src/lib/sync/engine";
import {
  SYNC_PATHS,
  SYNC_SCHEMA_VERSION,
  type PushedMutation,
} from "../src/lib/sync/protocol";

import {
  askForCode,
  codeOf,
  familyMemberOf,
  memberOf,
  resetSignIn,
  typeCode,
  withDatabase,
} from "./auth";
import { startServer } from "./next-version";
import { onlyOn } from "./one-browser";
import { press } from "./press";
import { visitAndWaitForServiceWorker } from "./service-worker";

/**
 * The shopping list on two phones of the household (ticket #299): one in the
 * shop, without network, the other at home with the list open. Two members
 * signed in for real, on the production build, its server and its database:
 * the `-sign-in` projects, at the pace e2e/auth.spec.ts describes.
 */
const indicator = (page: Page) =>
  page.getByRole("status").and(page.locator("[data-sync-status]")).first();

test.beforeEach(async ({}, testInfo) => {
  await resetSignIn(memberOf(testInfo).id);
  await resetSignIn(familyMemberOf(testInfo).id);
});

async function signIn(page: Page, email: string) {
  await page.goto("/connexion");
  await typeCode(page, codeOf(await askForCode(page, email)));
  await expect(page).toHaveURL("/");
  await expect(indicator(page)).toHaveAttribute("data-sync-status", "synced");
}

/**
 * Five articles of this test only, sent to the server with the session of
 * `page`: two of a dish planned tomorrow, three typed by hand, the bread
 * already taken. The two browsers share the database, hence names of its own.
 */
async function addArticles(page: Page, testInfo: TestInfo) {
  const name = (label: string) =>
    `${label} ${testInfo.project.name} ${Date.now()}`;
  const labels = {
    tomatoes: name("Tomates"),
    basil: name("Basilic"),
    coffee: name("Café"),
    soap: name("Savon"),
    bread: name("Pain"),
  };
  const actedAt = new Date().toISOString();
  const create = (
    table: TableName,
    fields: Record<string, unknown>,
    rowId = newId(),
  ): PushedMutation => ({
    id: newId(),
    table,
    rowId,
    type: "create",
    fields,
    baseVersion: 0,
    knownVersion: 0,
    actedAt,
  });
  const ingredient = (dishId: string, label: string, position: number) =>
    create("dishIngredients", {
      dishId,
      label,
      position,
      defaultStoreId: null,
    });
  const typed = (label: string, checkedAt: string | null = null) =>
    create("shoppingItems", {
      kind: "manual",
      label,
      mealDishId: null,
      dishIngredientId: null,
      storeId: null,
      storeOverridden: false,
      checked: checkedAt !== null,
      checkedAt,
    });

  const dishId = newId();
  const tomorrow = addDays(toCivilDate(new Date()), 1);
  const mutations = [
    create("dishes", { name: name("Salade") }, dishId),
    ingredient(dishId, labels.tomatoes, 1),
    ingredient(dishId, labels.basil, 2),
    create(
      "mealDishes",
      { date: tomorrow, slot: "dinner", dishId },
      mealDishId(tomorrow, "dinner", dishId),
    ),
    typed(labels.coffee),
    typed(labels.soap),
    typed(labels.bread, actedAt),
  ];
  const response = await page.request.post(SYNC_PATHS.push, {
    data: { schemaVersion: SYNC_SCHEMA_VERSION, deviceId: newId(), mutations },
    headers: { origin: new URL(page.url()).origin },
  });
  expect(response.status()).toBe(200);
  const { results } = (await response.json()) as {
    results: { status: string }[];
  };
  expect(results.map(({ status }) => status)).toEqual(
    mutations.map(() => "applied"),
  );
  return labels;
}

/** An article of the list, to buy or taken. */
const article = (page: Page, label: string) =>
  page.getByRole("checkbox", { name: new RegExp(`^${label}`) });

/** Exactly these articles taken, those ones to buy; each one there once. */
async function expectList(
  page: Page,
  { taken, toBuy }: { taken: string[]; toBuy: string[] },
) {
  for (const label of taken) await expect(article(page, label)).toBeChecked();
  for (const label of toBuy) {
    await expect(article(page, label)).not.toBeChecked();
  }
}

/** None of these articles carries a conflict, on the server. */
async function expectNothingToSort(labels: string[]) {
  const conflicts = await withDatabase((client) =>
    client.query(
      `select item.id
         from shopping_items item
         left join dish_ingredients ingredient
           on ingredient.id = item.dish_ingredient_id
        where item.conflict_kind is not null
          and coalesce(item.label, ingredient.label) = any($1)`,
      [labels],
    ),
  );
  expect(conflicts.rowCount).toBe(0);
}

test("what is ticked without network reaches the other phone, its list open, and each keeps the ticks of the other", async ({
  page: phone,
  context,
  browser,
}, testInfo) => {
  await signIn(phone, memberOf(testInfo).email);
  const { tomatoes, basil, coffee, soap, bread } = await addArticles(
    phone,
    testInfo,
  );
  const before = {
    taken: [bread],
    toBuy: [tomatoes, basil, coffee, soap],
  };
  const after = {
    taken: [tomatoes, basil, coffee, soap],
    toBuy: [bread],
  };
  await visitAndWaitForServiceWorker(phone);
  await phone.goto("/courses");
  await expectList(phone, before);

  const elsewhere = await browser.newContext();
  try {
    // The other member, the list open: from here on, this page is never
    // loaded again.
    const home = await elsewhere.newPage();
    await signIn(home, familyMemberOf(testInfo).email);
    // The clock runs as usual, until the test moves it forward.
    await home.clock.install();
    await home.goto("/courses");
    await expectList(home, before);
    const loadedAt = await home.evaluate(() => performance.timeOrigin);

    // In the shop: two articles taken, one put back.
    await context.setOffline(true);
    for (const label of [tomatoes, coffee, bread]) {
      await press(article(phone, label));
    }
    const inTheShop = {
      taken: [tomatoes, coffee],
      toBuy: [basil, soap, bread],
    };
    await expectList(phone, inTheShop);
    await expect(indicator(phone)).toHaveAttribute("data-pending-changes", "3");

    // The application closed, then opened again, still without network.
    await phone.close();
    const reopened = await context.newPage();
    await reopened.goto("/courses");
    await expectList(reopened, inTheShop);
    await expect(indicator(reopened)).toHaveAttribute(
      "data-pending-changes",
      "3",
    );

    // Meanwhile, at home: two others, which leave at once.
    for (const label of [basil, soap]) await press(article(home, label));
    await expectList(home, {
      taken: [basil, soap, bread],
      toBuy: [tomatoes, coffee],
    });
    await expect(indicator(home)).toHaveAttribute("data-pending-changes", "0");
    // That sync is over, reading included: it cannot be the one that brings
    // the ticks of the shop.
    await expect(indicator(home)).toHaveAttribute("data-sync-status", "synced");

    // Out of the shop: the three gestures leave, those of the other arrive.
    await context.setOffline(false);
    await expect(indicator(reopened)).toHaveAttribute(
      "data-pending-changes",
      "0",
    );
    await expect(indicator(reopened)).toHaveAttribute(
      "data-sync-status",
      "synced",
    );
    await expectList(reopened, after);

    // At home, without a gesture: the regular check brings them. Its delay is
    // moved forward, not waited for.
    await home.clock.fastForward(DEFAULT_POLL_INTERVAL);
    await expectList(home, after);
    expect(await home.evaluate(() => performance.timeOrigin)).toBe(loadedAt);
    // What came from the other phone took nothing back from this one.
    await expectList(reopened, after);
    await expect(indicator(home)).toHaveAttribute("data-pending-changes", "0");

    await expectNothingToSort([tomatoes, basil, coffee, soap, bread]);
  } finally {
    await elsewhere.close();
  }
});

/**
 * A network that the phone shows, but where no answer comes (ticket #322). The
 * ticks reach the server and the phone cannot know: it gives up, keeps them,
 * and sends them again.
 */
test(
  "what is ticked while the server does not answer is sent again, and reaches the other phone once",
  onlyOn(
    "webkit",
    "the limit of a request is tested in engine.test.ts, a push sent again in two-devices.pgtest.ts",
  ),
  async ({ browser, page: home, baseURL }, testInfo) => {
    const server = await startServer(new URL(baseURL!));
    const inTheShop = await browser.newContext({ baseURL: server.origin });
    try {
      const phone = await inTheShop.newPage();
      await phone.clock.install();
      await signIn(phone, memberOf(testInfo).email);
      const articles = await addArticles(phone, testInfo);
      const { tomatoes, basil, coffee, soap, bread } = articles;
      await phone.goto("/courses");
      await expectList(phone, {
        taken: [bread],
        toBuy: [tomatoes, basil, coffee, soap],
      });
      await expect(indicator(phone)).toHaveAttribute(
        "data-sync-status",
        "synced",
      );
      await signIn(home, familyMemberOf(testInfo).email);
      await home.clock.install();
      await home.goto("/courses");

      server.fallSilent({ delivers: true });
      await press(article(phone, tomatoes));
      // The server has it, and the phone still waits for the answer.
      await expect(async () => {
        await home.clock.fastForward(DEFAULT_POLL_INTERVAL);
        await expect(article(home, tomatoes)).toBeChecked({ timeout: 500 });
      }).toPass();
      await expect(indicator(phone)).toHaveAttribute(
        "data-sync-status",
        "syncing",
      );
      await press(article(phone, coffee));
      await press(article(phone, bread));
      const after = {
        taken: [tomatoes, coffee],
        toBuy: [basil, soap, bread],
      };

      // The delays are moved forward, not waited for. One sync runs at a time:
      // a second push leaves only once the first one is given up on.
      expect(server.unansweredPushes()).toBe(1);
      await expect(async () => {
        await phone.clock.fastForward(SYNC_REQUEST_TIMEOUT);
        await expect
          .poll(server.unansweredPushes, { timeout: 500 })
          .toBeGreaterThan(1);
      }).toPass();
      await expect(indicator(phone)).toHaveAttribute(
        "data-pending-changes",
        "3",
      );
      await expectList(phone, after);

      // The push that waits is given up on in its turn, and the next one is
      // answered.
      server.answerAgain();
      await expect(async () => {
        await phone.clock.fastForward(SYNC_REQUEST_TIMEOUT);
        await expect(indicator(phone)).toHaveAttribute(
          "data-pending-changes",
          "0",
          { timeout: 500 },
        );
      }).toPass();
      await expect(indicator(phone)).toHaveAttribute(
        "data-sync-status",
        "synced",
      );
      await expectList(phone, after);

      await home.clock.fastForward(DEFAULT_POLL_INTERVAL);
      await expectList(home, after);
      await expectNothingToSort(Object.values(articles));
    } finally {
      await inTheShop.close();
      await server.stop();
    }
  },
);
