import { render, screen } from "@testing-library/react";
import { describe, expect, test } from "vitest";

import { SYNC_STATUSES, type SyncStatus } from "@/lib/sync-status";

import { SyncStatusIndicator } from "./sync-status-indicator";

const ANNOUNCEMENTS: Record<SyncStatus, string> = {
  synced: "Synchronisation : à jour",
  syncing: "Synchronisation en cours",
  offline: "Hors ligne",
  error: "Synchronisation impossible",
  // The shell closes at once when locked: nothing of its own to say.
  locked: "Synchronisation en cours",
};

const LABELS: Record<SyncStatus, string> = {
  synced: "À jour",
  syncing: "Synchronisation…",
  offline: "Hors ligne",
  error: "Synchronisation impossible",
  locked: "Synchronisation…",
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

describe("with changes waiting to be sent", () => {
  test("says how many instead of claiming to be up to date", () => {
    render(
      <SyncStatusIndicator status="synced" pendingCount={2} variant="row" />,
    );

    const indicator = screen.getByRole("status");

    expect(indicator).toHaveTextContent(
      "Synchronisation : 2 modifications en attente d'envoi",
    );
    expect(indicator).toHaveAttribute("data-pending-changes", "2");
    expect(
      screen.getByText("2 modifications en attente", { ignore: ".sr-only" }),
    ).toBeInTheDocument();
    expect(indicator).not.toHaveTextContent("à jour");
  });

  test("uses the singular for one change", () => {
    render(
      <SyncStatusIndicator
        status="synced"
        pendingCount={1}
        variant="compact"
      />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Synchronisation : 1 modification en attente d'envoi",
    );
  });

  test.each(["syncing", "offline", "error", "locked"] as const)(
    "keeps the %s display, which has priority",
    (status) => {
      render(
        <SyncStatusIndicator status={status} pendingCount={3} variant="row" />,
      );

      expect(screen.getByRole("status")).toHaveTextContent(
        ANNOUNCEMENTS[status],
      );
    },
  );
});

describe("when the server refuses this version of the application", () => {
  test("asks for an update instead of a vague error", () => {
    render(
      <SyncStatusIndicator status="error" failure="outdated" variant="row" />,
    );

    expect(screen.getByRole("status")).toHaveTextContent(
      "Synchronisation impossible : l'application doit être mise à jour",
    );
    expect(
      screen.getByText("Mise à jour requise", { ignore: ".sr-only" }),
    ).toBeInTheDocument();
  });

  test("keeps the plain error display for any other failure", () => {
    render(
      <SyncStatusIndicator status="error" failure="server" variant="row" />,
    );

    expect(screen.getByText("Synchronisation impossible")).toBeInTheDocument();
  });
});

describe("with rows this version cannot read", () => {
  test.each([
    [1, "À jour, sauf 1 élément", "devrait l’afficher."],
    [3, "À jour, sauf 3 éléments", "devrait les afficher."],
  ])("%i: says that the rest is up to date", (count, label, end) => {
    render(
      <SyncStatusIndicator
        status="synced"
        unreadableCount={count}
        variant="row"
      />,
    );

    expect(screen.getByText(label, { ignore: ".sr-only" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      `Synchronisation : ${label.toLowerCase()}. Une mise à jour de l’application ${end}`,
    );
  });

  test("the other states come first", () => {
    const { rerender } = render(
      <SyncStatusIndicator
        status="offline"
        unreadableCount={1}
        variant="row"
      />,
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("élément");

    rerender(
      <SyncStatusIndicator
        status="synced"
        pendingCount={2}
        unreadableCount={1}
        variant="row"
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("en attente");
    expect(screen.getByRole("status")).not.toHaveTextContent("élément");
  });
});
