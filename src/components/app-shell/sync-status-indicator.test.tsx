import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { SYNC_STATUSES, type SyncStatus } from "@/lib/sync-status";

import { SyncStatusIndicator } from "./sync-status-indicator";

const ANNOUNCEMENTS: Record<SyncStatus, string> = {
  synced: "Synchronisation : à jour",
  syncing: "Synchronisation en cours",
  offline: "Hors ligne",
  error: "Synchronisation impossible",
};

const LABELS: Record<SyncStatus, string> = {
  synced: "À jour",
  syncing: "Synchronisation…",
  offline: "Hors ligne",
  error: "Synchronisation impossible",
};

describe.each(["compact", "row"] as const)("%s variant", (variant) => {
  test.each(SYNC_STATUSES)(
    "announces the %s status in a live region",
    (status) => {
      render(<SyncStatusIndicator status={status} variant={variant} />);

      const indicator = screen.getByRole("status");

      expect(indicator).toHaveAttribute("data-sync-status", status);
      expect(indicator).toHaveTextContent(ANNOUNCEMENTS[status]);
    },
  );
});

test.each(SYNC_STATUSES)("row variant shows the %s label", (status) => {
  render(<SyncStatusIndicator status={status} variant="row" />);

  expect(
    screen.getByText(LABELS[status], { ignore: ".sr-only" }),
  ).toBeInTheDocument();
});

test("compact variant shows the icon only", () => {
  render(<SyncStatusIndicator status="offline" variant="compact" />);

  expect(
    screen.queryByText("Hors ligne", { ignore: ".sr-only" }),
  ).not.toBeInTheDocument();
});
