import {
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudUpload,
  RefreshCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import type { SyncFailure, SyncStatus } from "@/lib/sync-status";
import { cn } from "@/lib/utils";

type SyncStatusDisplay = {
  /** Short label shown next to the icon in the sidebar. */
  label: string;
  /** Full sentence announced to screen readers. */
  announcement: string;
  /** What to expect of it, under the label in the sidebar. */
  detail?: string;
  icon: LucideIcon;
  tone: "neutral" | "warning" | "error";
};

const SYNC_STATUS_DISPLAY: Record<
  Exclude<SyncStatus, "locked">,
  SyncStatusDisplay
> = {
  synced: {
    label: "À jour",
    announcement: "Synchronisation : à jour",
    icon: CloudCheck,
    tone: "neutral",
  },
  syncing: {
    label: "Synchronisation…",
    announcement: "Synchronisation en cours",
    icon: RefreshCw,
    tone: "neutral",
  },
  offline: {
    label: "Hors ligne",
    announcement: "Hors ligne",
    icon: CloudOff,
    tone: "warning",
  },
  error: {
    label: "Synchronisation impossible",
    announcement: "Synchronisation impossible",
    icon: TriangleAlert,
    tone: "error",
  },
};

/**
 * Locked, the shell closes at once (`SignInGate`): this status is only met
 * the moment it does, and says nothing of its own.
 */
const DISPLAY_OF: Record<SyncStatus, SyncStatusDisplay> = {
  ...SYNC_STATUS_DISPLAY,
  locked: SYNC_STATUS_DISPLAY.syncing,
};

/** The server refuses this version of the application: only an update helps. */
const OUTDATED_DISPLAY: SyncStatusDisplay = {
  label: "Mise à jour requise",
  announcement:
    "Synchronisation impossible : l'application doit être mise à jour",
  icon: TriangleAlert,
  tone: "error",
};

/**
 * Changes saved on this device and not sent yet, while nothing else is wrong:
 * "up to date" would be untrue. Offline and error keep their own display,
 * which already says that changes are waiting.
 */
function pendingDisplay(count: number): SyncStatusDisplay {
  const changes = count === 1 ? "1 modification" : `${count} modifications`;
  return {
    label: `${changes} en attente`,
    announcement: `Synchronisation : ${changes} en attente d'envoi`,
    icon: CloudUpload,
    tone: "warning",
  };
}

/**
 * Everything is up to date but rows this version of the application cannot
 * read (ticket #219): there is nothing to do but to wait for an update.
 */
function unreadableDisplay(count: number): SyncStatusDisplay {
  const items = count === 1 ? "1 élément" : `${count} éléments`;
  const detail = `Une mise à jour de l’application devrait ${count === 1 ? "l’" : "les "}afficher.`;
  return {
    label: `À jour, sauf ${items}`,
    announcement: `Synchronisation : à jour, sauf ${items}. ${detail}`,
    detail,
    icon: CloudAlert,
    tone: "warning",
  };
}

type SyncStatusIndicatorProps = {
  status: SyncStatus;
  /** Why the server refuses, when the status is "error". */
  failure?: SyncFailure | null;
  /** Changes made on this device that the server does not have yet. */
  pendingCount?: number;
  /** Rows received that this version of the application cannot read. */
  unreadableCount?: number;
  /** `compact`: icon only (mobile header). `row`: icon and label (sidebar). */
  variant: "compact" | "row";
};

/**
 * Sync status, always shown at the same place: top right on mobile, foot of
 * the sidebar on desktop. A live region announces every status change.
 */
export function SyncStatusIndicator({
  status,
  failure = null,
  pendingCount = 0,
  unreadableCount = 0,
  variant,
}: SyncStatusIndicatorProps) {
  let display = DISPLAY_OF[status];
  if (status === "synced" && pendingCount > 0) {
    display = pendingDisplay(pendingCount);
  } else if (status === "synced" && unreadableCount > 0) {
    display = unreadableDisplay(unreadableCount);
  } else if (status === "error" && failure === "outdated") {
    display = OUTDATED_DISPLAY;
  }
  const { label, announcement, detail, icon: Icon, tone } = display;
  const icon = (
    <Icon
      aria-hidden="true"
      className={cn(
        "relative size-5 flex-none",
        status === "syncing" &&
          "animate-[spin_1.1s_linear_infinite] motion-reduce:animate-[spin_4s_linear_infinite]",
      )}
    />
  );

  if (variant === "compact") {
    return (
      <div
        role="status"
        data-sync-status={status}
        data-pending-changes={pendingCount}
        className={cn(
          "relative grid size-11 flex-none place-items-center text-muted-foreground before:absolute before:inset-1.5 before:rounded-full",
          tone === "warning" && "text-warning before:bg-warning-soft",
          tone === "error" && "text-destructive before:bg-destructive-soft",
        )}
      >
        {icon}
        <span className="sr-only">{announcement}</span>
      </div>
    );
  }

  return (
    <div
      role="status"
      data-sync-status={status}
      data-pending-changes={pendingCount}
      className={cn(
        "relative flex min-h-11 items-center gap-3 rounded-lg px-3 py-1 text-[0.8125rem]/4.5 font-semibold text-foreground",
        tone === "warning" && "text-warning",
        tone === "error" && "text-destructive",
      )}
    >
      <span
        className={cn("flex", tone === "neutral" && "text-muted-foreground")}
      >
        {icon}
      </span>
      {announcement === label ? (
        <span>{label}</span>
      ) : (
        <>
          <span aria-hidden="true">
            {label}
            {detail === undefined ? null : (
              <span className="block text-xs font-normal text-muted-foreground">
                {detail}
              </span>
            )}
          </span>
          <span className="sr-only">{announcement}</span>
        </>
      )}
    </div>
  );
}
