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
