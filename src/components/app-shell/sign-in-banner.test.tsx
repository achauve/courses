import { render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { storeAccount } from "@/lib/local-db/meta";
import { createTestDb } from "@/lib/local-db/testing";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import type { SyncStatus } from "@/lib/sync-status";

import { AccountLink } from "./account-link";
import { SignInBanner } from "./sign-in-banner";
import { SyncStatusIndicator } from "./sync-status-indicator";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

function renderShellParts(status: SyncStatus) {
  render(
    <SyncEngineProvider engine={idleSyncEngine({ status })}>
      <LocalDbProvider db={db}>
        <SignInBanner />
        <AccountLink variant="compact" />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
}

describe("signing in from the application", () => {
  it("asks a device that never signed in to sign in, and keeps the application open", async () => {
    renderShellParts("signedOut");

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(
      "Connexion requise. Connectez-vous pour synchroniser.",
    );
    expect(
      within(banner).getByRole("link", { name: "Se connecter" }),
    ).toHaveAttribute("href", "/connexion");
    expect(screen.getAllByRole("link", { name: "Se connecter" })).toHaveLength(
      2,
    );
  });

  it("asks to sign in again when the session expired", async () => {
    await storeAccount(db, {
      email: "camille@example.test",
      displayName: "Camille",
      signedIn: true,
    });
    renderShellParts("signedOut");

    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent(
      "Reconnexion requise. Votre session a expiré.",
    );
    expect(
      within(banner).getByRole("link", { name: "Se reconnecter" }),
    ).toHaveAttribute("href", "/connexion?session=expiree");
    expect(
      screen.getByRole("link", { name: "Compte de Camille" }),
    ).toHaveAttribute("href", "/connexion");
  });

  it("says nothing while the session holds", async () => {
    renderShellParts("synced");

    await screen.findByRole("link", { name: "Se connecter" });
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("makes the reconnect indicator lead to sign-in", () => {
    render(<SyncStatusIndicator status="signedOut" variant="compact" />);

    expect(
      screen.getByRole("link", { name: "Se reconnecter" }),
    ).toHaveAttribute("href", "/connexion?session=expiree");
  });
});
