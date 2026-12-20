/**
 * Configuration of sign-in, read from the environment at every request: the
 * two members of the household, the secret, and how emails leave. Nothing of
 * it is in the repository; `.env.example` lists the names with fake values.
 */
import { randomBytes } from "node:crypto";

import { deterministicId } from "@/lib/model/ids";

/** A member of the household: one of the two allowed addresses. */
export interface Member {
  /** Identifier of the account, stable while the slot number stays. */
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
  /** Key of the hashes of codes, addresses and origins. */
  secret: string;
  /** Origin the link of the email points to; null: the origin of the request. */
  appUrl: string | null;
  transport: MailTransportConfig;
}

export const MEMBER_SLOTS = ["1", "2"] as const;

/** Names of the environment variables, as `.env.example` documents them. */
export const AUTH_ENV = {
  memberEmail: (slot: string) => `AUTH_MEMBER_${slot}_EMAIL`,
  memberName: (slot: string) => `AUTH_MEMBER_${slot}_NAME`,
  secret: "AUTH_SECRET",
  appUrl: "APP_URL",
  transport: "AUTH_MAIL_TRANSPORT",
  outbox: "AUTH_MAIL_OUTBOX",
  resendApiKey: "RESEND_API_KEY",
  from: "AUTH_MAIL_FROM",
} as const;

export const DEFAULT_OUTBOX = ".mail-outbox";
const MIN_SECRET_LENGTH = 32;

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

/** Identifier of the member of a slot. */
export function memberId(slot: string): string {
  return deterministicId("member", slot);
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

function readMembers(env: Env, problems: string[]): Member[] {
  const members: Member[] = [];
  for (const slot of MEMBER_SLOTS) {
    const email = env[AUTH_ENV.memberEmail(slot)]?.trim() ?? "";
    const name = env[AUTH_ENV.memberName(slot)]?.trim() ?? "";
    if (email === "" && name === "") continue;
    if (!/^[^\s@]+@[^\s@]+$/.test(email)) {
      problems.push(`${AUTH_ENV.memberEmail(slot)} is not an email address`);
      continue;
    }
    if (name === "") {
      problems.push(`${AUTH_ENV.memberName(slot)} is missing`);
      continue;
    }
    members.push({
      id: memberId(slot),
      email: normalizeEmail(email),
      displayName: name,
    });
  }
  if (members.length === 0) {
    problems.push(
      `no member: set ${AUTH_ENV.memberEmail("1")} and ${AUTH_ENV.memberName("1")}`,
    );
  }
  const emails = members.map((member) => member.email);
  if (new Set(emails).size !== emails.length) {
    problems.push("the two members have the same address");
  }
  return members;
}

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** A production build serving this machine only: the end-to-end tests. */
function servesThisMachineOnly(env: Env): boolean {
  if (env.VERCEL_ENV) return false;
  try {
    return LOCAL_HOSTS.has(new URL(env[AUTH_ENV.appUrl] ?? "").hostname);
  } catch {
    return false;
  }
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
  const members = readMembers(env, problems);
  const secret = readSecret(env, problems);
  const transport = readTransport(env, problems);
  const appUrl = readAppUrl(env, transport, problems);
  if (problems.length > 0) throw new AuthConfigError(problems);
  return { members, secret, appUrl, transport };
}

/** The members alone, for the guard: a session needs nothing else. */
export function readMembersOnly(env: Env = process.env): Member[] {
  return readMembers(env, []);
}

export function findMemberByEmail(
  config: Pick<AuthConfig, "members">,
  email: string,
): Member | undefined {
  const wanted = normalizeEmail(email);
  return config.members.find((member) => member.email === wanted);
}
