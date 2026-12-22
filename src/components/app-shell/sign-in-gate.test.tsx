import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import {
  markSessionRefused,
  readSignedInAt,
  storeAccount,
} from "@/lib/local-db/meta";
import { purgeDevice } from "@/lib/local-db/purge";
import { TEST_ACCOUNT, createTestDb } from "@/lib/local-db/testing";

import { SignInGate } from "./sign-in-gate";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

let db: LocalDb;

afterEach(async () => {
  await db.delete();
});

beforeEach(() => {
  replace.mockReset();
});

function renderGate() {
  return render(
    <LocalDbProvider db={db}>
      <SignInGate>
        <p>Liste de courses</p>
      </SignInGate>
    </LocalDbProvider>,
  );
}

describe("the gate of the application (ticket #116)", () => {
  it("opens on a device signed in", async () => {
    db = createTestDb();
    renderGate();

    expect(await screen.findByText("Liste de courses")).toBeVisible();
    expect(replace).not.toHaveBeenCalled();
  });

  it("shows nothing before the local database has answered", () => {
    db = createTestDb();
    const { container } = renderGate();

    // The first render, as the static document has it.
    expect(container).toBeEmptyDOMElement();
  });

  it.each([
    ["that never signed in", async () => {}],
    [
      "whose session the server refused",
      async () => {
        await storeAccount(db, TEST_ACCOUNT);
        await markSessionRefused(db, await readSignedInAt(db));
      },
    ],
    [
      "signed out",
      async () => {
        await purgeDevice(db, { revocationPending: false });
      },
    ],
  ])(
    "sends a device %s to the sign-in page, without showing a thing",
    async (_name, prepare) => {
      db = createTestDb({ signedIn: false });
      await prepare();
      const { container } = renderGate();

      await waitFor(() => expect(replace).toHaveBeenCalledWith("/connexion"));
      expect(container).toBeEmptyDOMElement();
    },
  );

  it("closes as soon as the session is refused in another tab, and opens again after signing in", async () => {
    db = createTestDb();
    const { container } = renderGate();
    await screen.findByText("Liste de courses");

    await markSessionRefused(db, await readSignedInAt(db));
    await waitFor(() => expect(container).toBeEmptyDOMElement());
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/connexion"));

    await storeAccount(db, TEST_ACCOUNT);
    expect(await screen.findByText("Liste de courses")).toBeVisible();
  });
});
