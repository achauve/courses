/**
 * What a production deployment must be given, checked by the build command
 * (scripts/vercel-build.ts) before anything is built or migrated: a missing
 * variable then fails the deployment, with the previous version still
 * serving, rather than showing up as an error at the first sign-in.
 *
 * The messages name variables and never quote a value: build logs are read by
 * people who must not see a secret or a connection string.
 */
import { isPooledUrl } from "@/db/connection";
import { userOfUrl } from "@/db/runtime-access";

import {
  AuthConfigError,
  LEGACY_MEMBER_VARIABLE,
  readAuthConfig,
} from "./auth/config";

type Env = Record<string, string | undefined>;

export interface ProductionCheck {
  /** What stops the deployment. */
  problems: string[];
  /** What deserves a look, without stopping anything. */
  warnings: string[];
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function readUrl(env: Env, name: string, problems: string[]): URL | undefined {
  const value = env[name] ?? "";
  if (value === "") {
    problems.push(`${name} is missing`);
    return undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") {
      problems.push(`${name} is not a postgres:// connection string`);
      return undefined;
    }
    if (LOCAL_HOSTS.has(url.hostname)) {
      problems.push(`${name} points at this machine, not at the database`);
      return undefined;
    }
    return url;
  } catch {
    problems.push(`${name} is not a connection string`);
    return undefined;
  }
}

/** Checks the variables of a production deployment. */
export function checkProductionEnvironment(env: Env): ProductionCheck {
  const problems: string[] = [];
  const warnings: string[] = [];

  // Sign-in, as it is checked at every request, with the rules of production
  // whatever NODE_ENV says at the moment this runs.
  try {
    readAuthConfig({ ...env, NODE_ENV: "production" });
  } catch (error) {
    if (!(error instanceof AuthConfigError)) throw error;
    problems.push(...error.problems);
  }
  // The members by number, before AUTH_MEMBERS (#135): ignored, to delete.
  const legacy = Object.keys(env)
    .filter((name) => LEGACY_MEMBER_VARIABLE.test(name))
    .sort();
  if (legacy.length > 0) {
    warnings.push(
      `${legacy.join(", ")}: no longer read since AUTH_MEMBERS, can be deleted`,
    );
  }

  const pooled = readUrl(env, "DATABASE_URL", problems);
  if (pooled !== undefined && !isPooledUrl(pooled.href)) {
    warnings.push(
      "DATABASE_URL does not point at the pooled endpoint (host ending in -pooler): every server instance will hold direct connections, which the database limits",
    );
  }
  const direct = readUrl(env, "DATABASE_URL_UNPOOLED", problems);
  if (direct !== undefined && isPooledUrl(direct.href)) {
    problems.push(
      "DATABASE_URL_UNPOOLED points at the pooled endpoint (host ending in -pooler): migrations need the direct connection string",
    );
  }
  if (
    pooled !== undefined &&
    direct !== undefined &&
    pooled.hostname.replace("-pooler", "") !==
      direct.hostname.replace("-pooler", "")
  ) {
    warnings.push(
      "DATABASE_URL and DATABASE_URL_UNPOOLED point at different databases",
    );
  }

  // The application should connect with a database user that can only read
  // and write the data (ticket #252). Identical users: it has not been set up
  // yet; a warning, not an error, until the owner has made the change.
  if (pooled !== undefined && direct !== undefined) {
    const runtimeUser = userOfUrl(pooled.href);
    if (runtimeUser !== undefined && runtimeUser === userOfUrl(direct.href)) {
      warnings.push(
        "DATABASE_URL and DATABASE_URL_UNPOOLED use the same database user: the application runs with the identity that can change the schema (see docs/deployment.md, étape 12)",
      );
    }
  }

  return { problems, warnings };
}
