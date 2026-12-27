import { afterEach, beforeEach, expect, test, vi } from "vitest";

import {
  SERVICE_WORKER_URL,
  startServiceWorker,
  unregisterServiceWorkers,
} from "./service-worker";

class FakeWorker extends EventTarget {
  state: ServiceWorkerState = "installing";
  postMessage = vi.fn();

  setState(state: ServiceWorkerState) {
    this.state = state;
    this.dispatchEvent(new Event("statechange"));
  }
}

class FakeRegistration extends EventTarget {
  installing: FakeWorker | null = null;
  waiting: FakeWorker | null = null;
  active: FakeWorker | null = null;
  update = vi.fn(() => Promise.resolve());
  unregister = vi.fn(() => Promise.resolve(true));

  /** The browser found a new version and starts installing it. */
  startUpdate() {
    const worker = new FakeWorker();
    this.installing = worker;
    this.dispatchEvent(new Event("updatefound"));
    return worker;
  }

  finishInstall(worker: FakeWorker) {
    this.installing = null;
    this.waiting = worker;
    worker.setState("installed");
  }
}

class FakeContainer extends EventTarget {
  controller: object | null = null;
  registration = new FakeRegistration();
  register = vi.fn(() => Promise.resolve(this.registration));
  getRegistrations = vi.fn(() => Promise.resolve([this.registration]));
  /** What the browser holds now: another object once it lost the first. */
  current = this.registration;
  getRegistration = vi.fn(() => Promise.resolve(this.current));

  /** A (new) worker takes control of the page. */
  takeControl(worker: object = {}) {
    this.controller = worker;
    this.dispatchEvent(new Event("controllerchange"));
  }

  /**
   * iOS ended its network process while the app was in the background: the
   * registration the page holds answers nothing any more, and the browser
   * gives another one for the same worker.
   */
  loseRegistration() {
    this.registration.update.mockReturnValue(new Promise<void>(() => {}));
    this.current = new FakeRegistration();
    this.current.active = new FakeWorker();
    this.current.active.state = "activated";
    return this.current;
  }

  /** A version of the app, installed on an earlier visit, serves the page. */
  runExistingVersion() {
    const worker = new FakeWorker();
    worker.state = "activated";
    this.registration.active = worker;
    this.controller = worker;
  }
}

let container: FakeContainer;

