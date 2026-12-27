/**
 * What changed since a cursor: the rows whose version is above it, deleted
 * ones included (ADR 0001, § 6.2).
 */
import type { ClientBase } from "pg";

import { beginBounded } from "@/db/bounded";
import type { Dataset } from "@/lib/model/schema";
import { TABLES, TABLE_NAMES, type TableName } from "@/lib/model/tables";
import {
  PULL_PAGE_SIZE,
  type Member,
  type PullResponse,
} from "@/lib/sync/protocol";
import type { Session } from "@/server/auth/session";

import { selectList, type ServerRow } from "./rows";

export async function readChanges(
  client: Pick<ClientBase, "query">,
  cursor: number,
  pageSize = PULL_PAGE_SIZE,
): Promise<PullResponse> {
  // One snapshot for every table: a push that commits in the middle is
  // either entirely in the answer or entirely above the new cursor.
  await beginBounded(client, {
    mode: "isolation level repeatable read read only",
  });
  try {
    const changed: { table: TableName; row: ServerRow }[] = [];
    for (const table of TABLE_NAMES) {
      // The first rows of the merged result are among the first rows of each
      // table: one more than a page per table is enough.
      const { rows } = await client.query<ServerRow>(
        `select ${selectList(table)} from ${TABLES[table].sqlName}
         where server_version > $1 order by server_version limit $2`,
        [cursor, pageSize + 1],
      );
      for (const row of rows) changed.push({ table, row });
    }
    const { rows: members } = await client.query<Member>(
      `select id, display_name as "displayName" from members order by id`,
    );
    await client.query("commit");

    changed.sort((a, b) => a.row.serverVersion - b.row.serverVersion);
    const page = changed.slice(0, pageSize);
    const rows: Partial<Record<TableName, ServerRow[]>> = {};
    for (const { table, row } of page) (rows[table] ??= []).push(row);
    return {
      rows: rows as Partial<Dataset>,
      cursor: page.at(-1)?.row.serverVersion ?? cursor,
      hasMore: changed.length > pageSize,
      members,
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}

/**
 * Remembers the name the session gives to the person who syncs, so that the
 * devices can name them in a conflict mention. Until the accounts of #10,
 * this is the only place a name comes from.
 */
export async function recordMember(
  client: Pick<ClientBase, "query">,
  session: Session,
): Promise<void> {
  await client.query(
    `insert into members (id, display_name) values ($1, $2)
     on conflict (id) do update
       set display_name = excluded.display_name, updated_at = now()
       where members.display_name <> excluded.display_name`,
    [session.userId, session.displayName],
  );
}
