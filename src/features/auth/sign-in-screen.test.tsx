import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { liveQuery } from "dexie";
import { Activity } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import {
  markSessionRefused,
  readAccount,
  readDeviceLock,
  readSignedInAt,
  readSignedOut,
  storeAccount,
} from "@/lib/local-db/meta";
import { purgeDevice, purgeDisconnectedDevice } from "@/lib/local-db/purge";
import { createLocalStore } from "@/lib/local-db/store";
import { createTestDb } from "@/lib/local-db/testing";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";

import { SignInScreen } from "./sign-in-screen";

const replace = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace }),
}));

const CHALLENGE = "5f0c7d0e-3c1a-4b8e-9f6d-2a1b3c4d5e6f";
const CAMILLE = { email: "camille@example.test", displayName: "Camille" };

let db: LocalDb;
let engine: ReturnType<typeof idleSyncEngine>;
let answers: Record<string, () => Response>;
let fetchMock: ReturnType<typeof vi.fn>;

const json = (status: number, body: unknown) => () =>
  Response.json(body, { status });

beforeEach(() => {
  // A device that never signed in: the page it shows.
  db = createTestDb({ signedIn: false });
  engine = idleSyncEngine({ status: "locked" });
  engine.sync = vi.fn(() => Promise.resolve());
  replace.mockReset();
  answers = {};
  fetchMock = vi.fn(async (path: string) => {
    const answer = answers[path];
    if (answer === undefined) throw new TypeError("Failed to fetch");
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
  window.history.replaceState(null, "", "/connexion");
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await db.delete();
});

function renderScreen() {
  const user = userEvent.setup();
  render(
    <SyncEngineProvider engine={engine}>
      <LocalDbProvider db={db}>
        <SignInScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  return user;
}

const bodyOf = (path: string) =>
  JSON.parse(
    fetchMock.mock.calls.find(([called]) => called === path)![1].body as string,
  );

async function askForCode(user: ReturnType<typeof userEvent.setup>) {
  answers["/api/auth/request"] = json(200, {
    challengeId: CHALLENGE,
    expiresAt: "2026-12-20T10:10:00.000Z",
    resendAfter: 60,
  });
  await user.type(
    await screen.findByLabelText("Adresse e-mail"),
    CAMILLE.email,
  );
  await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));
  await screen.findByRole("heading", { name: "Consultez votre messagerie" });
}

describe("the address", () => {
  it("leads to the code whatever the address, saying nothing of who may sign in", async () => {
    // The server answers the same for an address without account (#114).
    answers["/api/auth/request"] = json(200, {
      challengeId: CHALLENGE,
      expiresAt: "2026-12-20T10:10:00.000Z",
      resendAfter: 60,
    });
    const user = renderScreen();
    expect(
      await screen.findByText(
        "Application privée. Pas de mot de passe, pas d'inscription.",
      ),
    ).toBeVisible();

    await user.type(
      await screen.findByLabelText("Adresse e-mail"),
      "intrus@example.test",
    );
    await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));

    const heading = await screen.findByRole("heading", {
      name: "Consultez votre messagerie",
    });
    expect(heading.parentElement).toHaveTextContent(
      "Si un compte existe pour intrus@example.test, un code à six chiffres vient de lui être envoyé. Il est valable 10 minutes.",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(document.body).not.toHaveTextContent(
      /foyer|autorisée|adresses? du/i,
    );
    // Someone who mistyped their own address: where to look, and back in one
    // gesture.
    expect(screen.getByText(/^Rien reçu/)).toHaveTextContent(
      "Vérifiez l'adresse ci-dessus et vos courriers indésirables, ou changez d'adresse.",
    );
    await user.click(screen.getByRole("button", { name: "Changer d'adresse" }));
    expect(await screen.findByLabelText("Adresse e-mail")).toHaveValue(
      "intrus@example.test",
    );
  });

  it("treats a refusal from a server of the previous version as unavailable", async () => {
    answers["/api/auth/request"] = json(403, { error: "not_allowed" });
    const user = renderScreen();
    await user.type(await screen.findByLabelText("Adresse e-mail"), "a@b.fr");
    await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Envoi impossible pour le moment.",
    );
  });

  it("says when to try again, and when the network is missing", async () => {
    answers["/api/auth/request"] = json(429, {
      error: "too_many_requests",
      retryAfter: 125,
    });
    const user = renderScreen();
    await user.type(await screen.findByLabelText("Adresse e-mail"), "a@b.fr");
    await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Réessayez dans 3 min.",
    );

    delete answers["/api/auth/request"];
    await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Envoi impossible pour le moment.",
    );
  });
});

