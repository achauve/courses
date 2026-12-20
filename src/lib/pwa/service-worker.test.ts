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

  /** A (new) worker takes control of the page. */
  takeControl(worker: object = {}) {
    this.controller = worker;
    this.dispatchEvent(new Event("controllerchange"));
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
