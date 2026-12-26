"use client";

import { useKeepSharedReads } from "@/lib/local-db/hooks";

/**
 * In the root layout, which is never left: the screens keep what they read
 * even while the sign-in page, outside the shell, is the one that shows.
 */
export function SharedReadsKeeper() {
  useKeepSharedReads();
  return null;
}
