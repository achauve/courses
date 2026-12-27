/**
 * `pnpm db:purge-journal`: deletes the old refused mutations from the journal
 * of changes. Run by the build command after the migrations, with their
 * database user. The rules are in ../purge-journal.ts.
 */
import { runPurge } from "../purge-journal";

void runPurge();
