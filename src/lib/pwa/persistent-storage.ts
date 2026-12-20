/**
 * Asks the browser not to evict this site's storage (local database, caches,
 * service worker) under storage pressure. Browsers decide on their own, with
 * or without asking the user; Safari grants it to apps installed on the home
 * screen.
 *
 * @returns whether the storage is persistent after the request.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  const storage = navigator.storage as StorageManager | undefined;
  if (!storage?.persist) {
    return false;
  }

  try {
    if (await storage.persisted?.()) {
      return true;
    }
    return await storage.persist();
  } catch {
    // Some browsers reject in private browsing: storage is not persistent.
    return false;
  }
}
