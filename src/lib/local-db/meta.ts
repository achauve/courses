/**
 * What the device remembers about synchronisation between two sessions:
 * its identifier and how far it has read the changes of the server.
 */
import type { CivilDate } from "@/lib/model/dates";
import { newId } from "@/lib/model/ids";
import type { RowRef, UnreadableRow } from "@/lib/sync/protocol";

import type { LocalDb } from "./db";
import { forgetHouseholdData } from "./shared-reads";

export interface MetaEntry {
  key: string;
  value: unknown;
}

const CURSOR = "cursor";
/**
 * Where a pull that reads everything again has got to (see `readPullFrom`).
 * Absent outside such a reading.
 */
export const REREAD_FROM = "rereadFrom";
const DEVICE_ID = "deviceId";
const MEMBERS = "members";

/**
 * Highest `serverVersion` received by a pull; 0 before the first one. The
 * next pull asks for what is above it.
 */
export async function readCursor(db: LocalDb): Promise<number> {
  const entry = await db.meta.get(CURSOR);
  return typeof entry?.value === "number" ? entry.value : 0;
}

/**
 * Where the next pull starts: the cursor, or, while the device reads again
 * what an older version of the application left out of its pulls, how far
 * that reading has got. The cursor itself does not go back meanwhile: it is
 * what the gestures say the device knows (`knownVersion`).
 */
export async function readPullFrom(db: LocalDb): Promise<number> {
  const entry = await db.meta.get(REREAD_FROM);
  return typeof entry?.value === "number" ? entry.value : readCursor(db);
}

/**
 * Notes how far a reading again has got after a page of `cursor`; it ends
 * with the last page.
 */
export async function advanceRereading(
  db: LocalDb,
  cursor: number,
  hasMore: boolean,
): Promise<void> {
  if ((await db.meta.get(REREAD_FROM)) === undefined) return;
  if (hasMore) await db.meta.put({ key: REREAD_FROM, value: cursor });
  else await db.meta.delete(REREAD_FROM);
}

const UNREADABLE_ROWS = "unreadableRows";

/**
 * The rows received that this version could not read (ticket #219), at the
 * last version received. The device keeps the last version it could read of
 * each, or none.
 */
export async function readUnreadableRows(
  db: LocalDb,
): Promise<UnreadableRow[]> {
  const entry = await db.meta.get(UNREADABLE_ROWS);
  return Array.isArray(entry?.value) ? (entry.value as UnreadableRow[]) : [];
}

/**
 * Notes the rows of an answer that could not be read, and forgets those that
 * were at last, or that the server does not have. Returns those not noted
 * yet at this version. Call it inside the transaction that stores the answer.
 */
export async function noteUnreadableRows(
  db: LocalDb,
  unreadable: UnreadableRow[],
  settled: RowRef[],
): Promise<UnreadableRow[]> {
  const noted = await readUnreadableRows(db);
  if (noted.length === 0 && unreadable.length === 0) return [];
  const keyOf = ({ table, id }: RowRef) => `${table} ${id}`;
  const rows = new Map(noted.map((row) => [keyOf(row), row]));
  for (const row of settled) rows.delete(keyOf(row));
  const fresh = unreadable.filter(
    (row) => (rows.get(keyOf(row))?.version ?? 0) < row.version,
  );
  for (const row of fresh) rows.set(keyOf(row), row);
  if (rows.size === 0) await db.meta.delete(UNREADABLE_ROWS);
  else await db.meta.put({ key: UNREADABLE_ROWS, value: [...rows.values()] });
  return fresh;
}

/**
 * Makes the next pull start again from the oldest row that could not be
 * read: the application may have been updated since. The cursor does not go
 * back (`readPullFrom`).
 *
 * A row noted without its identifier is forgotten here: nothing could tell
 * that it was read since. That pull notes it again if it is still there.
 */
export async function rereadUnreadableRows(db: LocalDb): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await refuseIfLocked(db);
    const rows = await readUnreadableRows(db);
    if (rows.length === 0) return;
    const oldest = Math.min(...rows.map(({ version }) => version)) - 1;
    const value = Math.min(oldest, await readPullFrom(db));
    await db.meta.put({ key: REREAD_FROM, value });
    const known = rows.filter(({ id }) => id !== "");
    await db.meta.put({ key: UNREADABLE_ROWS, value: known });
  });
}

/** Moves the cursor forward. It never goes back. */
export async function advanceCursor(
  db: LocalDb,
  cursor: number,
): Promise<void> {
  if (cursor > (await readCursor(db))) {
    await db.meta.put({ key: CURSOR, value: cursor });
  }
}

/**
 * Identifier of this installation of the application, created on first use.
 * The server uses it to tell the writes of this device from the others: a
 * device is never in conflict with itself.
 */
