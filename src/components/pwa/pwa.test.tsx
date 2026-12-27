import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { requestPersistentStorage } from "@/lib/pwa/persistent-storage";
import { startServiceWorker } from "@/lib/pwa/service-worker";
import {
  INITIAL_SYNC_STATE,
  type SyncEngine,
  type SyncEngineState,
} from "@/lib/sync/engine";
import { SyncEngineProvider } from "@/lib/sync/hooks";
import { idleSyncEngine } from "@/lib/sync/testing";
import { IPHONE_USER_AGENT, restoreBrowser, stubBrowser } from "@/test/browser";

import { PwaNotices } from "./pwa-notices";
import { PwaContext, PwaProvider, type PwaContextValue } from "./pwa-provider";

vi.mock("@/lib/pwa/persistent-storage", () => ({
  requestPersistentStorage: vi.fn(() => Promise.resolve(true)),
}));

vi.mock("@/lib/pwa/service-worker", async (original) => ({
  ...(await original<typeof import("@/lib/pwa/service-worker")>()),
  startServiceWorker: vi.fn(),
}));

const INSTALL_TITLE = "Installer l’application";

function renderApp() {
  return render(
    <PwaProvider serviceWorker={false}>
      <PwaNotices />
    </PwaProvider>,
  );
}

function renderWith(value: Partial<PwaContextValue>) {
  const context: PwaContextValue = {
    updateReady: false,
    updateRequired: false,
    updating: false,
    applyUpdate: vi.fn(),
    installMode: "none",
    promptInstall: vi.fn(),
    ...value,
  };
  render(
    <PwaContext.Provider value={context}>
      <PwaNotices />
    </PwaContext.Provider>,
  );
  return context;
}

beforeEach(() => {
  vi.mocked(requestPersistentStorage).mockClear();
});

afterEach(restoreBrowser);

test("on iPhone, explains how to add the app to the home screen", () => {
  stubBrowser({ userAgent: IPHONE_USER_AGENT, platform: "iPhone" });

  renderApp();

  const panel = screen.getByRole("region", { name: INSTALL_TITLE });
  const steps = within(panel).getAllByRole("listitem");
  expect(steps).toHaveLength(3);
  expect(steps[0]).toHaveTextContent("Touchez Partager");
  expect(steps[1]).toHaveTextContent("Choisissez Sur l’écran d’accueil");
  expect(steps[2]).toHaveTextContent("Touchez Ajouter");
  expect(
    within(panel).queryByRole("button", { name: "Installer" }),
  ).not.toBeInTheDocument();
});

test("once installed, the installation panel is gone", () => {
  stubBrowser({
    userAgent: IPHONE_USER_AGENT,
    platform: "iPhone",
    standalone: true,
  });

  renderApp();

  expect(
    screen.queryByRole("region", { name: INSTALL_TITLE }),
  ).not.toBeInTheDocument();
});

test("elsewhere, offers installation only when the browser can do it", async () => {
  stubBrowser();
  renderApp();
  expect(
    screen.queryByRole("region", { name: INSTALL_TITLE }),
  ).not.toBeInTheDocument();

  const prompt = vi.fn(() => Promise.resolve());
  const event = Object.assign(new Event("beforeinstallprompt"), { prompt });
  act(() => {
    window.dispatchEvent(event);
  });

  const panel = screen.getByRole("region", { name: INSTALL_TITLE });
  await userEvent.click(
    within(panel).getByRole("button", { name: "Installer" }),
  );

  expect(prompt).toHaveBeenCalledTimes(1);
  // The browser's dialog can be opened only once.
  expect(
    screen.queryByRole("region", { name: INSTALL_TITLE }),
  ).not.toBeInTheDocument();
});

test("the installation offer goes away when the app gets installed", () => {
  stubBrowser();
  renderApp();
  act(() => {
    window.dispatchEvent(
      Object.assign(new Event("beforeinstallprompt"), { prompt: vi.fn() }),
    );
  });
  expect(screen.getByRole("region", { name: INSTALL_TITLE })).toBeVisible();

  act(() => {
    window.dispatchEvent(new Event("appinstalled"));
  });

  expect(
    screen.queryByRole("region", { name: INSTALL_TITLE }),
  ).not.toBeInTheDocument();
});

test("asks the browser to keep the local data", () => {
  renderApp();

  expect(requestPersistentStorage).toHaveBeenCalledTimes(1);
});

test("shows nothing when there is nothing to say", () => {
  const { container } = render(<PwaNotices />);

  expect(container).toBeEmptyDOMElement();
});

test("announces a new version and applies it on demand", async () => {
  const { applyUpdate } = renderWith({ updateReady: true });

  const notice = screen.getByRole("status");
  expect(notice).toHaveTextContent("Nouvelle version disponible.");
  await userEvent.click(
    within(notice).getByRole("button", { name: "Mettre à jour" }),
  );

  expect(applyUpdate).toHaveBeenCalledTimes(1);
});

/** An engine whose state the test chooses, and changes. */
function changingSyncEngine() {
  let state: SyncEngineState = INITIAL_SYNC_STATE;
  const listeners = new Set<() => void>();
  const engine: SyncEngine = {
    ...idleSyncEngine(),
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const change = (next: Partial<SyncEngineState>) =>
    act(() => {
      state = { ...state, ...next };
      listeners.forEach((listener) => listener());
    });
  return { engine, change };
}

test("a version the server refuses says so, looks for the new one and offers it", async () => {
  let answer: (applied: boolean) => void = () => {};
  const handle = {
    applyUpdate: vi.fn(
      () => new Promise<boolean>((resolve) => (answer = resolve)),
    ),
    checkForUpdate: vi.fn(),
    dispose: vi.fn(),
  };
  vi.mocked(startServiceWorker).mockReturnValue(handle);
  const { engine, change } = changingSyncEngine();
  render(
    <SyncEngineProvider engine={engine}>
      <PwaProvider serviceWorker>
        <PwaNotices />
      </PwaProvider>
    </SyncEngineProvider>,
  );
  change({ status: "error", failure: "server" });
  expect(screen.queryByText("Mise à jour requise.")).not.toBeInTheDocument();
  expect(handle.checkForUpdate).not.toHaveBeenCalled();

  change({ status: "error", failure: "outdated" });
  expect(screen.getByRole("status")).toHaveTextContent(
    "Mise à jour requise. La synchronisation est arrêtée. Vos modifications sont gardées sur cet appareil et partiront après la mise à jour.",
  );
  expect(handle.checkForUpdate).toHaveBeenCalledTimes(1);

  // The next attempt clears the refusal while it lasts: the notice stays.
  change({ status: "syncing", failure: null });
  expect(screen.getByText("Mise à jour requise.")).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Mettre à jour" }));
  expect(handle.applyUpdate).toHaveBeenCalledTimes(1);
  expect(screen.getByRole("button", { name: "Mise à jour…" })).toBeDisabled();
  await act(async () => answer(false));
  expect(screen.getByRole("button", { name: "Mettre à jour" })).toBeEnabled();

  change({ status: "synced", failure: null });
  expect(screen.queryByText("Mise à jour requise.")).not.toBeInTheDocument();
});
