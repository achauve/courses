"use client";

import { useRef, useState } from "react";

import { useDeviceSetting } from "@/lib/local-db/hooks";

import { parseKeys } from "./use-shopping-order";

/**
 * Key of the device setting: the stores folded by hand (`sectionKey`), as a
 * JSON list. Kept until they are unfolded, never synced: each phone keeps its
 * own (ticket #276).
 */
export const FOLDED_STORES = "shopping.folded-stores";

/**
 * The stores folded into one line on the shopping list (ticket #276). A
 * gesture counts at once, before the setting is written.
 */
export function useFoldedStores(onFailed: () => void) {
  const [setting, setSetting] = useDeviceSetting(FOLDED_STORES);
  const [changed, setChanged] = useState<ReadonlySet<string> | null>(null);
  // An « Annuler » runs from an older render: it starts from the last gesture.
  const last = useRef<ReadonlySet<string> | null>(null);

  /** Folds or unfolds these stores; the others stay as they are. */
  const fold = (keys: readonly string[], on: boolean) => {
    const before = last.current ?? parseKeys(setting);
    const next = new Set(before);
    for (const key of keys) {
      if (on) next.add(key);
      else next.delete(key);
    }
    // Most gestures change nothing here: nothing is written then.
    if (next.size === before.size) return;
    last.current = next;
    setChanged(next);
    setSetting(next.size === 0 ? null : JSON.stringify([...next])).catch(
      onFailed,
    );
  };

  return {
    folded: changed ?? parseKeys(setting),
    fold,
    /** False while the setting is read, so nothing flashes. */
    ready: setting !== undefined,
  };
}
