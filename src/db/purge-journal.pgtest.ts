import { afterAll, beforeAll, expect, it } from "vitest";

import { newId } from "@/lib/model/ids";

import { migrate } from "./migrate";
import { purgeJournal } from "./purge-journal";
import {
  openRuntimeDatabase,
  openTestDatabase,
  type TestDatabase,
} from "./testing";

const NOW = new Date("2026-12-20T10:00:00.000Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);

let database: TestDatabase;

beforeAll(async () => {
  database = await openTestDatabase();
  await migrate(database.client);
});

afterAll(() => database.close());

async function entry(outcome: string, receivedAt: Date): Promise<string> {
  const id = newId();
  await database.client.query(
    `insert into sync_journal
       (mutation_id, user_id, device_id, table_name, row_id, type, fields,
        base_version, known_version, outcome, conflict_kind, acted_at, received_at)
     values ($1, $1, $1, 'dishes', $1, 'create', '{}', 0, 0, $2, $3, $4, $4)`,
    [id, outcome, outcome === "conflict" ? "edit" : null, receivedAt],
  );
  return id;
}

it("deletes the refusals older than 90 days, and nothing else, however old", async () => {
  const kept = [
    await entry("applied", daysAgo(400)),
    await entry("conflict", daysAgo(400)),
    await entry("rejected", daysAgo(90)),
    await entry("rejected", daysAgo(1)),
  ];
  const old = [
    await entry("rejected", daysAgo(91)),
    await entry("rejected", daysAgo(400)),
  ];

  expect(await purgeJournal(database.client, NOW)).toBe(2);
  expect(await purgeJournal(database.client, NOW)).toBe(0);

  const { rows } = await database.client.query<{ mutation_id: string }>(
    // Beside what the migrations wrote there themselves.
    "select mutation_id from sync_journal where mutation_id = any($1) order by seq",
    [[...kept, ...old]],
  );
  expect(rows.map((row) => row.mutation_id)).toEqual(kept);
});

it("is not something the application can do", async () => {
  const runtime = await openRuntimeDatabase(database);
  try {
    await expect(purgeJournal(runtime.client, NOW)).rejects.toMatchObject({
      code: "42501",
    });
  } finally {
    await runtime.close();
  }
});