export function readDeviceId(db: LocalDb): Promise<string> {
  return db.transaction("rw", db.meta, async () => {
    // A sync that began before the device locked creates no identifier
    // after it.
    await refuseIfLocked(db);
    const entry = await db.meta.get(DEVICE_ID);
    if (typeof entry?.value === "string") return entry.value;
    const deviceId = newId();
    await db.meta.put({ key: DEVICE_ID, value: deviceId });
    return deviceId;
  });
}

/**
 * The identifier of this device when it has one, `null` before. Unlike
 * `readDeviceId` it never creates it and writes nothing: it is read to name
 * the device in Sentry (ticket #204), not to sync.
 */
export async function peekDeviceId(db: LocalDb): Promise<string | null> {
  const entry = await db.meta.get(DEVICE_ID);
  return typeof entry?.value === "string" ? entry.value : null;
}

/**
 * Names of the people who sync, by account: what a conflict mention shows
 * instead of an identifier. Empty until the first pull.
 */
export async function readMemberNames(
  db: LocalDb,
): Promise<Record<string, string>> {
  const entry = await db.meta.get(MEMBERS);
  return entry?.value !== null && typeof entry?.value === "object"
    ? (entry.value as Record<string, string>)
    : {};
}

/** Adds or renames people; a name once known is never forgotten. */
export async function storeMembers(
  db: LocalDb,
  members: { id: string; displayName: string }[],
): Promise<void> {
  if (members.length === 0) return;
  const names = { ...(await readMemberNames(db)) };
  let changed = false;
  for (const { id, displayName } of members) {
    if (names[id] !== displayName) {
      names[id] = displayName;
      changed = true;
    }
  }
  if (changed) await db.meta.put({ key: MEMBERS, value: names });
}

const ACCOUNT = "account";
const SIGNED_OUT = "signedOut";
const SESSION_REFUSED = "sessionRefused";
/** When this device last signed in: tells a sign-in from the next one. */
const SIGNED_IN_AT = "signedInAt";

/**
 * Who signed in on this device, as the server named them. The session itself
 * is an HttpOnly cookie that the page cannot read: this is what the screens
 * know of it, offline too. Signing out erases it with everything else.
 */
export interface Account {
  email: string;
  displayName: string;
  /** Always true since signing out erases the account; kept for old rows. */
  signedIn: boolean;
}

function isAccount(value: unknown): value is Account {
  if (value === null || typeof value !== "object") return false;
  const { email, displayName, signedIn } = value as Record<string, unknown>;
  return (
    typeof email === "string" &&
    typeof displayName === "string" &&
    typeof signedIn === "boolean"
  );
}

/** The account of this device, or null before the first sign-in. */
export async function readAccount(db: LocalDb): Promise<Account | null> {
  const entry = await db.meta.get(ACCOUNT);
  return isAccount(entry?.value) ? entry.value : null;
}

/**
 * Signed in: the account is stored, and the device is neither signed out
 * nor refused any more, so it opens, and writes and syncs again.
 */
export async function storeAccount(
  db: LocalDb,
  account: Account,
  now: Date = new Date(),
): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await db.meta.put({ key: ACCOUNT, value: account });
    await db.meta.put({ key: SIGNED_IN_AT, value: now.toISOString() });
    await db.meta.delete(SIGNED_OUT);
    await db.meta.delete(SESSION_REFUSED);
  });
}

/** When this device last signed in, or null (before #116, or never). */
export async function readSignedInAt(db: LocalDb): Promise<string | null> {
  const entry = await db.meta.get(SIGNED_IN_AT);
  return typeof entry?.value === "string" ? entry.value : null;
}

/**
 * Left by signing out, in the transaction that empties the device (see
 * ./purge): until the next sign-in, nothing may be written or synced.
 */
export interface SignedOut {
  /**
   * The server has not confirmed that the session is revoked: the cookie of
   * this device may still open it, and the sign-in screen asks again.
   */
  revocationPending: boolean;
  /**
   * Only when the device was disconnected from another one (ticket #220):
   * how many changes had not left, and are lost with the rest.
   */
  lostChanges?: number;
}

/** The mark of a device signed out, or null. */
export async function readSignedOut(db: LocalDb): Promise<SignedOut | null> {
  const entry = await db.meta.get(SIGNED_OUT);
  const value = entry?.value as Partial<SignedOut> | undefined;
  if (typeof value?.revocationPending !== "boolean") return null;
  const { revocationPending, lostChanges } = value;
  return typeof lostChanges === "number"
    ? { revocationPending, lostChanges }
    : { revocationPending };
}

/**
 * Whether the application opens on this device (ticket #116):
 * - "open": signed in, and the server has not refused the session. Offline
 *   or with the server down, the device stays open;
 * - "neverSignedIn": no account on this device;
 * - "signedOut": signed out, and emptied (see ./purge);
 * - "sessionRefused": the server refused the session. The data and the
 *   queue stay, out of sight, until the next sign-in sends them.
 * Anything but "open" shows the sign-in page only, and refuses every write.
 */