/** Lets the registration promise resolve. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function start() {
  const onUpdateReady = vi.fn();
  const reload = vi.fn();
  const handle = startServiceWorker({ onUpdateReady, reload });
  return { handle, onUpdateReady, reload };
}

beforeEach(() => {
  container = new FakeContainer();
  Object.defineProperty(navigator, "serviceWorker", {
    configurable: true,
    value: container,
  });
});

afterEach(() => {
  Reflect.deleteProperty(navigator, "serviceWorker");
  vi.unstubAllGlobals();
  document.head.replaceChildren();
  vi.useRealTimers();
});

test("registers the service worker for the whole site", async () => {
  const { handle } = start();
  await flush();

  expect(container.register).toHaveBeenCalledWith(SERVICE_WORKER_URL, {
    scope: "/",
  });
  handle.dispose();
});

test("does nothing when the browser has no service workers", () => {
  Reflect.deleteProperty(navigator, "serviceWorker");

  const { handle, onUpdateReady } = start();
  handle.applyUpdate();
  handle.dispose();

  expect(onUpdateReady).not.toHaveBeenCalled();
});

test("the first installation is not an update", async () => {
  const { handle, onUpdateReady, reload } = start();
  await flush();

  const worker = container.registration.startUpdate();
  container.registration.finishInstall(worker);
  container.takeControl();

  expect(onUpdateReady).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  handle.dispose();
});

test("the first installation is not an update, whatever the order of its events", async () => {
  const { handle, onUpdateReady } = start();
  await flush();

  // Seen on WebKit under load: the first worker already controls the page
  // when its "installed" state is delivered, while it still shows as waiting.
  const worker = container.registration.startUpdate();
  container.registration.installing = null;
  container.registration.waiting = worker;
  container.controller = worker;
  worker.setState("installed");
  container.takeControl(worker);

  expect(onUpdateReady).not.toHaveBeenCalled();
  handle.dispose();
});

test("a worker that controls the page is not a version waiting", async () => {
  const worker = new FakeWorker();
  container.registration.waiting = worker;
  container.controller = worker;

  const { handle, onUpdateReady } = start();
  await flush();

  expect(onUpdateReady).not.toHaveBeenCalled();
  handle.dispose();
});

test("reports a new version once it is installed and waiting", async () => {
  container.runExistingVersion();
  const { handle, onUpdateReady } = start();
  await flush();

  const worker = container.registration.startUpdate();
  expect(onUpdateReady).not.toHaveBeenCalled();
  container.registration.finishInstall(worker);

  expect(onUpdateReady).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("reports a version that was already waiting before this visit", async () => {
  container.runExistingVersion();
  container.registration.waiting = new FakeWorker();

  const { handle, onUpdateReady } = start();
  await flush();

  expect(onUpdateReady).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("applies the waiting version, then reloads once it controls the page", async () => {
  container.runExistingVersion();
  const waiting = new FakeWorker();
  container.registration.waiting = waiting;
  const { handle, reload } = start();
  await flush();

  handle.applyUpdate();
  expect(waiting.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  expect(reload).not.toHaveBeenCalled();

  container.takeControl();
  container.takeControl();
  expect(reload).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("looks for a new version when the app comes back", async () => {
  vi.useFakeTimers();
  const { handle } = start();
  await vi.advanceTimersByTimeAsync(0);
  const { update } = container.registration;

  window.dispatchEvent(new Event("online"));
  expect(update).toHaveBeenCalledTimes(1);

  // jsdom documents are always "visible".
  document.dispatchEvent(new Event("visibilitychange"));
  expect(update).toHaveBeenCalledTimes(2);

  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(update).toHaveBeenCalledTimes(3);

  handle.dispose();
  window.dispatchEvent(new Event("online"));
  await vi.advanceTimersByTimeAsync(60 * 60 * 1000);
  expect(update).toHaveBeenCalledTimes(3);
});

test("a failed check for a new version is ignored", async () => {
  const { handle } = start();
  await flush();
  container.registration.update.mockRejectedValueOnce(new Error("offline"));

  window.dispatchEvent(new Event("online"));
  await flush();

  handle.dispose();
});

test("stops reporting once disposed", async () => {
  container.runExistingVersion();
  const { handle, onUpdateReady, reload } = start();
  await flush();
  handle.dispose();

  const worker = container.registration.startUpdate();
  container.registration.finishInstall(worker);
  container.takeControl();

  expect(onUpdateReady).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
});

test("unregisters every service worker of the origin", async () => {
  await unregisterServiceWorkers();

  expect(container.registration.unregister).toHaveBeenCalledTimes(1);
});

/**
 * The worker script on the server lists `deployed`; the caches of this device
 * hold `cached`.
 */
function stubFiles(deployed: string[], cached: string[]) {
  const script = deployed.map((file) => `{"url":"${file}"}`).join(",");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(`x=[${script}]`))),
  );
  vi.stubGlobal("caches", {
    match: vi.fn((file: string) =>
      Promise.resolve(cached.includes(file) ? new Response("") : undefined),
    ),
  });
}

const OLD_FILE = "/_next/static/chunks/old.js";
const NEW_FILE = "/_next/static/chunks/new.js";

