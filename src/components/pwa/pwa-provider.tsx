"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import { requestPersistentStorage } from "@/lib/pwa/persistent-storage";
import {
  getInstallPlatform,
  subscribeToInstallPlatform,
} from "@/lib/pwa/platform";
import {
  startServiceWorker,
  unregisterServiceWorkers,
  type ServiceWorkerHandle,
} from "@/lib/pwa/service-worker";
import { useSyncEngineState } from "@/lib/sync/hooks";

/**
 * How the app can be installed from here:
 * - `ios`: by hand, through the Share menu;
 * - `prompt`: the browser offers its own install dialog;
 * - `none`: already installed, or the browser cannot install it.
 */
export type InstallMode = "ios" | "prompt" | "none";

export type PwaContextValue = {
  /** A new version is installed and waiting to be activated. */
  updateReady: boolean;
  /** The server refuses to sync with this version: it is too old. */
  updateRequired: boolean;
  /** The new version was asked for; the page is about to reload. */
  updating: boolean;
  /** Activates the new version, fetched first if needed, and reloads. */
  applyUpdate: () => void;
  installMode: InstallMode;
  /** Opens the browser's install dialog (`prompt` mode only). */
  promptInstall: () => void;
};

const DEFAULT_VALUE: PwaContextValue = {
  updateReady: false,
  updateRequired: false,
  updating: false,
  applyUpdate: () => {},
  installMode: "none",
  promptInstall: () => {},
};

export const PwaContext = createContext<PwaContextValue>(DEFAULT_VALUE);

export function usePwa(): PwaContextValue {
  return useContext(PwaContext);
}

/** Chromium-only event that lets a page trigger the install dialog. */
type BeforeInstallPromptEvent = Event & {
  prompt: () => Promise<unknown>;
};

type PwaProviderProps = {
  /**
   * Registers the service worker. Off in development, where any worker left
   * by a production build is removed instead.
   */
  serviceWorker: boolean;
  children: ReactNode;
};

export function PwaProvider({ serviceWorker, children }: PwaProviderProps) {
  const [updateReady, setUpdateReady] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const serviceWorkerHandle = useRef<ServiceWorkerHandle | null>(null);

  // Unknown on the server, hence "installed": nothing is offered until the
  // browser has been looked at.
  const platform = useSyncExternalStore(
    subscribeToInstallPlatform,
    getInstallPlatform,
    () => "installed" as const,
  );

  useEffect(() => {
    if (!serviceWorker) {
      void unregisterServiceWorkers();
      return;
    }
    const handle = startServiceWorker({
      onUpdateReady: () => setUpdateReady(true),
    });
    serviceWorkerHandle.current = handle;
    return () => {
      handle.dispose();
      serviceWorkerHandle.current = null;
    };
  }, [serviceWorker]);

  // Kept through the next attempts, which clear the refusal while they last:
  // the notice would blink at every change. Only a sync that succeeds ends it.
  const { status, failure } = useSyncEngineState();
  const [updateRequired, setUpdateRequired] = useState(false);
  if (failure === "outdated" && !updateRequired) {
    setUpdateRequired(true);
  } else if (status === "synced" && updateRequired) {
    setUpdateRequired(false);
  }
  useEffect(() => {
    if (updateRequired) {
      serviceWorkerHandle.current?.checkForUpdate();
    }
  }, [updateRequired]);

  useEffect(() => {
    void requestPersistentStorage();
  }, []);

  useEffect(() => {
    const onBeforeInstallPrompt = (event: Event) => {
      // Keep the event: the dialog opens from our own button.
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => setInstallPrompt(null);

    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    const handle = serviceWorkerHandle.current;
    if (!handle) {
      return;
    }
    setUpdating(true);
    void handle.applyUpdate().then((applied) => {
      if (!applied) {
        setUpdating(false);
      }
    });
  }, []);

  const promptInstall = useCallback(() => {
    // The event can be used only once, whatever the user answers.
    void installPrompt?.prompt();
    setInstallPrompt(null);
  }, [installPrompt]);

  const installMode: InstallMode =
    platform === "installed"
      ? "none"
      : platform === "ios"
        ? "ios"
        : installPrompt
          ? "prompt"
          : "none";

  const value = useMemo(
    () => ({
      updateReady,
      updateRequired,
      updating,
      applyUpdate,
      installMode,
      promptInstall,
    }),
    [
      updateReady,
      updateRequired,
      updating,
      applyUpdate,
      installMode,
      promptInstall,
    ],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
