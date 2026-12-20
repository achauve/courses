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
  /** Activates the waiting version and reloads the page. */
  applyUpdate: () => void;
  installMode: InstallMode;
  /** Opens the browser's install dialog (`prompt` mode only). */
  promptInstall: () => void;
};

const DEFAULT_VALUE: PwaContextValue = {
  updateReady: false,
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
    serviceWorkerHandle.current?.applyUpdate();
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
    () => ({ updateReady, applyUpdate, installMode, promptInstall }),
    [updateReady, applyUpdate, installMode, promptInstall],
  );

  return <PwaContext.Provider value={value}>{children}</PwaContext.Provider>;
}
