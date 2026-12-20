"use client";

import type { ReactNode } from "react";

import { PwaNotices } from "@/components/pwa/pwa-notices";
import { useSyncState } from "@/lib/sync-status";

import { AccountLink } from "./account-link";
import { ConflictCounter } from "./conflict-counter";
import { SignInBanner } from "./sign-in-banner";
import { SyncStatusIndicator } from "./sync-status-indicator";

type PageHeaderProps = {
  title: string;
  description?: ReactNode;
  /** Buttons of the screen, shown at the right of the title on desktop. */
  actions?: ReactNode;
};

/**
 * Header of a screen: its title and, on mobile, the conflicts to sort and the
 * sync status at the top right (on desktop both sit at the foot of the
 * sidebar). Application notices (new version, installation) come right under
 * it.
 */
export function PageHeader({ title, description, actions }: PageHeaderProps) {
  const { status, failure, pendingCount, conflictCount } = useSyncState();

  return (
    <>
      <header className="flex items-start justify-between gap-3 lg:items-end">
        <div>
          <h1 className="font-display text-[1.625rem]/8 font-semibold tracking-tight lg:text-3xl">
            {title}
          </h1>
          {description ? (
            <div className="mt-0.5 text-sm text-muted-foreground lg:mt-1">
              {description}
            </div>
          ) : null}
        </div>
        {actions ? (
          <div className="hidden flex-none gap-2 lg:flex">{actions}</div>
        ) : null}
        <div className="-mr-1.5 flex flex-none lg:hidden">
          <ConflictCounter count={conflictCount} variant="compact" />
          <SyncStatusIndicator
            status={status}
            failure={failure}
            pendingCount={pendingCount}
            variant="compact"
          />
          <AccountLink variant="compact" />
        </div>
      </header>
      <SignInBanner />
      <PwaNotices />
    </>
  );
}