export type DeviceLock =
  "open" | "neverSignedIn" | "signedOut" | "sessionRefused";

export async function readDeviceLock(db: LocalDb): Promise<DeviceLock> {
  const [account, signedOut, refused] = await db.meta.bulkGet([
    ACCOUNT,
    SIGNED_OUT,
    SESSION_REFUSED,
  ]);
  if (signedOut !== undefined) return "signedOut";
  if (!isAccount(account?.value)) return "neverSignedIn";
  if (refused !== undefined) return "sessionRefused";
  return "open";
}

/** A write refused because the device is locked, or locked meanwhile. */
export class DeviceLockedError extends Error {
  constructor(readonly lock: Exclude<DeviceLock, "open">) {
    super(`This device is locked (${lock}): nothing is written`);
    this.name = "DeviceLockedError";
  }
}

/**
 * Throws `DeviceLockedError` unless the device is open. Call it first,
 * inside a transaction that covers `db.meta`: a write then either passes
 * before the device locks or finds it locked.
 */
export async function refuseIfLocked(db: LocalDb): Promise<void> {
  const lock = await readDeviceLock(db);
  if (lock !== "open") throw new DeviceLockedError(lock);
}

/**
 * The server refused the session of this device: it locks, and nothing is
 * erased. Ignored when the device signed in again since `signedInAt` (a
 * request sent with the previous cookie answered after the new sign-in),
 * or when there is no account to refuse.
 */
export async function markSessionRefused(
  db: LocalDb,
  signedInAt: string | null,
  now: Date = new Date(),
): Promise<boolean> {
  const locked = await db.transaction("rw", db.meta, async () => {
    if ((await readDeviceLock(db)) !== "open") return false;
    if ((await readSignedInAt(db)) !== signedInAt) return false;
    await db.meta.put({
      key: SESSION_REFUSED,
      value: { at: now.toISOString() },
    });
    return true;
  });
  if (locked) forgetHouseholdData(db);
  return locked;
}

export async function markSignedOut(
  db: LocalDb,
  signedOut: SignedOut,
): Promise<void> {
  await db.meta.put({ key: SIGNED_OUT, value: signedOut });
}

/** The server revoked the session: nothing is left to ask it. */
export async function markSessionRevoked(db: LocalDb): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const signedOut = await readSignedOut(db);
    if (signedOut !== null) {
      await markSignedOut(db, { ...signedOut, revocationPending: false });
    }
  });
}

const SETTING = "setting:";

/**
 * A setting of this device, never synced (« Masquer les articles pris », the
 * last store used for an article…): `null` until set. It lives in the local
 * database, so it goes with everything else when the device is wiped.
 */
export async function readDeviceSetting(
  db: LocalDb,
  key: string,
): Promise<string | null> {
  const entry = await db.meta.get(SETTING + key);
  return typeof entry?.value === "string" ? entry.value : null;
}

/** Every setting of this device, by its key: what the screens read. */
export async function readDeviceSettings(
  db: LocalDb,
): Promise<ReadonlyMap<string, string>> {
  const entries = await db.meta.where("key").startsWith(SETTING).toArray();
  return new Map(
    entries.flatMap(({ key, value }) =>
      typeof value === "string" ? [[key.slice(SETTING.length), value]] : [],
    ),
  );
}

/**
 * Sets a setting of this device; `null` forgets it. Refused once the device
 * is locked (`DeviceLockedError`), like any other write.
 */
export async function storeDeviceSetting(
  db: LocalDb,
  key: string,
  value: string | null,
): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await refuseIfLocked(db);
    if (value === null) await db.meta.delete(SETTING + key);
    else await db.meta.put({ key: SETTING + key, value });
  });
}

const REGULAR_CHECKS = "regularChecks";

/**
 * The regular items ticked as missing at home and not added yet (ticket
 * #164), by id. Of this device only, never synced, and for the day they were
 * ticked: from the next one on, none.
 */
export async function readRegularChecks(
  db: LocalDb,
  day: CivilDate,
): Promise<string[]> {
  const value = (await db.meta.get(REGULAR_CHECKS))?.value as
    { day?: unknown; ids?: unknown } | null | undefined;
  if (value?.day !== day || !Array.isArray(value.ids)) return [];
  return value.ids.filter((id): id is string => typeof id === "string");
}

/** Ticks or unticks a regular item. Refused once the device is locked. */
export async function storeRegularCheck(
  db: LocalDb,
  day: CivilDate,
  id: string,
  checked: boolean,
): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    await refuseIfLocked(db);
    const ids = new Set(await readRegularChecks(db, day));
    if (checked) ids.add(id);
    else ids.delete(id);
    await db.meta.put({ key: REGULAR_CHECKS, value: { day, ids: [...ids] } });
  });
}

/** Call it inside the transaction that adds what was ticked. */
export async function forgetRegularChecks(db: LocalDb): Promise<void> {
  await db.meta.delete(REGULAR_CHECKS);
}
