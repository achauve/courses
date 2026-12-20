/**
 * What the device remembers about synchronisation between two sessions:
 * its identifier and how far it has read the changes of the server.
 */
import { newId } from "@/lib/model/ids";

import type { LocalDb } from "./db";

export interface MetaEntry {
  key: string;
  value: unknown;
}

const CURSOR = "cursor";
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
    const entry = await db.meta.get(DEVICE_ID);
    if (typeof entry?.value === "string") return entry.value;
    const deviceId = newId();
    await db.meta.put({ key: DEVICE_ID, value: deviceId });
    return deviceId;
  });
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

/**
 * Who signed in on this device, as the server named them. The session itself
 * is an HttpOnly cookie that the page cannot read: this is what the screens
 * know of it, offline too. Kept after signing out, to fill in the address.
 */
export interface Account {
  email: string;
  displayName: string;
  /** False once signed out on this device. */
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

export async function storeAccount(
  db: LocalDb,
  account: Account,
): Promise<void> {
  await db.meta.put({ key: ACCOUNT, value: account });
}

/** Signed out: the address and the name stay, to sign in again. */
export async function markSignedOut(db: LocalDb): Promise<void> {
  await db.transaction("rw", db.meta, async () => {
    const account = await readAccount(db);
    if (account !== null) {
      await db.meta.put({
        key: ACCOUNT,
        value: { ...account, signedIn: false },
      });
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

/** Sets a setting of this device; `null` forgets it. */
export async function storeDeviceSetting(
  db: LocalDb,
  key: string,
  value: string | null,
): Promise<void> {
  if (value === null) await db.meta.delete(SETTING + key);
  else await db.meta.put({ key: SETTING + key, value });
}
