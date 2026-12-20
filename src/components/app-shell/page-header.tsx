"use client";

import { PwaNotices } from "@/components/pwa/pwa-notices";
import { useSyncState } from "@/lib/sync-status";

import { ConflictCounter } from "./conflict-counter";
import { SyncStatusIndicator } from "./sync-status-indicator";

type PageHeaderProps = {
  title: string;
  description?: string;
};

/**
 * Header of a screen: its title and, on mobile, the conflicts to sort and the
 * sync status at the top right (on desktop both sit at the foot of the
 * sidebar). Application
 * notices (new version, installation) come right under it.
 */
export function PageHeader({ title, description }: PageHeaderProps) {
  const { status, failure, pendingCount, conflictCount } = useSyncState();

  return (
    <>
      <header className="flex items-start justify-between gap-3 lg:items-end">
        <div>
          <h1 className="font-display text-[1.625rem]/8 font-semibold tracking-tight lg:text-3xl">
            {title}
          </h1>
          {description ? (
            <p className="mt-0.5 text-sm text-muted-foreground lg:mt-1">
              {description}
            </p>
          ) : null}
        </div>
        <div className="-mr-1.5 flex flex-none lg:hidden">
          <ConflictCounter count={conflictCount} variant="compact" />
          <SyncStatusIndicator
            status={status}
            failure={failure}
            pendingCount={pendingCount}
            variant="compact"
          />
        </div>
      </header>
      <PwaNotices />
    </>
  );
}
