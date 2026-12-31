/**
 * Configuration of sign-in, read from the environment at every request: the
 * members of the household, the secret, and how emails leave. Nothing of
 * it is in the repository; `.env.example` lists the names with fake values.
 */
import { randomBytes } from "node:crypto";

import { emailSchema } from "@/lib/auth/protocol";

import { memberIdHash } from "./tokens";

/** A member of the household: one of the allowed addresses. */
export interface Member {
  /** Identifier of the account, computed from its address (`memberId`). */
  id: string;
  /** Normalised address: trimmed, lower case. */
  email: string;
  /** First name shown in the application and in conflict mentions. */
  displayName: string;
}

export type MailTransportConfig =
  | { kind: "resend"; apiKey: string; from: string }
  | { kind: "capture"; outbox: string };

export interface AuthConfig {
  members: Member[];
  /** The member told of every new sign-in (`AUTH_ADMIN`); null: nobody. */
  admin: Member | null;
  /** Key of the hashes of codes, addresses, origins and accounts. */
  secret: string;
  /** Origin the link of the email points to; null: the origin of the request. */
  appUrl: string | null;
  transport: MailTransportConfig;
}

/**
 * Bounds of `AUTH_MEMBERS`, for safety rather than for the family: far above
 * a household, low enough that a wrong value cannot weigh on every request.
 */
export const MAX_MEMBERS = 50;
export const MAX_NAME_LENGTH = 60;

/**
 * The variables of the members before ticket #135, one pair per number. They
 * are no longer read; the production build names them so that they get
 * deleted.
 */
export const LEGACY_MEMBER_VARIABLE = /^AUTH_MEMBER_.+_(EMAIL|NAME)$/;

/** Names of the environment variables, as `.env.example` documents them. */
export const AUTH_ENV = {
  members: "AUTH_MEMBERS",
  admin: "AUTH_ADMIN",
  secret: "AUTH_SECRET",
  appUrl: "APP_URL",
  transport: "AUTH_MAIL_TRANSPORT",
  outbox: "AUTH_MAIL_OUTBOX",
  resendApiKey: "RESEND_API_KEY",
  from: "AUTH_MAIL_FROM",
} as const;

export const DEFAULT_OUTBOX = ".mail-outbox";
export const MIN_SECRET_LENGTH = 32;

