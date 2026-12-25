import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Device } from "@/lib/auth/protocol";
import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import { createTestDb } from "@/lib/local-db/testing";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";

import { DevicesScreen } from "./devices-screen";

vi.mock("next/navigation", () => ({ usePathname: () => "/appareils" }));

const LIST = "/api/auth/devices";
const DISCONNECT = "/api/auth/devices/disconnect";
const at = (month: number, day: number) =>
  new Date(2026, month - 1, day, 9, 30).toISOString();

const here: Device = {
  id: "0b0f3f5e-8a51-4c8e-9a53-3a4f0a8f1c01",
  isCurrent: true,
  browser: "safari",
  system: "iphone",
  isInstalled: true,
  connectedAt: at(1, 14),
  lastSeenAt: at(1, 20),
};
const mac: Device = {
  id: "0b0f3f5e-8a51-4c8e-9a53-3a4f0a8f1c02",
  isCurrent: false,
  browser: "chrome",
  system: "mac",
  isInstalled: false,
  connectedAt: at(1, 2),
  lastSeenAt: at(1, 9),
};
const windows: Device = {
  id: "0b0f3f5e-8a51-4c8e-9a53-3a4f0a8f1c03",
  isCurrent: false,
  browser: "chrome",
  system: "windows",
  isInstalled: false,
  connectedAt: at(1, 3),
  lastSeenAt: at(1, 5),
};

type Answer = () => Response | Promise<Response>;
const json =
  (status: number, body: unknown): Answer =>
  () =>
    Response.json(body, { status });

let db: LocalDb;
let engine: ReturnType<typeof idleSyncEngine>;
let answers: Record<string, Answer>;
let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  db = createTestDb();
  engine = idleSyncEngine({ status: "synced" });
  engine.sync = vi.fn(() => Promise.resolve());
  answers = { [LIST]: json(200, { devices: [here, mac, windows] }) };
  fetchMock = vi.fn(async (path: string) => {
    const answer = answers[path];
    if (answer === undefined) throw new TypeError("Failed to fetch");
    return answer();
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await db.delete();
});

function renderScreen() {
  const user = userEvent.setup();
  const view = render(
    <SyncEngineProvider engine={engine}>
      <LocalDbProvider db={db}>
        <DevicesScreen />
      </LocalDbProvider>
    </SyncEngineProvider>,
  );
  return { user, ...view };
}

const sent = () =>
  fetchMock.mock.calls
    .filter(([path]) => path === DISCONNECT)
    .map(([, init]) => JSON.parse(init.body as string));
const others = () => screen.getByRole("list", { name: "Autres appareils" });
const WINDOWS = "Déconnecter Chrome sur Windows, connecté le 3 janvier";
const ALL = "Déconnecter tous les autres appareils";

async function confirm(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(await screen.findByRole("button", { name }));
  await user.click(
    within(await screen.findByRole("alertdialog")).getByRole("button", {
      name: "Déconnecter",
    }),
  );
}

describe("the list", () => {
  it("sets this device apart, without a button, from the others", async () => {
    renderScreen();
    expect(screen.getByText("Chargement de vos appareils…")).toBeVisible();

    const current = await screen.findByRole("list", { name: "Cet appareil" });
    expect(current).toHaveTextContent(
      "Application sur iPhoneActif en ce momentConnecté le 14 janv.",
    );
    expect(within(current).queryByRole("button")).toBeNull();
    expect(screen.getByText(/^Pour le déconnecter/).textContent).toBe(
      "Pour le déconnecter, revenez à Compte, puis «\u00a0Se déconnecter\u00a0».",
    );
    expect(
      within(others())
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual([
      "Chrome sur MacActif le 9 janv.Connecté le 2 janv.Déconnecter",
      "Chrome sur WindowsActif le 5 janv.Connecté le 3 janv.Déconnecter",
    ]);
    expect(screen.getByRole("link", { name: "Compte" })).toHaveAttribute(
      "href",
      "/connexion",
    );
  });

  it("offers to disconnect all the others from two on", async () => {
    answers[LIST] = json(200, { devices: [here, mac] });
    renderScreen();
    expect(await screen.findByText("Chrome sur Mac")).toBeVisible();
    expect(screen.queryByRole("button", { name: ALL })).toBeNull();
  });

  it("says so when there is no other device", async () => {
    answers[LIST] = json(200, { devices: [here] });
    renderScreen();
    expect(
      await screen.findByText(
        "Aucun autre appareil n'est connecté à votre compte.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /Déconnecter/ })).toBeNull();
  });

  it("offline, says it cannot show it, then shows it once the network is back", async () => {
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    const list = answers[LIST]!;
    delete answers[LIST];
    renderScreen();
    expect(
      await screen.findByRole("heading", {
        name: "Liste indisponible hors ligne",
      }),
    ).toBeVisible();

    online.mockReturnValue(true);
    answers[LIST] = list;
    act(() => void window.dispatchEvent(new Event("online")));
    expect(await screen.findByText("Chrome sur Windows")).toBeVisible();
  });

  it.each([
    ["does not answer", undefined],
    ["is unavailable", json(503, { error: "unavailable" })],
    ["answers something else", json(200, { devices: "?" })],
  ])("offers to try again when the server %s", async (_name, answer) => {
    const list = answers[LIST]!;
    if (answer) answers[LIST] = answer;
    else delete answers[LIST];
    const { user } = renderScreen();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Liste indisponible pour le moment",
    );
    expect(engine.sync).not.toHaveBeenCalled();

    answers[LIST] = list;
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByText("Chrome sur Windows")).toBeVisible();
  });

  it("leaves a refused session to the sync, which locks or empties the device", async () => {
    answers[LIST] = json(401, { error: "unauthenticated", wipe: true });
    renderScreen();
    await waitFor(() => expect(engine.sync).toHaveBeenCalledOnce());
  });

  it("follows the server when the application comes back to the front, and stays when it cannot", async () => {
    renderScreen();
    expect(await screen.findByText("Chrome sur Windows")).toBeVisible();

    answers[LIST] = json(200, { devices: [here, mac] });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() =>
      expect(screen.queryByText("Chrome sur Windows")).toBeNull(),
    );

    delete answers[LIST];
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    expect(screen.getByText("Chrome sur Mac")).toBeVisible();
  });
});

