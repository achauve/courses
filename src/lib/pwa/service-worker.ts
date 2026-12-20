/** Built into public/ by scripts/build-service-worker.mjs. */
export const SERVICE_WORKER_URL = "/sw.js";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export type ServiceWorkerHandle = {
  /**
   * Activates the version that is waiting. The page reloads as soon as the
   * new version takes control.
   */
  applyUpdate: () => void;
  /** Stops listening. The service worker itself stays registered. */
  dispose: () => void;
};

type StartOptions = {
  /** Called when a new version is installed and waiting to be activated. */
  onUpdateReady: () => void;
  /** Reloads the page. Replaceable in tests. */
  reload?: () => void;
};

const NOOP_HANDLE: ServiceWorkerHandle = {
  applyUpdate: () => {},
  dispose: () => {},
};

/**
 * Registers the service worker and keeps it up to date.
 *
 * A new deployment is looked for on every page load (browser behavior), every
 * time the app comes back to the foreground or online, and every hour while it
 * stays open: an installed app can live for days without a page load. The new
 * version then waits; it is activated by `applyUpdate`, or by the browser once
 * the app has been fully closed.
 */
export function startServiceWorker({
  onUpdateReady,
  reload = () => window.location.reload(),
}: StartOptions): ServiceWorkerHandle {
  if (!("serviceWorker" in navigator)) {
    return NOOP_HANDLE;
  }

  const container = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration | undefined;
  let disposed = false;

  const notifyIfWaiting = () => {
    const waiting = registration?.waiting;
    // Without a controller, the waiting worker is the first install: it
    // activates on its own and there is nothing to update from. A worker
    // that already controls the page is not waiting for anything either.
    if (
      !disposed &&
      waiting &&
      container.controller &&
      container.controller !== waiting
    ) {
      onUpdateReady();
    }
  };

  const onUpdateFound = () => {
    const installing = registration?.installing;
    // Whether this install replaces a version is known now, not later:
    // WebKit can let the first worker take control of the page before it
    // delivers the "installed" state, which then looks like an update.
    if (!installing || !registration?.active) {
      return;
    }
    installing.addEventListener("statechange", () => {
      if (installing.state === "installed") {
        notifyIfWaiting();
      }
    });
  };

  // Reload when a new version replaces the one that served this page, so the
  // page never keeps running the code of an older build. The first worker
  // taking control of a page that had none is not an update.
  let controlled = container.controller !== null;
  let reloading = false;
  const onControllerChange = () => {
    if (controlled && !reloading) {
      reloading = true;
      reload();
    }
    controlled = true;
  };

  const checkForUpdate = () => {
    // Rejects when offline or when the server is unreachable: expected, the
    // next check will do.
    registration?.update().catch(() => {});
  };

  const onVisibilityChange = () => {
    if (document.visibilityState === "visible") {
      checkForUpdate();
    }
  };

  container.addEventListener("controllerchange", onControllerChange);
  document.addEventListener("visibilitychange", onVisibilityChange);
  window.addEventListener("online", checkForUpdate);
  const interval = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);

  container
    .register(SERVICE_WORKER_URL, { scope: "/" })
    .then((newRegistration) => {
      if (disposed) {
        return;
      }
      registration = newRegistration;
      registration.addEventListener("updatefound", onUpdateFound);
      // A version may already be waiting from a previous visit.
      notifyIfWaiting();
    })
    .catch((error: unknown) => {
      console.error("Service worker registration failed", error);
    });

  return {
    applyUpdate: () => {
      registration?.waiting?.postMessage({ type: "SKIP_WAITING" });
    },
    dispose: () => {
      disposed = true;
      container.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("online", checkForUpdate);
      window.clearInterval(interval);
      registration?.removeEventListener("updatefound", onUpdateFound);
    },
  };
}

/**
 * Removes the service worker of this origin, if any. Used in development,
 * where a worker left by a production build on the same `localhost` port
 * would keep serving that build from its cache.
 */
export async function unregisterServiceWorkers(): Promise<void> {
  if (!("serviceWorker" in navigator)) {
    return;
  }
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(
    registrations.map((registration) => registration.unregister()),
  );
}
