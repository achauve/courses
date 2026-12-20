/**
 * What changed since a cursor: the rows whose version is above it, deleted
 * ones included (ADR 0001, § 6.2).
 */
import type { ClientBase } from "pg";

import type { Dataset } from "@/lib/model/schema";
import { TABLES, TABLE_NAMES, type TableName } from "@/lib/model/tables";
import { PULL_PAGE_SIZE, type PullResponse } from "@/lib/sync/protocol";

import { selectList, type ServerRow } from "./rows";

export async function readChanges(
  client: Pick<ClientBase, "query">,
  cursor: number,
  pageSize = PULL_PAGE_SIZE,
): Promise<PullResponse> {
  // One snapshot for the seven tables: a push that commits in the middle is
  // either entirely in the answer or entirely above the new cursor.
  await client.query("begin isolation level repeatable read read only");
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
    await client.query("commit");

    changed.sort((a, b) => a.row.serverVersion - b.row.serverVersion);
    const page = changed.slice(0, pageSize);
    const rows: Partial<Record<TableName, ServerRow[]>> = {};
    for (const { table, row } of page) (rows[table] ??= []).push(row);
    return {
      rows: rows as Partial<Dataset>,
      cursor: page.at(-1)?.row.serverVersion ?? cursor,
      hasMore: changed.length > pageSize,
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
}
