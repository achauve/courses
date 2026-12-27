/**
 * What sign-in keeps in Postgres. Times come from the caller, so that tests
 * can move the clock; every check that matters is one statement, so that two
 * requests at once cannot both use the same code.
 */
import type { ClientBase } from "pg";

import type { Device, DeviceBrowser, DeviceSystem } from "@/lib/auth/protocol";

import type { DeviceDescription } from "./device";

type Db = Pick<ClientBase, "query">;

/** Lock that serialises the requests for an email, to count them exactly. */
export const AUTH_REQUEST_LOCK = 4_930_919;

export interface StoredSession {
  id: string;
  memberId: string;
  createdAt: Date;
  lastSeenAt: Date;
  /** False for a session opened before ticket #220, until it is renewed. */
  isDescribed: boolean;
  /** Its member disconnected the device: it is over, and empties itself. */
  wipeRequested: boolean;
  /** Seconds before the call counted may go, 0 when it may. */
  retryAfter: number;
}

/** A call to count: which route, and how many of them a minute may hold. */
export interface CountedCall {
  route: "push" | "pull";
  perMinute: number;
}

const MINUTE_SECONDS = 60;

/**
 * An open session, or one whose device is still to be told to empty itself.
 * With a `call`, counts it in the same statement: two calls at once are never
 * counted as one. A minute starts with its first call and has a fixed length,
 * so what is refused does not make the wait any longer.
 */
export async function findSession(
  db: Db,
  tokenHash: string,
  now: Date,
  call?: CountedCall,
): Promise<StoredSession | null> {
  const { rows } = await db.query<{
    id: string;
    member_id: string;
    created_at: Date;
    last_seen_at: Date;
    device_browser: string | null;
    wipe_requested: boolean;
    minute_at?: Date;
    is_over?: boolean;
  }>(
    call === undefined
      ? `select id, member_id, created_at, last_seen_at, device_browser, wipe_requested
         from auth_sessions
         where token_hash = $1
           and (wipe_requested or (revoked_at is null and expires_at > $2))`
      : COUNTED_SESSION[call.route],
    call === undefined ? [tokenHash, now] : [tokenHash, now, call.perMinute],
  );
  const row = rows[0];
  return row === undefined
    ? null
    : {
        id: row.id,
        memberId: row.member_id,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        isDescribed: row.device_browser !== null,
        wipeRequested: row.wipe_requested,
        retryAfter:
          row.is_over === true
            ? secondsLeft(row.minute_at!, MINUTE_SECONDS, now)
            : 0,
      };
}

/**
 * Reads a session and counts a call of it. In the same minute, on both sides
 * since the clocks of two servers may differ: one more, never further than one
 * above the limit. Otherwise a new minute starts. Written out for each route:
 * no text of a query is built (`sql-text.test.ts`).
 */
const COUNTED_SESSION: Record<CountedCall["route"], string> = {
  push: `update auth_sessions
     set push_minute_at = case
           when push_minute_at > $2::timestamptz - interval '1 minute'
            and push_minute_at < $2::timestamptz + interval '1 minute'
           then push_minute_at else $2 end,
         push_count = case
           when push_minute_at > $2::timestamptz - interval '1 minute'
            and push_minute_at < $2::timestamptz + interval '1 minute'
           then least(push_count, $3::integer) + 1 else 1 end
     where token_hash = $1
       and (wipe_requested or (revoked_at is null and expires_at > $2))
     returning id, member_id, created_at, last_seen_at, device_browser,
               wipe_requested, push_minute_at as minute_at,
               push_count > $3::integer as is_over`,
  pull: `update auth_sessions
     set pull_minute_at = case
           when pull_minute_at > $2::timestamptz - interval '1 minute'
            and pull_minute_at < $2::timestamptz + interval '1 minute'
           then pull_minute_at else $2 end,
         pull_count = case
           when pull_minute_at > $2::timestamptz - interval '1 minute'
            and pull_minute_at < $2::timestamptz + interval '1 minute'
           then least(pull_count, $3::integer) + 1 else 1 end
     where token_hash = $1
       and (wipe_requested or (revoked_at is null and expires_at > $2))
     returning id, member_id, created_at, last_seen_at, device_browser,
               wipe_requested, pull_minute_at as minute_at,
               pull_count > $3::integer as is_over`,
};

