/**
 * What a production server checks before it starts, off Vercel (ticket #325):
 * the variables that the build of Vercel checks for itself
 * (`production-env.ts`, scripts/vercel-build.ts). Called by
 * `src/instrumentation.ts`, before anything else.
 *
 * The messages name variables and never quote a value, and go to the output of
 * the server only: Sentry is not loaded yet.
 */
import { servesPlainHttpHere } from "./auth/config";
import { checkProductionEnvironment } from "./production-env";

type Env = Record<string, string | undefined>;

/** Stops the server when a variable is missing or wrong, and says which. */
export function stopUnlessComplete(env: Env): void {
  if (servesPlainHttpHere(env)) {
    console.log(
      "Production environment: not checked, APP_URL is an http address of this machine, the only one served.",
    );
    return;
  }
  const { problems, warnings } = checkProductionEnvironment(env);
  for (const warning of warnings) console.warn(`Warning: ${warning}`);
  if (problems.length === 0) {
    console.log("Production environment: complete.");
    return;
  }
  console.error(
    [
      "The production environment is incomplete, the server does not start:",
      ...problems.map((problem) => `  - ${problem}`),
      "To try the build on this machine, set APP_URL=http://localhost:3000 (see .env.example).",
      'Anywhere else, see docs/deployment.md, section "Hors de Vercel".',
    ].join("\n"),
  );
  // Next.js would keep running, unable to answer, after an error thrown here.
  process.exit(1);
}
