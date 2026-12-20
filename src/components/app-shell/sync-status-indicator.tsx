import {
  CloudCheck,
  CloudOff,
  CloudUpload,
  KeyRound,
  RefreshCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import Link from "next/link";

import { SESSION_EXPIRED_PAGE } from "@/lib/auth/protocol";
import type { SyncFailure, SyncStatus } from "@/lib/sync-status";
import { cn } from "@/lib/utils";

type SyncStatusDisplay = {
  /** Short label shown next to the icon in the sidebar. */
  label: string;
  /** Full sentence announced to screen readers. */
  announcement: string;
  icon: LucideIcon;
  tone: "neutral" | "warning" | "error";
};

const SYNC_STATUS_DISPLAY: Record<SyncStatus, SyncStatusDisplay> = {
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
  // Not an error: changes are kept on the device, and signing in can wait.
  signedOut: {
    label: "Reconnexion requise",
    announcement: "Reconnexion requise pour synchroniser",
    icon: KeyRound,
    tone: "warning",
  },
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

type SyncStatusIndicatorProps = {
  status: SyncStatus;
  /** Why the server refuses, when the status is "error". */
  failure?: SyncFailure | null;
  /** Changes made on this device that the server does not have yet. */
  pendingCount?: number;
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
  variant,
}: SyncStatusIndicatorProps) {
  let display = SYNC_STATUS_DISPLAY[status];
  if (status === "synced" && pendingCount > 0) {
    display = pendingDisplay(pendingCount);
  } else if (status === "error" && failure === "outdated") {
    display = OUTDATED_DISPLAY;
  }
  const { label, announcement, icon: Icon, tone } = display;
  // Signing in again is what this state asks for: the indicator leads there.
  const signInLink =
    status === "signedOut" ? (
      <Link
        href={SESSION_EXPIRED_PAGE}
        aria-label="Se reconnecter"
        className="absolute inset-0 rounded-full"
      />
    ) : null;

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
        {signInLink}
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
          <span aria-hidden="true">{label}</span>
          <span className="sr-only">{announcement}</span>
        </>
      )}
      {signInLink}
    </div>
  );
}