/** The configuration is incomplete: the names of what is missing, no value. */
export class AuthConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Sign-in is not configured: ${problems.join("; ")}`);
    this.name = "AuthConfigError";
  }
}

/** Trimmed, lower case: how addresses are compared. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Identifier of the account of an address: the one place where it is
 * computed. A hash of the normalised address keyed with `AUTH_SECRET`
 * (decision of the client, ticket #135; `memberIdHash`): the same person keeps
 * the same account whatever the order of `AUTH_MEMBERS`, two addresses never
 * share one, and nothing unkeyed of an address is ever stored or sent to the
 * devices. Changing the secret gives everyone a new account: each device then
 * asks for a code once, and loses nothing.
 */
export function memberId(email: string, secret: string): string {
  return memberIdHash(secret, normalizeEmail(email));
}

type Env = Record<string, string | undefined>;

const isProduction = (env: Env) => env.NODE_ENV === "production";

// Outside production, a secret drawn once per process when none is given:
// codes then hold until the server restarts, which is enough to try it.
const holder = globalThis as { coursesAuthSecret?: string };

function readSecret(env: Env, problems: string[]): string {
  const secret = env[AUTH_ENV.secret];
  if (secret !== undefined && secret !== "") {
    if (secret.length < MIN_SECRET_LENGTH) {
      problems.push(
        `${AUTH_ENV.secret} must hold at least ${MIN_SECRET_LENGTH} characters`,
      );
    }
    return secret;
  }
  if (isProduction(env)) {
    problems.push(`${AUTH_ENV.secret} is missing`);
    return "";
  }
  holder.coursesAuthSecret ??= randomBytes(32).toString("base64url");
  return holder.coursesAuthSecret;
}

/**
 * The keys of a JSON object, as they are written, in order: `JSON.parse`
 * keeps the last of two equal keys without a word, and an address given twice
 * must be refused, not silently dropped. Called on a text that parsed into an
 * object.
 */
export function objectKeysOf(text: string): string[] {
  const keys: string[] = [];
  let depth = 0;
  let index = 0;
  while (index < text.length) {
    const char = text[index]!;
    if (char === '"') {
      let end = index + 1;
      while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      if (depth === 1) {
        let next = end + 1;
        while (/\s/.test(text[next] ?? "")) next += 1;
        if (text[next] === ":") {
          keys.push(JSON.parse(text.slice(index, end + 1)) as string);
        }
      }
      index = end + 1;
      continue;
    }
    if (char === "{" || char === "[") depth += 1;
    if (char === "}" || char === "]") depth -= 1;
    index += 1;
  }
  return keys;
}

/**
 * `AUTH_MEMBERS`: a JSON object, address to first name. A problem names an
 * entry by its position and never quotes a value, nor the message of
 * `JSON.parse`, which copies a piece of the text.
 */
function readMembers(env: Env, secret: string, problems: string[]): Member[] {
  const name = AUTH_ENV.members;
  const text = env[name]?.trim() ?? "";
  if (text === "") {
    const legacy = Object.keys(env).some((variable) =>
      LEGACY_MEMBER_VARIABLE.test(variable),
    );
    problems.push(
      legacy
        ? `${name} is missing (the AUTH_MEMBER_<n>_EMAIL and _NAME variables are no longer read)`
        : `${name} is missing`,
    );
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    problems.push(`${name} is not valid JSON`);
    return [];
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    problems.push(`${name} must be a JSON object: { "address": "first name" }`);
    return [];
  }
  const values = parsed as Record<string, unknown>;
  const keys = objectKeysOf(text);
  if (keys.length === 0) {
    problems.push(`${name} holds no member`);
    return [];
  }
  if (keys.length > MAX_MEMBERS) {
    problems.push(`${name} holds more than ${MAX_MEMBERS} members`);
    return [];
  }

  const members: Member[] = [];
  const positions = new Map<string, number>();
  keys.forEach((key, index) => {
    const position = index + 1;
    const email = normalizeEmail(key);
    const first = positions.get(email);
    if (first !== undefined) {
      problems.push(`${name}, entries ${first} and ${position}: same address`);
      return;
    }
    positions.set(email, position);
    if (!emailSchema.safeParse(email).success) {
      problems.push(`${name}, entry ${position}: not an email address`);
      return;
    }
    const value = values[key];
    if (typeof value !== "string") {
      problems.push(`${name}, entry ${position}: the first name is not a text`);
      return;
    }
    const displayName = value.trim();
    if (displayName === "") {
      problems.push(`${name}, entry ${position}: the first name is empty`);
      return;
    }
    if (displayName.length > MAX_NAME_LENGTH) {
      problems.push(
        `${name}, entry ${position}: the first name is longer than ${MAX_NAME_LENGTH} characters`,
      );
      return;
    }
    members.push({ id: memberId(email, secret), email, displayName });
  });
  return members;
}

/**
 * `AUTH_ADMIN`: the first name of a member, as `AUTH_MEMBERS` writes it. It
 * must name one member and one only; `problem` says so without quoting it.
 */
export function readAdmin(
  env: Env,
  members: Member[],
): { admin: Member | null; problem?: string } {
  const wanted = env[AUTH_ENV.admin]?.trim().normalize("NFC") ?? "";
  if (wanted === "") return { admin: null };
  const named = members.filter(
    ({ displayName }) => displayName.normalize("NFC") === wanted,
  );
  if (named.length === 1) return { admin: named[0]! };
  return {
    admin: null,
    problem:
      named.length === 0
        ? `${AUTH_ENV.admin} is not the first name of a member of ${AUTH_ENV.members}`
        : `${AUTH_ENV.admin} is the first name of several members of ${AUTH_ENV.members}`,
  };
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** Whether the host of a URL is this machine, by its names. */
export const isLocalHost = (hostname: string) => LOCAL_HOSTS.has(hostname);

/** `APP_URL` when it is on this machine: null for any other, or none. */
function localAppUrl(env: Env): URL | null {
  if (env.VERCEL_ENV) return null;
  try {
    const url = new URL(env[AUTH_ENV.appUrl] ?? "");
    return isLocalHost(url.hostname) ? url : null;
  } catch {
    return null;
  }
}

/** A production build serving this machine only: the end-to-end tests. */
const servesThisMachineOnly = (env: Env) => localAppUrl(env) !== null;

/**
 * The same, over plain HTTP: `pnpm start` and the end-to-end tests, where a
 * browser refuses a Secure cookie. `APP_URL` says it, never a request; without
 * it, or with one that cannot be read, it is not the case. A production build
 * then answers this machine only (`refuseForeignRequest`).
 */
export function servesPlainHttpHere(env: Env): boolean {
  return localAppUrl(env)?.protocol === "http:";
}

function readTransport(env: Env, problems: string[]): MailTransportConfig {
  const kind =
    env[AUTH_ENV.transport] || (isProduction(env) ? "resend" : "capture");
  if (kind === "capture") {
    // A production build keeps its emails to itself only on this machine:
    // anywhere else, codes and links written to disk would never arrive.
    if (isProduction(env) && !servesThisMachineOnly(env)) {
      problems.push(
        `${AUTH_ENV.transport}=capture is refused in production, but for an ${AUTH_ENV.appUrl} on this machine`,
      );
    }
    return { kind, outbox: env[AUTH_ENV.outbox] || DEFAULT_OUTBOX };
  }
  if (kind !== "resend") {
    problems.push(`${AUTH_ENV.transport} must be "resend" or "capture"`);
    return { kind: "capture", outbox: DEFAULT_OUTBOX };
  }
  const apiKey = env[AUTH_ENV.resendApiKey] ?? "";
  const from = env[AUTH_ENV.from] ?? "";
  if (apiKey === "") problems.push(`${AUTH_ENV.resendApiKey} is missing`);
  if (from === "") problems.push(`${AUTH_ENV.from} is missing`);
  return { kind, apiKey, from };
}

function readAppUrl(
  env: Env,
  transport: MailTransportConfig,
  problems: string[],
): string | null {
  const value = env[AUTH_ENV.appUrl] ?? "";
  if (value === "") {
    // A link built from the Host header of the request could point anywhere:
    // only emails that never leave a development server may do without.
    if (transport.kind === "resend" || isProduction(env)) {
      problems.push(`${AUTH_ENV.appUrl} is missing`);
    }
    return null;
  }
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" &&
      isProduction(env) &&
      transport.kind === "resend"
    ) {
      problems.push(`${AUTH_ENV.appUrl} must use https`);
    }
    return url.origin;
  } catch {
    problems.push(`${AUTH_ENV.appUrl} is not a URL`);
    return null;
  }
}

/** Reads and checks the configuration, or throws `AuthConfigError`. */
export function readAuthConfig(env: Env = process.env): AuthConfig {
  const problems: string[] = [];
  const secret = readSecret(env, problems);
  const members = readMembers(env, secret, problems);
  const transport = readTransport(env, problems);
  const appUrl = readAppUrl(env, transport, problems);
  if (problems.length > 0) throw new AuthConfigError(problems);
  // A wrong AUTH_ADMIN stops a deployment (`production-env.ts`), never a
  // sign-in: it only decides who else gets an email.
  const { admin } = readAdmin(env, members);
  return { members, admin, secret, appUrl, transport };
}

/**
 * The members alone, for the guard: their accounts need the secret, nothing
 * else. A wrong entry leaves the others signed in. A missing or short secret,
 * or a variable that gives no member at all (missing, not JSON, no valid
 * entry), throws `AuthConfigError`: the service is unavailable, which opens
 * nothing and never locks a device, rather than every session refused, which
 * would lock them all.
 */
export function readMembersOnly(env: Env = process.env): Member[] {
  const problems: string[] = [];
  const secret = readSecret(env, problems);
  if (problems.length > 0) throw new AuthConfigError(problems);
  const members = readMembers(env, secret, problems);
  if (members.length === 0) throw new AuthConfigError(problems);
  return members;
}

export function findMemberByEmail(
  config: Pick<AuthConfig, "members">,
  email: string,
): Member | undefined {
  const wanted = normalizeEmail(email);
  return config.members.find((member) => member.email === wanted);
}
