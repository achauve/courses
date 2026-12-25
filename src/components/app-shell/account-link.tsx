"use client";

import { UserRound } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { ICON_BUTTON } from "@/components/ui/styles";
import { SIGN_IN_PAGE } from "@/lib/auth/protocol";
import { useAccount } from "@/lib/local-db/hooks";
import { cn } from "@/lib/utils";

import { DEVICES_PATH } from "./navigation";

/**
 * The account of this device: its initial, or a silhouette before the first
 * sign-in. Leads to /connexion, which shows the account and how to sign out.
 */
export function AccountLink({ variant }: { variant: "compact" | "row" }) {
  const account = useAccount();
  const pathname = usePathname();
  const signedIn = account?.signedIn === true;
  const label = signedIn ? `Compte de ${account.displayName}` : "Se connecter";
  const mark = signedIn ? (
    <span
      aria-hidden="true"
      className="relative grid size-7 place-items-center rounded-full bg-accent text-[0.8125rem] font-semibold text-accent-foreground"
    >
      {account.displayName.slice(0, 1).toUpperCase()}
    </span>
  ) : (
    <UserRound aria-hidden="true" className="relative size-5" />
  );

  if (variant === "compact") {
    return (
      <Link href={SIGN_IN_PAGE} aria-label={label} className={ICON_BUTTON}>
        {mark}
      </Link>
    );
  }
  return (
    <Link
      href={SIGN_IN_PAGE}
      aria-label={label}
      aria-current={pathname === DEVICES_PATH ? "page" : undefined}
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-3 py-1 text-[0.8125rem]/4.5 font-semibold text-foreground hover:bg-muted aria-[current=page]:bg-accent aria-[current=page]:text-accent-foreground",
        !signedIn && "text-muted-foreground",
      )}
    >
      <span className="-ml-1 flex size-7 items-center justify-center">
        {mark}
      </span>
      {signedIn ? account.displayName : "Se connecter"}
    </Link>
  );
}
