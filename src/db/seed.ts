import type { Client } from "pg";

import type { Dataset } from "@/lib/model/schema";
import {
  SERVER_ONLY_COLUMNS,
  TABLES,
  TABLE_NAMES,
  allColumns,
  toSqlName,
  type TableName,
} from "@/lib/model/tables";

const serverOnly: readonly string[] = SERVER_ONLY_COLUMNS;

/** Columns a client may write: everything but the server-set ones. */
function writableColumns(table: TableName): string[] {
  return Object.keys(allColumns(table)).filter(
    (column) => !serverOnly.includes(column),
  );
}

/**
 * Inserts rows of one table, skipping those that already exist. Table and
 * column names come from the catalogue, never from the data.
 */
export async function insertRows<Table extends TableName>(
  client: Client,
  table: Table,
  rows: Dataset[Table],
): Promise<number> {
  const columns = writableColumns(table);
  const sql = `
    insert into ${TABLES[table].sqlName} (${columns.map(toSqlName).join(", ")})
    values (${columns.map((_, index) => `$${index + 1}`).join(", ")})
    on conflict (id) do nothing
  `;
  let inserted = 0;
  for (const row of rows as Record<string, unknown>[]) {
    const result = await client.query(
      sql,
      columns.map((column) => row[column]),
    );
    inserted += result.rowCount ?? 0;
  }
  return inserted;
}

/**
 * Writes a whole dataset in one transaction, in dependency order. Running it
 * twice with the same dataset inserts nothing the second time.
 */
export async function seed(
  client: Client,
  data: Dataset,
): Promise<Record<TableName, number>> {
  const inserted = {} as Record<TableName, number>;
  await client.query("begin");
  try {
    for (const table of TABLE_NAMES) {
      inserted[table] = await insertRows(client, table, data[table]);
    }
    await client.query("commit");
  } catch (error) {
    await client.query("rollback");
    throw error;
  }
  return inserted;
}
