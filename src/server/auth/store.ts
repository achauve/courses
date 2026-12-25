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
}

/** An open session, or one whose device is still to be told to empty itself. */
export async function findSession(
  db: Db,
  tokenHash: string,
  now: Date,
): Promise<StoredSession | null> {
  const { rows } = await db.query<{
    id: string;
    member_id: string;
    created_at: Date;
    last_seen_at: Date;
    device_browser: string | null;
    wipe_requested: boolean;
  }>(
    `select id, member_id, created_at, last_seen_at, device_browser, wipe_requested
     from auth_sessions
     where token_hash = $1
       and (wipe_requested or (revoked_at is null and expires_at > $2))`,
    [tokenHash, now],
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
      };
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
  /** Between two requests for the same address. */
  resendDelaySeconds: number;
  perAddressPerHour: number;
  /** Bounds the codes that can be guessed: 3 tries for each email. */
  perAddressPerDay: number;
  perOriginPerHour: number;
}

/**
 * Seconds to wait before this request may go, or 0. Counts every request,
 * for an allowed address or not, then records this one if it may go.
 * Must run in a transaction holding `AUTH_REQUEST_LOCK`.
 */
export async function takeRequestTurn(
  db: Db,
  keys: { address: string; origin: string },
  now: Date,
  limits: PaceLimits,
): Promise<number> {
  const hourAgo = new Date(now.getTime() - 3_600_000);
  const dayAgo = new Date(now.getTime() - 86_400_000);
  const { rows } = await db.query<{
    kind: "address" | "origin";
    count: string;
    oldest: Date | null;
    latest: Date | null;
    day_count: string;
    day_oldest: Date | null;
  }>(
    `select kind,
            count(*) filter (where requested_at > $3) as count,
            min(requested_at) filter (where requested_at > $3) as oldest,
            max(requested_at) as latest,
            count(*) as day_count,
            min(requested_at) as day_oldest
     from auth_requests
     where requested_at > $4
       and ((kind = 'address' and key_hash = $1)
         or (kind = 'origin' and key_hash = $2))
     group by kind`,
    [keys.address, keys.origin, hourAgo, dayAgo],
  );
  const of = (kind: "address" | "origin") =>
    rows.find((row) => row.kind === kind);
  const secondsUntil = (time: Date) =>
    Math.max(1, Math.ceil((time.getTime() - now.getTime()) / 1000));
  const waits: number[] = [];

  const address = of("address");
  if (address?.latest) {
    const next = new Date(
      address.latest.getTime() + limits.resendDelaySeconds * 1000,
    );
    if (next > now) waits.push(secondsUntil(next));
  }
  for (const [kind, limit] of [
    ["address", limits.perAddressPerHour],
    ["origin", limits.perOriginPerHour],
  ] as const) {
    const row = of(kind);
    if (row?.oldest && Number(row.count) >= limit) {
      waits.push(secondsUntil(new Date(row.oldest.getTime() + 3_600_000)));
    }
  }
  if (
    address?.day_oldest &&
    Number(address.day_count) >= limits.perAddressPerDay
  ) {
    waits.push(
      secondsUntil(new Date(address.day_oldest.getTime() + 86_400_000)),
    );
  }
  if (waits.length > 0) return Math.max(...waits);

  await db.query(
    `insert into auth_requests (kind, key_hash, requested_at)
     values ('address', $1, $3), ('origin', $2, $3)`,
    [keys.address, keys.origin, now],
  );
  return 0;
}

/**
 * Forgets what no longer counts: requests, challenges, ended sessions. One
 * whose device is still to empty itself is kept until it would have expired:
 * it is all that tells the device.
 */
export async function forgetOldRecords(db: Db, now: Date): Promise<void> {
  const dayAgo = new Date(now.getTime() - 86_400_000);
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