/** Seconds before a window of `length` seconds is over: from 1 to `length`. */
function secondsLeft(start: Date, length: number, now: Date): number {
  const left = Math.ceil((start.getTime() - now.getTime()) / 1000) + length;
  return Math.min(length, Math.max(1, left));
}

/**
 * Notes that a session is in use, until when it holds and on what device, and
 * ends for good the sessions of the people no longer in the environment: one
 * statement for both, so that this costs a sync no query of its own. A row
 * that another request holds is left to the next renewal: two of them at once
 * never wait for each other.
 */
export async function renewSession(
  db: Db,
  input: {
    id: string;
    now: Date;
    expiresAt: Date;
    device: DeviceDescription;
    /** Every account of the environment. */
    memberIds: string[];
  },
): Promise<void> {
  await db.query(
    `with gone as (
       select id from auth_sessions
       where revoked_at is null and id <> $1 and member_id <> all($7::uuid[])
       for update skip locked
     ), ended as (
       update auth_sessions set revoked_at = $2
       where id in (select id from gone)
     )
     update auth_sessions
     set last_seen_at = $2, expires_at = $3, device_browser = $4,
         device_system = $5, device_installed = coalesce($6, device_installed)
     where id = $1 and revoked_at is null`,
    [
      input.id,
      input.now,
      input.expiresAt,
      input.device.browser,
      input.device.system,
      input.device.installed,
      input.memberIds,
    ],
  );
}

/** The open sessions of a member: the one of the request, then the latest. */
export async function listSessions(
  db: Db,
  owner: { memberId: string; tokenHash: string },
  now: Date,
): Promise<Device[]> {
  const { rows } = await db.query<{
    id: string;
    is_current: boolean;
    device_browser: DeviceBrowser | null;
    device_system: DeviceSystem | null;
    device_installed: boolean | null;
    created_at: Date;
    last_seen_at: Date;
  }>(
    `select id, token_hash = $2 as is_current, device_browser, device_system,
            device_installed, created_at, last_seen_at
     from auth_sessions
     where member_id = $1 and revoked_at is null and expires_at > $3
     order by is_current desc, last_seen_at desc, id`,
    [owner.memberId, owner.tokenHash, now],
  );
  return rows.map((row) => ({
    id: row.id,
    isCurrent: row.is_current,
    browser: row.device_browser ?? "unknown",
    system: row.device_system ?? "unknown",
    isInstalled: row.device_installed ?? false,
    connectedAt: row.created_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
  }));
}

/**
 * Disconnects one device of a member, or all of them without `id`; never the
 * one of the request. Gives the identifiers of those that were. The only
 * place that asks a device to empty itself.
 */
export async function disconnectSessions(
  db: Db,
  owner: { memberId: string; tokenHash: string },
  id: string | null,
  now: Date,
): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    `update auth_sessions set revoked_at = $3, wipe_requested = true
     where member_id = $1 and token_hash <> $2
       and revoked_at is null and expires_at > $3
       and ($4::uuid is null or id = $4)
     returning id`,
    [owner.memberId, owner.tokenHash, now, id],
  );
  return rows.map((row) => row.id);
}

/** Ends a session for good, by its identifier. */
export async function endSession(db: Db, id: string, now: Date): Promise<void> {
  await db.query(
    `update auth_sessions set revoked_at = $2
     where id = $1 and revoked_at is null`,
    [id, now],
  );
}

