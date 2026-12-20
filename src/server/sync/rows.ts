/**
 * Reads and writes of the synchronised tables in Postgres, driven by the
 * catalogue. Rows come out with the property names and value formats of the
 * shared model (camelCase, ISO strings), ready to be sent to a device.
 */
import type { ClientBase } from "pg";

import {
  SERVER_ONLY_COLUMNS,
  TABLES,
  allColumns,
  toSqlName,
  type ColumnDef,
  type TableName,
} from "@/lib/model/tables";

/** A connection inside the transaction of a sync request. */
export type Db = Pick<ClientBase, "query">;

export type ServerRow = Record<string, unknown> & {
  id: string;
  serverVersion: number;
  deletedAt: string | null;
  conflictOf: string | null;
  conflictKind: "edit" | "delete" | null;
  conflictBy: string | null;
  conflictAt: string | null;
};

const serverOnly: readonly string[] = SERVER_ONLY_COLUMNS;

const ISO_FORMAT = `'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'`;

function selectExpression(name: string, column: ColumnDef): string {
  const sql = toSqlName(name);
  switch (column.type) {
    case "timestamp":
      return `to_char(${sql} at time zone 'UTC', ${ISO_FORMAT}) as "${name}"`;
    case "date":
      return `to_char(${sql}, 'YYYY-MM-DD') as "${name}"`;
    case "bigint":
      // Versions stay far below 2^53: a JavaScript number holds them exactly.
      return `${sql}::float8 as "${name}"`;
    default:
      return `${sql} as "${name}"`;
  }
}

/** Select list of a table. Names come from the catalogue, never from data. */
export function selectList(table: TableName): string {
  return Object.entries(allColumns(table))
    .map(([name, column]) => selectExpression(name, column))
    .join(", ");
}

/** Reads a row and locks it until the end of the transaction. */
export async function lockRow(
  db: Db,
  table: TableName,
  id: string,
): Promise<ServerRow | undefined> {
  const { rows } = await db.query<ServerRow>(
    `select ${selectList(table)} from ${TABLES[table].sqlName}
     where id = $1 for update`,
    [id],
  );
  return rows[0];
}

export async function readRows(
  db: Db,
  table: TableName,
  ids: string[],
): Promise<ServerRow[]> {
  if (ids.length === 0) return [];
  const { rows } = await db.query<ServerRow>(
    `select ${selectList(table)} from ${TABLES[table].sqlName}
     where id = any($1::uuid[]) order by server_version`,
    [ids],
  );
  return rows;
}

/** Columns a mutation may end up writing: everything the server does not set. */
function writableColumns(table: TableName): string[] {
  return Object.keys(allColumns(table)).filter(
    (column) => !serverOnly.includes(column),
  );
}

/** Inserts a row and returns the version it received. */
export async function insertRow(
  db: Db,
  table: TableName,
  row: Record<string, unknown>,
): Promise<number> {
  const columns = writableColumns(table);
  const { rows } = await db.query<{ version: number }>(
    `insert into ${TABLES[table].sqlName} (${columns.map(toSqlName).join(", ")})
     values (${columns.map((_, index) => `$${index + 1}`).join(", ")})
     returning server_version::float8 as version`,
    columns.map((column) => row[column]),
  );
  return rows[0]!.version;
}

/** Updates columns of a row and returns its new version. */
export async function updateRow(
  db: Db,
  table: TableName,
  id: string,
  changes: Record<string, unknown>,
): Promise<number> {
  const writable = writableColumns(table);
  const columns = Object.keys(changes);
  for (const column of columns) {
    if (column === "id" || !writable.includes(column)) {
      throw new Error(`Column ${column} of ${table} cannot be written`);
    }
  }
  const { rows } = await db.query<{ version: number }>(
    `update ${TABLES[table].sqlName}
     set ${columns.map((column, index) => `${toSqlName(column)} = $${index + 2}`).join(", ")}
     where id = $1
     returning server_version::float8 as version`,
    [id, ...columns.map((column) => changes[column])],
  );
  return rows[0]!.version;
}
