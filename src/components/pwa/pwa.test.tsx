import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { requestPersistentStorage } from "@/lib/pwa/persistent-storage";
import { IPHONE_USER_AGENT, restoreBrowser, stubBrowser } from "@/test/browser";

import { PwaNotices } from "./pwa-notices";
import { PwaContext, PwaProvider, type PwaContextValue } from "./pwa-provider";

vi.mock("@/lib/pwa/persistent-storage", () => ({
  requestPersistentStorage: vi.fn(() => Promise.resolve(true)),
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