export async function createSession(
  db: Db,
  input: {
    id: string;
    memberId: string;
    tokenHash: string;
    now: Date;
    expiresAt: Date;
    device: DeviceDescription;
  },
): Promise<void> {
  await db.query(
    `insert into auth_sessions
       (id, member_id, token_hash, created_at, last_seen_at, expires_at,
        device_browser, device_system, device_installed)
     values ($1, $2, $3, $4, $4, $5, $6, $7, $8)`,
    [
      input.id,
      input.memberId,
      input.tokenHash,
      input.now,
      input.expiresAt,
      input.device.browser,
      input.device.system,
      input.device.installed,
    ],
  );
}

export async function revokeSession(
  db: Db,
  tokenHash: string,
  now: Date,
): Promise<void> {
  await db.query(
    `update auth_sessions set revoked_at = $2
     where token_hash = $1 and revoked_at is null`,
    [tokenHash, now],
  );
}

export interface PaceLimits {
  /** Between two requests for the same address from the same origin. */
  resendDelaySeconds: number;
  /** For one address from one origin. */
  perPairPerHour: number;
  perPairPerDay: number;
  /** For one address, from all origins together. */
  perAddressPerHour: number;
  perAddressPerDay: number;
  /** For all addresses, from one origin. */
  perOriginPerHour: number;
  /** Codes and links that open no session, from one origin. */
  failuresPerHour: number;
}

type RequestKind = "pair" | "address" | "origin";

const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

/**
 * Seconds to wait before this request may go, or 0. Counts every request,
 * for an allowed address or not, then records this one if it may go.
 * Must run in a transaction holding `AUTH_REQUEST_LOCK`.
 */
export async function takeRequestTurn(
  db: Db,
  keys: Record<RequestKind, string>,
  now: Date,
  limits: PaceLimits,
): Promise<number> {
  const { rows } = await db.query<{
    kind: RequestKind;
    count: string;
    oldest: Date | null;
    latest: Date;
    day_count: string;
    day_oldest: Date;
  }>(
    `select kind,
            count(*) filter (where requested_at > $4) as count,
            min(requested_at) filter (where requested_at > $4) as oldest,
            max(requested_at) as latest,
            count(*) as day_count,
            min(requested_at) as day_oldest
     from auth_requests
     where requested_at > $5
       and ((kind = 'pair' and key_hash = $1)
         or (kind = 'address' and key_hash = $2)
         or (kind = 'origin' and key_hash = $3))
     group by kind`,
    [
      keys.pair,
      keys.address,
      keys.origin,
      new Date(now.getTime() - HOUR_MS),
      new Date(now.getTime() - DAY_MS),
    ],
  );
  const waits: number[] = [];
  const waitUntil = (time: Date, delay: number) => {
    const end = time.getTime() + delay;
    if (end > now.getTime()) {
      waits.push(Math.max(1, Math.ceil((end - now.getTime()) / 1000)));
    }
  };
  const perHour: Record<RequestKind, number> = {
    pair: limits.perPairPerHour,
    address: limits.perAddressPerHour,
    origin: limits.perOriginPerHour,
  };
  const perDay: Record<RequestKind, number> = {
    pair: limits.perPairPerDay,
    address: limits.perAddressPerDay,
    origin: Infinity,
  };
  for (const row of rows) {
    if (row.kind === "pair") {
      waitUntil(row.latest, limits.resendDelaySeconds * 1000);
    }
    if (row.oldest !== null && Number(row.count) >= perHour[row.kind]) {
      waitUntil(row.oldest, HOUR_MS);
    }
    if (Number(row.day_count) >= perDay[row.kind]) {
      waitUntil(row.day_oldest, DAY_MS);
    }
  }
  if (waits.length > 0) return Math.max(...waits);

  await db.query(
    `insert into auth_requests (kind, key_hash, requested_at)
     values ('pair', $1, $4), ('address', $2, $4), ('origin', $3, $4)`,
    [keys.pair, keys.address, keys.origin, now],
  );
  return 0;
}

