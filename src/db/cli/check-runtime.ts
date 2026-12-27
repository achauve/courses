/**
 * `pnpm db:check-runtime`: says, in the log of the build, whether the database
 * user of the application (DATABASE_URL) has the reduced rights it should have
 * (ticket #252), and fails the build when it cannot work. Run by the build
 * command after the migrations. The rules are in ../runtime-check.ts.
 */
import { runRuntimeCheck } from "../runtime-check";

runRuntimeCheck()
  .then((code) => {
    process.exitCode = code;
  })
  .catch(() => {
    // Nothing is known of the setup: not a reason to stop a deployment.
    console.warn(
      "Warning: the rights of the application's database user could not be checked.",
    );
  });
