/**
 * Build command of the Vercel project (`buildCommand` of vercel.json), run as
 * `pnpm build:vercel`. See docs/deployment.md.
 *
 * Production deployment (`VERCEL_ENV=production`, the only environment this
 * project deploys):
 *   1. checks the environment variables, and stops before anything else if
 *      one is missing;
 *   2. builds the application (`pnpm build`, service worker included);
 *   3. applies the pending database migrations (`pnpm db:migrate`), which
 *      also gives the application's database user its rights, then reads
 *      those rights back (`pnpm db:check-runtime`): with two distinct
 *      database users, a user that cannot work fails the deployment; with a
 *      single one, it only warns;
 *   4. purges the journal of changes (`pnpm db:purge-journal`). The only step
 *      whose failure is a warning: it can wait for the next deployment.
 * The migrations come last on purpose: a build that fails costs nothing, and
 * a deployment is only given the traffic once its build command has ended.
 * A failure at any other step fails the deployment, and the previous one
 * keeps serving.
 *
 * Any other environment (a local run, a preview that someone enabled by
 * mistake): the build only. Migrations never run there, and the database
 * variables are not given to those environments anyway.
 */
import { spawnSync } from "node:child_process";

import { checkProductionEnvironment } from "@/server/production-env";

const OPTIONAL_STEP_TIMEOUT_MS = 60_000;

function run(
  command: string,
  args: string[],
  { optional = false }: { optional?: boolean } = {},
): void {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const { status, error } = spawnSync(command, args, {
    stdio: "inherit",
    // A step that can fail cannot hold the deployment back either.
    timeout: optional ? OPTIONAL_STEP_TIMEOUT_MS : undefined,
  });
  if (error === undefined && status === 0) return;
  if (optional) {
    console.warn(`Warning: ${command} ${args.join(" ")} did not finish.`);
    return;
  }
  if (error !== undefined) throw error;
  process.exit(status ?? 1);
}

const versions = spawnSync("pnpm", ["--version"], { encoding: "utf8" });
console.log(
  `Node ${process.version}, pnpm ${versions.stdout?.trim() || "(not found)"}, environment: ${process.env.VERCEL_ENV ?? "none"}`,
);

const production = process.env.VERCEL_ENV === "production";

if (production) {
  const { problems, warnings } = checkProductionEnvironment(process.env);
  for (const warning of warnings) console.warn(`Warning: ${warning}`);
  if (problems.length > 0) {
    console.error(
      "The production environment is incomplete, nothing was built:",
    );
    for (const problem of problems) console.error(`  - ${problem}`);
    console.error(
      "See docs/deployment.md, section « Variables d'environnement ».",
    );
    process.exit(1);
  }
  console.log("Production environment: complete.");
}

run("pnpm", ["build"]);

if (production) {
  run("pnpm", ["db:migrate"]);
  // Says in the log whether the application's database user has the reduced
  // rights it should have (ticket #252). Fails the deployment when the two
  // database users differ and the application's cannot work (see
  // src/db/runtime-check.ts); only warns otherwise.
  run("pnpm", ["db:check-runtime"]);
  run("pnpm", ["db:purge-journal"], { optional: true });
} else {
  console.log("\nNot a production deployment: migrations are not applied.");
}