/**
 * Seconds before an origin may try a code or a link again, or 0. Exact when
 * the transaction holds `AUTH_REQUEST_LOCK` and records the failure itself.
 */
export async function failureWait(
  db: Db,
  origin: string,
  now: Date,
  perHour: number,
): Promise<number> {
  const { rows } = await db.query<{ count: string; oldest: Date | null }>(
    `select count(*) as count, min(requested_at) as oldest
     from auth_requests
     where kind = 'failure' and key_hash = $1 and requested_at > $2`,
    [origin, new Date(now.getTime() - HOUR_MS)],
  );
  const { count, oldest } = rows[0]!;
  return oldest === null || Number(count) < perHour
    ? 0
    : secondsLeft(oldest, HOUR_MS / 1000, now);
}

export async function recordFailure(
  db: Db,
  origin: string,
  now: Date,
): Promise<void> {
  await db.query(
    `insert into auth_requests (kind, key_hash, requested_at)
     values ('failure', $1, $2)`,
    [origin, now],
  );
}

/**
 * Forgets what no longer counts: requests, challenges, ended sessions. One
 * whose device is still to empty itself is kept until it would have expired:
 * it is all that tells the device.
 */
export async function forgetOldRecords(db: Db, now: Date): Promise<void> {
  const dayAgo = new Date(now.getTime() - DAY_MS);
  await db.query(`delete from auth_requests where requested_at < $1`, [dayAgo]);
  await db.query(`delete from auth_challenges where expires_at < $1`, [dayAgo]);
  await db.query(
    `delete from auth_sessions
     where expires_at < $1 or (revoked_at < $1 and not wipe_requested)`,
    [dayAgo],
  );
}

export async function createChallenge(
  db: Db,
  input: {
    id: string;
    /** None for an address without account (ticket #114). */
    memberId: string | null;
    linkHash: string;
    codeHash: string;
    attempts: number;
    now: Date;
    expiresAt: Date;
  },
): Promise<void> {
  // The previous emails stay valid until they expire: otherwise anyone who
  // knows the address could void the code its owner is typing, every minute.
  // How many codes can be tried is bounded by the pace of requests.
  await db.query(
    `insert into auth_challenges
       (id, member_id, link_hash, code_hash, attempts_left, created_at, expires_at)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      input.id,
      input.memberId,
      input.linkHash,
      input.codeHash,
      input.attempts,
      input.now,
      input.expiresAt,
    ],
  );
}

/**
 * Spends one try of the code of a challenge still open, and gives what is
 * needed to check it. Null: no such challenge, used, expired or out of tries.
 */
export async function spendCodeAttempt(
  db: Db,
  id: string,
  now: Date,
): Promise<{
  memberId: string | null;
  codeHash: string;
  attemptsLeft: number;
} | null> {
  const { rows } = await db.query<{
    member_id: string | null;
    code_hash: string;
    attempts_left: number;
  }>(
    `update auth_challenges set attempts_left = attempts_left - 1
     where id = $1 and consumed_at is null and expires_at > $2
       and attempts_left > 0
     returning member_id, code_hash, attempts_left`,
    [id, now],
  );
  const row = rows[0];
  return row === undefined
    ? null
    : {
        memberId: row.member_id,
        codeHash: row.code_hash,
        attemptsLeft: row.attempts_left,
      };
}

/**
 * Marks a challenge used, and gives its member. Null when it was already,
 * no longer holds, or has no member (an address without account): never a
 * session then.
 */
export async function consumeChallenge(
  db: Db,
  where: { id: string } | { linkHash: string },
  now: Date,
): Promise<string | null> {
  const [column, value] =
    "id" in where ? ["id", where.id] : ["link_hash", where.linkHash];
  const { rows } = await db.query<{ member_id: string | null }>(
    `update auth_challenges set consumed_at = $2
     where ${column} = $1 and consumed_at is null and expires_at > $2
     returning member_id`,
    [value, now],
  );
  return rows[0]?.member_id ?? null;
}