describe("disconnecting", () => {
  it("asks first, then takes the device out of the list and says what follows", async () => {
    answers[DISCONNECT] = json(200, { disconnected: [windows.id] });
    const { user } = renderScreen();
    await user.click(await screen.findByRole("button", { name: WINDOWS }));

    const dialog = await screen.findByRole("alertdialog", {
      name: "Déconnecter Chrome sur Windows ?",
    });
    expect(dialog).toHaveTextContent(
      /Connecté le 3 janvier, actif le 5 janvier\.\s*À sa prochaine ouverture en ligne, il sera vidé de ses menus, plats et listes\. Ses modifications pas encore synchronisées seront perdues\./,
    );
    expect(sent()).toEqual([]);
    await user.click(
      within(dialog).getByRole("button", { name: "Déconnecter" }),
    );

    const note = await screen.findByText("Chrome sur Windows est déconnecté.");
    expect(note.closest("[role=status]")).toHaveTextContent(
      "Il sera vidé à sa prochaine ouverture en ligne.",
    );
    await waitFor(() => expect(note.closest("[role=status]")).toHaveFocus());
    expect(sent()).toEqual([{ id: windows.id }]);
    expect(within(others()).getAllByRole("listitem")).toHaveLength(1);
  });

  it("sends nothing when cancelled", async () => {
    const { user } = renderScreen();
    await user.click(await screen.findByRole("button", { name: WINDOWS }));
    await user.click(await screen.findByRole("button", { name: "Annuler" }));
    expect(sent()).toEqual([]);
    expect(within(others()).getAllByRole("listitem")).toHaveLength(2);
  });

  it("keeps the row in place, greyed, while it is sent, and sends it once", async () => {
    let answer!: (response: Response) => void;
    answers[DISCONNECT] = () =>
      new Promise((resolve) => {
        answer = resolve;
      });
    const { user } = renderScreen();
    await confirm(user, WINDOWS);

    const button = await screen.findByRole("button", {
      name: "Déconnexion en cours de Chrome sur Windows, connecté le 3 janvier",
    });
    expect(button).toHaveAttribute("aria-disabled", "true");
    expect(button).toHaveTextContent("Déconnecter");
    await user.click(button);
    expect(screen.queryByRole("alertdialog")).toBeNull();

    // A list asked for before the answer still holds the device.
    let late!: (response: Response) => void;
    answers[LIST] = () =>
      new Promise((resolve) => {
        late = resolve;
      });
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(late).toBeDefined());
    answer(Response.json({ disconnected: [windows.id] }));
    expect(
      await screen.findByText("Chrome sur Windows est déconnecté."),
    ).toBeVisible();
    await act(async () => {
      late(Response.json({ devices: [here, mac, windows] }));
    });
    expect(within(others()).getAllByRole("listitem")).toHaveLength(1);
    expect(sent()).toHaveLength(1);
  });

  it("disconnects all the others at once, and keeps this one", async () => {
    answers[DISCONNECT] = json(200, { disconnected: [mac.id, windows.id] });
    const { user } = renderScreen();
    await user.click(await screen.findByRole("button", { name: ALL }));
    const dialog = await screen.findByRole("alertdialog", { name: `${ALL} ?` });
    expect(dialog).toHaveTextContent(
      "vos 2 autres appareils seront vidés de leurs menus, plats et listes.",
    );
    await user.click(
      within(dialog).getByRole("button", { name: "Déconnecter" }),
    );

    expect(
      await screen.findByText("Vos autres appareils sont déconnectés."),
    ).toBeVisible();
    expect(sent()).toEqual([{ others: true }]);
    expect(screen.getByText("Application sur iPhone")).toBeVisible();
    expect(
      screen.getByText("Aucun autre appareil n'est connecté à votre compte."),
    ).toBeVisible();
  });

  it("does not say that a device whose session was over already will be emptied", async () => {
    answers[DISCONNECT] = json(200, { disconnected: [] });
    const { user } = renderScreen();
    await confirm(user, WINDOWS);

    const note = await screen.findByText(
      "Chrome sur Windows n'était déjà plus connecté.",
    );
    expect(note.closest("[role=status]")).not.toHaveTextContent("vidé");
    expect(within(others()).getAllByRole("listitem")).toHaveLength(1);
  });

  it.each([
    ["does not answer", undefined, 0],
    ["is unavailable", json(503, { error: "unavailable" }), 0],
    ["refuses the session", json(401, { error: "unauthenticated" }), 1],
  ])(
    "says that the device is still there when the server %s",
    async (_name, answer, syncs) => {
      if (answer) answers[DISCONNECT] = answer;
      const { user } = renderScreen();
      await confirm(user, WINDOWS);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Déconnexion impossible pour le moment. Chrome sur Windows reste dans la liste. Vérifiez votre réseau, puis réessayez.",
      );
      expect(within(others()).getAllByRole("listitem")).toHaveLength(2);
      expect(screen.getByRole("button", { name: WINDOWS })).not.toHaveAttribute(
        "aria-disabled",
        "true",
      );
      expect(engine.sync).toHaveBeenCalledTimes(syncs);
    },
  );
});
