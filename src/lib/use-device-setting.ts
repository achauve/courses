"use client";

import { useCallback, useSyncExternalStore } from "react";

const PREFIX = "courses:";
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("storage", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", listener);
  };
}

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(PREFIX + key);
  } catch {
    return null;
  }
}

/**
 * A setting of this device only, never synced (« Masquer les articles
 * pris », the last store used…). Kept in local storage as text; `null`
 * until set. Read as `null` while the page is rendered on the server.
 */
export function useDeviceSetting(
  key: string,
): [string | null, (value: string | null) => void] {
  const value = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => null,
  );
  const setValue = useCallback(
    (next: string | null) => {
      try {
        if (next === null) window.localStorage.removeItem(PREFIX + key);
        else window.localStorage.setItem(PREFIX + key, next);
      } catch {
        // Without storage (private browsing), the setting is not kept.
      }
      for (const listener of listeners) listener();
    },
    [key],
  );
  return [value, setValue];
}