describe("the code", () => {
  it("is sent as soon as the six digits are there, and signing in syncs and opens the application", async () => {
    const user = renderScreen();
    await askForCode(user);
    expect(screen.getByText(CAMILLE.email)).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Renvoyer un code \(\d:\d\d\)/ }),
    ).toBeDisabled();

    answers["/api/auth/verify"] = json(200, CAMILLE);
    await user.click(screen.getByLabelText("Chiffre 1 sur 6"));
    await user.paste("482915");

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(bodyOf("/api/auth/verify")).toEqual({
      challengeId: CHALLENGE,
      code: "482915",
    });
    expect(await readAccount(db)).toEqual({ ...CAMILLE, signedIn: true });
    expect(engine.sync).toHaveBeenCalled();
  });

  it("says how many tries are left, then that the code expired", async () => {
    const user = renderScreen();
    await askForCode(user);

    answers["/api/auth/verify"] = json(400, {
      error: "invalid_code",
      attemptsLeft: 2,
    });
    await user.click(screen.getByLabelText("Chiffre 1 sur 6"));
    await user.keyboard("482916");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Code incorrect. Vérifiez les six chiffres : il vous reste 2 essais.",
    );

    answers["/api/auth/verify"] = json(400, {
      error: "invalid_code",
      attemptsLeft: 0,
    });
    await user.click(screen.getByRole("button", { name: "Se connecter" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce code a expiré. Demandez-en un nouveau",
    );
    expect(screen.getByLabelText("Chiffre 1 sur 6")).toBeDisabled();

    await user.click(
      screen.getByRole("button", { name: "Recevoir un nouveau code" }),
    );
    await waitFor(() =>
      expect(screen.getByLabelText("Chiffre 1 sur 6")).toBeEnabled(),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says that the code expired when the server does, and offers a new one", async () => {
    const user = renderScreen();
    await askForCode(user);
    answers["/api/auth/verify"] = json(410, { error: "expired" });

    await user.click(screen.getByLabelText("Chiffre 1 sur 6"));
    await user.keyboard("482916");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce code a expiré. Demandez-en un nouveau : il arrive en quelques secondes.",
    );
    expect(
      screen.getByRole("button", { name: "Recevoir un nouveau code" }),
    ).toBeEnabled();
    expect(replace).not.toHaveBeenCalled();
  });

  it("says when to try again after too many failures, and the code can still be typed", async () => {
    const user = renderScreen();
    await askForCode(user);
    answers["/api/auth/verify"] = json(429, {
      error: "too_many_requests",
      retryAfter: 125,
    });

    await user.click(screen.getByLabelText("Chiffre 1 sur 6"));
    await user.keyboard("482916");

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Trop de demandes pour le moment. Réessayez dans 3 min.",
    );
    expect(screen.getByLabelText("Chiffre 1 sur 6")).toBeEnabled();
  });

  it("lets the address be changed", async () => {
    const user = renderScreen();
    await askForCode(user);

    await user.click(screen.getByRole("button", { name: "Changer d'adresse" }));

    expect(await screen.findByLabelText("Adresse e-mail")).toHaveValue(
      CAMILLE.email,
    );
  });
});

