/**
 * What `pnpm db:migrate` prints when it fails, following the rule of the rest
 * of the server (src/server/observability/error-info.ts): where the failure
 * comes from, never what it holds. The message and the detail of a database
 * error carry the offending value, and a connection error carries the host,
 * so neither is printed. The build log of a deployment is read by more people
 * than the database is.
 */
import { describeError } from "../server/observability/error-info";
import { MigrationError } from "./migrate";

export function formatMigrationFailure(error: unknown): string {
  const failed = error instanceof MigrationError;
  const info = describeError(failed ? error.cause : error);
  const lines = [
    failed
      ? `Migration ${error.migration} failed.`
      : "Applying the migrations failed.",
    `  error: ${info.error}`,
  ];
  if (info.code !== undefined) lines.push(`  code: ${info.code}`);
  if (info.table !== undefined) lines.push(`  table: ${info.table}`);
  if (info.column !== undefined) lines.push(`  column: ${info.column}`);
  if (info.constraint !== undefined) {
    lines.push(`  constraint: ${info.constraint}`);
  }
  if (info.routine !== undefined) lines.push(`  routine: ${info.routine}`);
  if (info.at !== undefined) lines.push(`  at: ${info.at.join(" < ")}`);
  return lines.join("\n");
}
