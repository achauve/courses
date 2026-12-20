"use client";

import { useRouter } from "next/navigation";
import { useEffect, type ReactNode } from "react";

import { SIGN_IN_PAGE } from "@/lib/auth/protocol";
import { useReadSignedOut, useSignedOut } from "@/lib/local-db/hooks";

/**
 * Once signed out, the device shows nothing but the sign-in screen: in this
 * tab, in the others and in the installed application, which all follow the
 * local database.
 */
export function SignedOutRedirect({ children }: { children: ReactNode }) {
  const signedOut = useSignedOut();
  const readSignedOut = useReadSignedOut();
  const router = useRouter();
  const isSignedOut = signedOut !== null && signedOut !== undefined;
  useEffect(() => {
    if (!isSignedOut) return;
    // Next.js keeps a layout it left, with what it last read: coming back
    // after signing in again, that value is stale. The database decides.
    let current = true;
    void readSignedOut().then((now) => {
      if (current && now !== null) router.replace(SIGN_IN_PAGE);
    });
    return () => {
      current = false;
    };
  }, [isSignedOut, readSignedOut, router]);
  return isSignedOut ? null : children;
}