describe("the link of the email", () => {
  it("signs in from the fragment of the address, and takes it out", async () => {
    const token = "t".repeat(43);
    window.history.replaceState(null, "", `/connexion#jeton=${token}`);
    answers["/api/auth/verify"] = json(200, CAMILLE);
    renderScreen();

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(bodyOf("/api/auth/verify")).toEqual({ token });
    expect(window.location.hash).toBe("");
  });

  it("says when to try again after too many failures", async () => {
    window.history.replaceState(null, "", `/connexion#jeton=${"t".repeat(43)}`);
    answers["/api/auth/verify"] = json(429, {
      error: "too_many_requests",
      retryAfter: 125,
    });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Trop de demandes pour le moment. Réessayez dans 3 min.",
    );
  });

  it("asks for a new code when it expired", async () => {
    window.history.replaceState(null, "", `/connexion#jeton=${"t".repeat(43)}`);
    answers["/api/auth/verify"] = json(410, { error: "expired" });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce lien a expiré ou a déjà servi.",
    );
    expect(screen.getByLabelText("Adresse e-mail")).toBeInTheDocument();
  });
});

describe("signed in", () => {
  it("shows the account, and signing out empties the device", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await createLocalStore(db).stores.create({ label: "Marché" });
    // The change leaves before signing out.
    engine.sync = vi.fn(async () => {
      await db.mutations.clear();
    });
    answers["/api/auth/logout"] = json(200, {});
    const user = renderScreen();

    expect(
      await screen.findByRole("heading", { name: "Bonjour Camille" }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Se déconnecter" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Vous êtes déconnecté. Les menus, plats et listes ont été effacés de cet appareil.",
    );
    expect(engine.sync).toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(await db.stores.count()).toBe(0);
    expect(await readAccount(db)).toBeNull();
    expect(screen.getByLabelText("Adresse e-mail")).toHaveValue("");
    await waitFor(async () =>
      expect(await readSignedOut(db)).toEqual({ revocationPending: false }),
    );
  });

  it("empties the device offline too, and revokes the session once back online", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    const user = renderScreen();

    await user.click(
      await screen.findByRole("button", { name: "Se déconnecter" }),
    );

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Vous êtes déconnecté.",
    );
    expect(await readAccount(db)).toBeNull();
    expect(await readSignedOut(db)).toEqual({ revocationPending: true });

    answers["/api/auth/logout"] = json(200, {});
    window.dispatchEvent(new Event("online"));
    await waitFor(async () =>
      expect(await readSignedOut(db)).toEqual({ revocationPending: false }),
    );
  });

  it("says how many changes would be lost, and lets the person cancel", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    const store = createLocalStore(db);
    await store.stores.create({ label: "Marché" });
    await store.stores.create({ label: "Primeur" });
    // Offline: nothing leaves.
    const user = renderScreen();

    await user.click(
      await screen.findByRole("button", { name: "Se déconnecter" }),
    );
    const dialog = await screen.findByRole("alertdialog", {
      name: "Perdre les modifications non envoyées ?",
    });
    expect(dialog).toHaveTextContent(
      "2 modifications n’ont pas pu être envoyées.",
    );
    expect(dialog).toHaveTextContent("elles seront perdues");

    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() =>
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument(),
    );
    expect(await db.stores.count()).toBe(2);
    expect(await db.mutations.count()).toBe(2);
    expect(await readSignedOut(db)).toBeNull();

    await user.click(screen.getByRole("button", { name: "Se déconnecter" }));
    await user.click(
      await screen.findByRole("button", { name: "Se déconnecter quand même" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Vous êtes déconnecté.",
    );
    expect(await db.stores.count()).toBe(0);
    expect(await db.mutations.count()).toBe(0);
  });

  it("shows the device as emptied when it opens after signing out", async () => {
    await purgeDevice(db, { revocationPending: false });
    renderScreen();

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Les menus, plats et listes ont été effacés de cet appareil.",
    );
    expect(screen.getByLabelText("Adresse e-mail")).toHaveValue("");
  });

  it("asks for a code for the address of the account once the session is refused, nothing lost", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await createLocalStore(db).stores.create({ label: "Marché" });
    await markSessionRefused(db, await readSignedInAt(db));
    answers["/api/auth/request"] = json(200, {
      challengeId: CHALLENGE,
      expiresAt: "2026-12-20T10:10:00.000Z",
      resendAfter: 60,
    });
    const user = renderScreen();

    const heading = await screen.findByRole("heading", {
      name: "Reconnectez-vous",
    });
    expect(heading.parentElement).toHaveTextContent(
      `Votre session a expiré. Recevez un nouveau code à ${CAMILLE.email} pour rouvrir l'application.`,
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Rien n'est perdu. Votre modification reste enregistrée sur cet appareil et partira dès votre reconnexion.",
    );
    // The address of the account: no other one, so that the changes of this
    // member never leave under the name of the other.
    expect(screen.queryByLabelText("Adresse e-mail")).toBeNull();
    expect(
      screen.getByText(
        "Pour utiliser un autre compte, déconnectez-vous : cela efface cet appareil.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("link", { name: /Plus tard/ })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Recevoir mon code" }));
    await screen.findByRole("heading", { name: "Consultez votre messagerie" });
    expect(bodyOf("/api/auth/request")).toEqual({ email: CAMILLE.email });
    expect(
      screen.queryByRole("button", { name: "Changer d'adresse" }),
    ).toBeNull();
    expect(screen.getByText(/^Rien reçu/)).toHaveTextContent(
      "Rien reçu ? Vérifiez vos courriers indésirables, ou renvoyez un code.",
    );

    answers["/api/auth/verify"] = json(200, CAMILLE);
    await user.click(screen.getByLabelText("Chiffre 1 sur 6"));
    await user.paste("482915");

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    expect(await readDeviceLock(db)).toBe("open");
    // The queue is still there, and leaves.
    expect(await db.mutations.count()).toBe(1);
    expect(engine.sync).toHaveBeenCalled();
  });

  it("says which account the device holds, and opens nothing when the server answers that the code is of another", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await createLocalStore(db).stores.create({ label: "Marché" });
    const token = "t".repeat(43);
    window.history.replaceState(null, "", `/connexion#jeton=${token}`);
    answers["/api/auth/verify"] = json(409, { error: "other_account" });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce code est celui d'un autre compte.",
    );
    expect(bodyOf("/api/auth/verify")).toEqual({
      token,
      account: CAMILLE.email,
    });
    // The session of this device goes on: nothing is to be ended.
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/auth/logout",
      expect.anything(),
    );
    expect(await readDeviceLock(db)).toBe("open");
    expect(await db.mutations.count()).toBe(1);
  });

  it.each([
    [0, "à la prochaine connexion."],
    [
      1,
      "à la prochaine connexion. Une modification qui n'avait pas pu être envoyée est perdue.",
    ],
    [
      2,
      "à la prochaine connexion. 2 modifications qui n'avaient pas pu être envoyées sont perdues.",
    ],
  ])(
    "says that the device was disconnected from another one, with %i changes lost",
    async (count, end) => {
      await storeAccount(db, { ...CAMILLE, signedIn: true });
      for (let index = 0; index < count; index += 1) {
        await createLocalStore(db).stores.create({ label: `Magasin ${index}` });
      }
      await purgeDisconnectedDevice(db, await readSignedInAt(db));
      answers["/api/auth/logout"] = json(200, {});
      renderScreen();

      const text = `Cet appareil a été déconnecté depuis un autre. Les menus, plats et listes en ont été effacés. Ils reviendront ${end}`;
      expect(await screen.findByRole("status")).toHaveTextContent(text);
      expect(screen.getByLabelText("Adresse e-mail")).toHaveValue("");
      // Once the cookie is erased, the page still says it.
      await waitFor(async () =>
        expect(await readSignedOut(db)).toMatchObject({
          revocationPending: false,
        }),
      );
      expect(screen.getByRole("status")).toHaveTextContent(text);
    },
  );

  it("refuses the link of another account once the session is refused, and ends its session", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await createLocalStore(db).stores.create({ label: "Marché" });
    await markSessionRefused(db, await readSignedInAt(db));
    window.history.replaceState(null, "", `/connexion#jeton=${"t".repeat(43)}`);
    answers["/api/auth/verify"] = json(200, {
      email: "alex@example.test",
      displayName: "Alex",
    });
    answers["/api/auth/logout"] = json(200, { ok: true });
    renderScreen();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Ce code est celui d'un autre compte.",
    );
    // The changes of Camille never leave under the name of Alex.
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        "/api/auth/logout",
        expect.anything(),
      ),
    );
    expect(await readDeviceLock(db)).toBe("sessionRefused");
    expect(await readAccount(db)).toMatchObject({ email: CAMILLE.email });
    expect(await db.mutations.count()).toBe(1);
    expect(engine.sync).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalledWith("/");
  });

  it("lets the person sign out for good once the session is refused, after the warning", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await createLocalStore(db).stores.create({ label: "Marché" });
    await markSessionRefused(db, await readSignedInAt(db));
    const user = renderScreen();

    await user.click(
      await screen.findByRole("button", { name: "Se déconnecter" }),
    );
    expect(
      await screen.findByRole("alertdialog", {
        name: "Perdre les modifications non envoyées ?",
      }),
    ).toHaveTextContent("Une modification n’a pas pu être envoyée.");
    await user.click(
      screen.getByRole("button", { name: "Se déconnecter quand même" }),
    );

    // The banner of the refusal gives way to the one of an emptied device.
    expect(await screen.findByText("Vous êtes déconnecté.")).toBeVisible();
    expect(await readDeviceLock(db)).toBe("signedOut");
    expect(await db.mutations.count()).toBe(0);
  });

  it("opens the application again when another tab signs in", async () => {
    await storeAccount(db, { ...CAMILLE, signedIn: true });
    await markSessionRefused(db, await readSignedInAt(db));
    renderScreen();
    await screen.findByRole("heading", { name: "Reconnectez-vous" });

    await storeAccount(db, { ...CAMILLE, signedIn: true });

    await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
  });

  // Next.js keeps a page it left, hidden, with what it last read: signing in
  // leaves this one, sometimes before it has read that the device is open
  // (ticket #234).
  describe("kept hidden by Next.js, then opened again", () => {
    const tree = (mode: "visible" | "hidden") => (
      <SyncEngineProvider engine={engine}>
        <LocalDbProvider db={db}>
          <Activity mode={mode}>
            <SignInScreen />
          </Activity>
        </LocalDbProvider>
      </SyncEngineProvider>
    );

    it("shows the account when the device was opened meanwhile, and stays", async () => {
      const { rerender } = render(tree("visible"));
      await screen.findByLabelText("Adresse e-mail");

      rerender(tree("hidden"));
      await act(() => storeAccount(db, { ...CAMILLE, signedIn: true }));
      rerender(tree("visible"));

      expect(
        await screen.findByRole("button", { name: "Se déconnecter" }),
      ).toBeVisible();
      expect(replace).not.toHaveBeenCalled();
    });

    it("still opens the application when another tab signs in while it shows", async () => {
      const { rerender } = render(tree("visible"));
      await screen.findByLabelText("Adresse e-mail");
      rerender(tree("hidden"));
      rerender(tree("visible"));
      // The page first reads again that the device is locked. This live read,
      // started after those of the page, answers after them.
      await act(
        () =>
          new Promise<void>((resolve) => {
            liveQuery(() => readDeviceLock(db)).subscribe(() => resolve());
          }),
      );
      expect(replace).not.toHaveBeenCalled();

      await act(() => storeAccount(db, { ...CAMILLE, signedIn: true }));

      await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
    });
  });
});
