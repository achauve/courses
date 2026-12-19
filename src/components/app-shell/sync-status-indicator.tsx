import {
  CloudCheck,
  CloudOff,
  RefreshCw,
  TriangleAlert,
  type LucideIcon,
} from "lucide-react";

import type { SyncStatus } from "@/lib/sync-status";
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
};

type SyncStatusIndicatorProps = {
  status: SyncStatus;
  /** `compact`: icon only (mobile header). `row`: icon and label (sidebar). */
  variant: "compact" | "row";
};

/**
 * Sync status, always shown at the same place: top right on mobile, foot of
 * the sidebar on desktop. A live region announces every status change.
 */
export function SyncStatusIndicator({
  status,
  variant,
}: SyncStatusIndicatorProps) {
  const { label, announcement, icon: Icon, tone } = SYNC_STATUS_DISPLAY[status];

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
      className={cn(
        "flex min-h-11 items-center gap-3 rounded-lg px-3 py-1 text-[0.8125rem]/4.5 font-semibold text-foreground",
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
    </div>
  );
}
