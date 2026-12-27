/** Built into public/ by scripts/build-service-worker.mjs. */
export const SERVICE_WORKER_URL = "/sw.js";

const SCOPE = "/";

const UPDATE_CHECK_INTERVAL_MS = 60 * 60 * 1000;

/** One return to the app sends several events: they make one check. */
const SAME_RETURN_MS = 1000;

export type ServiceWorkerHandle = {
  /**
   * Activates the version that is waiting, or fetches it first. The page
   * reloads as soon as the new version takes control. False: there is nothing
   * to apply for now (no network, no newer version), the page stays.
   */
  applyUpdate: () => Promise<boolean>;
  /** Looks for a new version now. */
  checkForUpdate: () => void;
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
  applyUpdate: () => Promise.resolve(false),
  checkForUpdate: () => {},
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
 *
 * Over such days iOS may end the network process of the app in the background
 * (ticket #287). The page goes on, its requests too, but the registration it
 * holds is dead: `update()` never settles, no event comes, and a message to
 * the waiting worker is lost. The browser then gives another registration,
 * which does not know this page: a version installed through it would not wait
 * and would take control at once. So the page only compares its files with
 * those of the server (`isPageOutdated`), and installs when asked to.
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

  /** The registration of the browser, when it is no longer the one held. */
  const findNewRegistration = async () => {
    const current = await container.getRegistration(SCOPE);
    return current === registration ? undefined : current;
  };

  const followInstall = () => {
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
  const reloadOnce = () => {
    if (!disposed && !reloading) {
      reloading = true;
      reload();
    }
  };
  const onControllerChange = () => {
    if (controlled) {
      reloadOnce();
    }
    controlled = true;
  };

  const checkNewRegistration = async () => {
    if (
      (await findNewRegistration()) &&
      (await isPageOutdated()) &&
      !disposed
    ) {
      onUpdateReady();
    }
  };

  const checkForUpdate = () => {
    if (!registration) {
      return;
    }
    // Both reject when offline or when the server is unreachable: expected,
    // the next check will do.
    registration.update().then(notifyIfWaiting, () => {});
    checkNewRegistration().catch(() => {});
  };

  let lastReturn = -Infinity;
  const onReturn = () => {
    const now = Date.now();
    if (
      document.visibilityState === "visible" &&
      now - lastReturn >= SAME_RETURN_MS
    ) {
      lastReturn = now;
      checkForUpdate();
    }
  };

  const onPageShow = (event: PageTransitionEvent) => {
    // A page just loaded is not a return: the browser checks by itself.
    if (event.persisted) {
      onReturn();
    }
  };

  const applyUpdate = async (): Promise<boolean> => {
    const waiting = registration?.waiting;
    waiting?.postMessage({ type: "SKIP_WAITING" });
    const current = await container.getRegistration(SCOPE);
    const lost = current !== registration;
    if (waiting && !lost) {
      return true;
    }
    if (!current) {
      return false;
    }
    await current.update();
    const next = current.installing ?? current.waiting;
    if (!next) {
      // Lost, the new version is active already: the page only has to load
      // it. Otherwise the server has no newer version.
      if (lost) {
        reloadOnce();
      }
      return lost;
    }
    return new Promise((resolve) => {
      const advance = () => {
        if (next.state === "installed") {
          next.postMessage({ type: "SKIP_WAITING" });
        } else if (next.state === "activated") {
          reloadOnce();
          resolve(true);
        } else if (next.state === "redundant") {
          resolve(false); // Its installation failed.
        }
      };
      next.addEventListener("statechange", advance);
      advance();
    });
  };

  container.addEventListener("controllerchange", onControllerChange);
  document.addEventListener("visibilitychange", onReturn);
  window.addEventListener("focus", onReturn);
  window.addEventListener("pageshow", onPageShow);
  window.addEventListener("online", checkForUpdate);
  const interval = window.setInterval(checkForUpdate, UPDATE_CHECK_INTERVAL_MS);

  container
    .register(SERVICE_WORKER_URL, { scope: SCOPE })
    .then((newRegistration) => {
      if (disposed) {
        return;
      }
      registration = newRegistration;
      registration.addEventListener("updatefound", followInstall);
      // The browser looks for a version by itself on a page load: it may be
      // installing already, or waiting, from now or from a previous visit.
      followInstall();
      notifyIfWaiting();
    })
    .catch((error: unknown) => {
      console.error("Service worker registration failed", error);
    });

  return {
    // Rejected offline: the notice stays, to be pressed again.
    applyUpdate: () => applyUpdate().catch(() => false),
    checkForUpdate,
    dispose: () => {
      disposed = true;
      container.removeEventListener("controllerchange", onControllerChange);
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("focus", onReturn);
      window.removeEventListener("pageshow", onPageShow);
      window.removeEventListener("online", checkForUpdate);
      window.clearInterval(interval);
      registration?.removeEventListener("updatefound", followInstall);
    },
  };
}

const BUILD_FILES = "/_next/static/";

/**
 * Whether the server has another version than the one this page runs, found
 * without installing anything: the worker script lists the files of its
 * version, whose names change with their content or with the build. Another
 * version either lists files this device does not have, or no longer lists
 * those of the page (it was downloaded already, but never took over).
 */
async function isPageOutdated(): Promise<boolean> {
  const response = await fetch(SERVICE_WORKER_URL, { cache: "no-store" });
  if (!response.ok) {
    return false;
  }
  const listed = new Set(
    (await response.text()).match(/\/_next\/static\/[^"'`]+/g),
  );
  if (listed.size === 0) {
    return false; // Not our script: the sign-in page of a public network.
  }
  const paths = Array.from(document.scripts, ({ src }) =>
    src ? new URL(src).pathname : "",
  );
  if (paths.some((path) => path.startsWith(BUILD_FILES) && !listed.has(path))) {
    return true;
  }
  const cached = await Promise.all(
    Array.from(listed, (file) => caches.match(file)),
  );
  return cached.includes(undefined);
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
