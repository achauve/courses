"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { SIGN_IN_PAGE } from "@/lib/auth/protocol";
import { useDeviceLock, useReadDeviceLock } from "@/lib/local-db/hooks";

/**
 * The application opens only on a device signed in whose session the server
 * has not refused (ticket #116, see `readDeviceLock`). Anything else shows
 * the sign-in page only: on opening, from a direct address or the installed
 * application, offline too, and as soon as the lock falls in another tab.
 *
 * The screens are static documents: their prerender has no local database,
 * and shows nothing here either. Until the database has answered, nothing
 * is shown, so that no content flashes before the sign-in page. The lock is
 * on this device only: it keeps the application closed, it does not encrypt
 * the local database.
 */
export function SignInGate({ children }: { children: ReactNode }) {
  const lock = useDeviceLock();
  const readLock = useReadDeviceLock();
  const router = useRouter();
  const locked = lock !== undefined && lock !== "open";
  useEffect(() => {
    if (!locked) return;
    // Next.js keeps a layout it left, with what it last read: coming back
    // after signing in again, that value is stale. The database decides.
    let current = true;
    void readLock().then((now) => {
      if (current && now !== "open") router.replace(SIGN_IN_PAGE);
    });
    return () => {
      current = false;
    };
  }, [locked, readLock, router]);
  return lock === "open" ? children : null;
}
