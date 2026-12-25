/**
 * What `pnpm db:migrate` prints when it fails: the name of the migration, then
 * the safe facts of the error (see ./failure.ts).
 */
import { formatFailure } from "./failure";
import { MigrationError } from "./migrate";

export function formatMigrationFailure(error: unknown): string {
  return error instanceof MigrationError
    ? formatFailure(`Migration ${error.migration} failed.`, error.cause)
    : formatFailure("Applying the migrations failed.", error);
}