test("reports a version whose installation began before the registration was known", async () => {
  container.runExistingVersion();
  const worker = container.registration.startUpdate();
  const { handle, onUpdateReady } = start();
  await flush();
  expect(onUpdateReady).not.toHaveBeenCalled();

  container.registration.finishInstall(worker);

  expect(onUpdateReady).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("a first installation begun before the registration was known is not an update", async () => {
  const worker = container.registration.startUpdate();
  const { handle, onUpdateReady } = start();
  await flush();

  container.controller = worker;
  container.registration.finishInstall(worker);
  window.dispatchEvent(new Event("online"));
  await flush();

  expect(onUpdateReady).not.toHaveBeenCalled();
  handle.dispose();
});

test("a check reports a version whose installation was not followed", async () => {
  container.runExistingVersion();
  const { handle, onUpdateReady } = start();
  await flush();
  container.registration.waiting = new FakeWorker();

  window.dispatchEvent(new Event("online"));
  await flush();

  expect(onUpdateReady).toHaveBeenCalled();
  handle.dispose();
});

test.each([
  ["focus", () => new Event("focus")],
  ["pageshow", () => new PageTransitionEvent("pageshow", { persisted: true })],
])(
  "looks for a new version on %s too, once for one return",
  async (_, event) => {
    const { handle } = start();
    await flush();
    const { update } = container.registration;

    window.dispatchEvent(event());
    expect(update).toHaveBeenCalledTimes(1);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(update).toHaveBeenCalledTimes(1);

    handle.dispose();
  },
);

test("reports a new version when the browser lost the registration, without installing it", async () => {
  container.runExistingVersion();
  const { handle, onUpdateReady, reload } = start();
  await flush();
  const current = container.loseRegistration();
  stubFiles([OLD_FILE, NEW_FILE], [OLD_FILE]);

  document.dispatchEvent(new Event("visibilitychange"));
  await flush();

  expect(onUpdateReady).toHaveBeenCalledTimes(1);
  // Installed from here, it would take control without being asked to.
  expect(current.update).not.toHaveBeenCalled();
  expect(reload).not.toHaveBeenCalled();
  handle.dispose();
});

test("reports a version already downloaded that this page does not run", async () => {
  container.runExistingVersion();
  const script = document.createElement("script");
  script.type = "text/plain";
  script.src = `${OLD_FILE}?dpl=1`;
  document.head.append(script);
  const { handle, onUpdateReady } = start();
  await flush();
  container.loseRegistration();
  stubFiles([NEW_FILE], [OLD_FILE, NEW_FILE]);

  document.dispatchEvent(new Event("visibilitychange"));
  await flush();

  expect(onUpdateReady).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test.each([
  ["the same version", () => stubFiles([OLD_FILE], [OLD_FILE])],
  ["another page", () => stubFiles([], [])],
  [
    "an error",
    () =>
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.resolve(new Response(NEW_FILE, { status: 503 }))),
      ),
  ],
  [
    "nothing, offline",
    () =>
      vi.stubGlobal(
        "fetch",
        vi.fn(() => Promise.reject(new TypeError("offline"))),
      ),
  ],
])(
  "reports nothing when the registration is lost and the server answers %s",
  async (_, stub) => {
    container.runExistingVersion();
    const { handle, onUpdateReady } = start();
    await flush();
    container.loseRegistration();
    stub();

    document.dispatchEvent(new Event("visibilitychange"));
    await flush();

    expect(onUpdateReady).not.toHaveBeenCalled();
    handle.dispose();
  },
);

test("applies the new version through the registration the browser holds now", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();
  const current = container.loseRegistration();
  let worker: FakeWorker | undefined;
  current.update.mockImplementation(() => {
    worker = current.startUpdate();
    return Promise.resolve();
  });

  handle.applyUpdate();
  await flush();
  expect(worker).toBeDefined();
  expect(reload).not.toHaveBeenCalled();

  current.finishInstall(worker!);
  expect(worker!.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  expect(reload).not.toHaveBeenCalled();

  worker!.setState("activated");
  container.takeControl(worker);
  expect(reload).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("only reloads when the registration was lost and the new version is active already", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();
  container.loseRegistration();

  handle.applyUpdate();
  await flush();

  expect(reload).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("keeps the page when the update cannot be fetched", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();
  const current = container.loseRegistration();
  current.update.mockRejectedValue(new TypeError("offline"));

  handle.applyUpdate();
  await flush();

  expect(reload).not.toHaveBeenCalled();
  handle.dispose();
});

test("fetches the new version, then applies it, when none is waiting yet", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();
  const { registration } = container;
  let worker: FakeWorker | undefined;
  registration.update.mockImplementation(() => {
    worker = registration.startUpdate();
    return Promise.resolve();
  });

  const applied = handle.applyUpdate();
  await flush();
  registration.finishInstall(worker!);
  expect(worker!.postMessage).toHaveBeenCalledWith({ type: "SKIP_WAITING" });
  worker!.setState("activated");

  expect(await applied).toBe(true);
  expect(reload).toHaveBeenCalledTimes(1);
  handle.dispose();
});

test("says that there is no newer version to apply", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();

  expect(await handle.applyUpdate()).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  handle.dispose();
});

test("says that the update could not be fetched, or not be installed", async () => {
  container.runExistingVersion();
  const { handle, reload } = start();
  await flush();
  const { registration } = container;
  registration.update.mockRejectedValueOnce(new TypeError("offline"));
  expect(await handle.applyUpdate()).toBe(false);

  let worker: FakeWorker | undefined;
  registration.update.mockImplementation(() => {
    worker = registration.startUpdate();
    return Promise.resolve();
  });
  const applied = handle.applyUpdate();
  await flush();
  worker!.setState("redundant");

  expect(await applied).toBe(false);
  expect(reload).not.toHaveBeenCalled();
  handle.dispose();
});
