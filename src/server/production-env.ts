/**
 * What a production deployment must be given. On Vercel, checked by the build
 * command (scripts/vercel-build.ts) before anything is built or migrated: a
 * missing variable then fails the deployment, with the previous version still
 * serving, rather than showing up as an error at the first sign-in. Anywhere
 * else, checked by the server when it starts (`startup-check.ts`).
 *
 * The messages name variables and never quote a value: these logs are read by
 * people who must not see a secret or a connection string.
 */
import { isPooledUrl, withStrictSsl } from "@/db/connection";
import { userOfUrl } from "@/db/runtime-access";

import {
  AUTH_ENV,
  AuthConfigError,
  LEGACY_MEMBER_VARIABLE,
  MIN_SECRET_LENGTH,
  readAdmin,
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

/**
 * Whether a secret, however long, is not one drawn at random: fewer than eight
 * different characters, one piece repeated, or characters that mostly follow
 * each other (`abcd…`, `0123…`). None of the ways the guide gives to make one
 * comes near it.
 *
 * Checked here only, not at each request like the length: a deployment that
 * fails leaves the previous version in place, where a request that fails would
 * stop every device from syncing.
 */
function isPredictable(secret: string): boolean {
  if (new Set(secret).size < 8) return true;
  if ((secret + secret).indexOf(secret, 1) < secret.length) return true;
  let following = 0;
  for (let index = 1; index < secret.length; index += 1) {
    const step = secret.charCodeAt(index) - secret.charCodeAt(index - 1);
    if (Math.abs(step) <= 1) following += 1;
  }
  return following > secret.length / 2;
}

/**
 * Whether the connection is encrypted, with the certificate and the host name
 * checked, once the code has written the strict mode out (`withStrictSsl`):
 * the `sslmode=require` that Neon gives is.
 */
function isStrictlyEncrypted(url: string): boolean {
  const modes = new URL(withStrictSsl(url)).searchParams.getAll("sslmode");
  return modes.length > 0 && modes.every((mode) => mode === "verify-full");
}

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
    if (!isStrictlyEncrypted(value)) {
      problems.push(
        `${name} does not ask for an encrypted and checked connection: it must hold sslmode=require (as Neon gives it) or sslmode=verify-full`,
      );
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
    const { members } = readAuthConfig({ ...env, NODE_ENV: "production" });
    // Only once the members can be read: the name is looked for among them.
    const { problem } = readAdmin(env, members);
    if (problem !== undefined) problems.push(problem);
  } catch (error) {
    if (!(error instanceof AuthConfigError)) throw error;
    problems.push(...error.problems);
  }
  const secret = env[AUTH_ENV.secret] ?? "";
  if (secret.length >= MIN_SECRET_LENGTH && isPredictable(secret)) {
    problems.push(
      `${AUTH_ENV.secret} was not drawn at random: make one with "openssl rand -base64 32"`,
    );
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
  // Off Vercel, one server holds one pool: no pooler is expected.
  if (env.VERCEL_ENV && pooled !== undefined && !isPooledUrl(pooled.href)) {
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
