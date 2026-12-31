/**
 * What the commands of src/db/cli/ print when they fail, following the rule of
 * the rest of the server (src/server/observability/error-info.ts): where the
 * failure comes from, never what it holds. The message and the detail of a
 * database error carry the offending value, a connection error carries the
 * host, and the message of a JSON error quotes the file. The output of a
 * command ends up in a build log or in a conversation, which are read by more
 * people than the database is.
 */
import { describeError } from "../server/observability/error-info";
import { DatabaseUrlError } from "./connection";

/**
 * The heading, then the facts of the error one per line, indented. An address
 * the code refused says why: its message names the variable, and no value.
 */
export function formatFailure(heading: string, error: unknown): string {
  if (error instanceof DatabaseUrlError) {
    return `${heading}\n  ${error.message}`;
  }
  const info = describeError(error);
  const lines = [heading, `  error: ${info.error}`];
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

/** `pnpm db:seed`. */
export function formatSeedFailure(error: unknown): string {
  return formatFailure("Seeding the demo data failed.", error);
}
