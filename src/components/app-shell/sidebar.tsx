"use client";

import { Soup } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { ToBuyBadge } from "@/features/shopping/to-buy-badge";
import { APP_NAME } from "@/lib/app";
import { useSyncState } from "@/lib/sync-status";

import { AccountLink } from "./account-link";
import { ConflictCounter } from "./conflict-counter";
import {
  isActivePath,
  NAVIGATION_LABEL,
  navigationItems,
  SHOPPING_PATH,
} from "./navigation";
import { SyncStatusIndicator } from "./sync-status-indicator";

/** Main navigation on desktop: brand, four entries, sync status at the foot. */
export function Sidebar() {
  const pathname = usePathname();
  const { status, failure, pendingCount, unreadableCount, conflictCount } =
    useSyncState();

  return (
    <aside className="sticky top-0 hidden h-dvh w-60 flex-none flex-col gap-6 border-r border-border bg-card px-3 pt-5 pb-3 lg:flex">
      <Link
        href="/"
        className="flex min-h-11 items-center gap-2.5 rounded-lg px-2"
      >
        <span className="grid size-9 place-items-center rounded-lg bg-primary text-primary-foreground">
          <Soup aria-hidden="true" className="size-5" />
        </span>
        <span className="font-display text-lg/5 font-semibold tracking-[-0.01em]">
          {APP_NAME}
        </span>
      </Link>

      <nav aria-label={NAVIGATION_LABEL} className="flex flex-col gap-0.5">
        {navigationItems.map(({ href, label, icon: Icon }) => (
          <Link
            key={href}
            href={href}
            aria-current={isActivePath(pathname, href) ? "page" : undefined}
            className="group flex min-h-11 items-center gap-3 rounded-lg px-3 text-[0.9375rem] font-medium text-muted-foreground transition-colors duration-120 ease-standard hover:bg-muted hover:text-foreground aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-foreground"
          >
            <Icon
              aria-hidden="true"
              className="size-5 flex-none group-aria-[current=page]:text-primary"
            />
            {label}
            {href === SHOPPING_PATH ? <ToBuyBadge className="ml-auto" /> : null}
          </Link>
        ))}
      </nav>

      <div className="mt-auto flex flex-col gap-1 border-t border-border pt-3">
        <ConflictCounter count={conflictCount} variant="row" />
        <SyncStatusIndicator
          status={status}
          failure={failure}
          pendingCount={pendingCount}
          unreadableCount={unreadableCount}
          variant="row"
        />
        <AccountLink variant="row" />
      </div>
    </aside>
  );
}
