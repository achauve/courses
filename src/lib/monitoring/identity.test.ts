import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  OFFLINE_QUEUE_DB,
  OFFLINE_QUEUE_STORE,
  attachMonitor,
  inNewTrace,
  forgetMonitoring,
  identifyMonitoring,
  lastForgetAt,
  monitoringGeneration,
  reportIncident,
  telemetryGeneration,
  shortDeviceId,
  type Monitor,
} from "./identity";

const DSN = "https://public@o0.ingest.example.test/1";

function open(name: string, version?: number): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, version);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(OFFLINE_QUEUE_STORE)) {
        request.result.createObjectStore(OFFLINE_QUEUE_STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Sentry's queue as its offline transport leaves it: envelopes by number. */
async function seedQueue(count: number): Promise<IDBDatabase> {
  const database = await open(OFFLINE_QUEUE_DB, 1);
  const transaction = database.transaction(OFFLINE_QUEUE_STORE, "readwrite");
  for (let key = 1; key <= count; key += 1) {
    transaction.objectStore(OFFLINE_QUEUE_STORE).put(`envelope ${key}`, key);
  }
  await new Promise((resolve) => {
    transaction.oncomplete = resolve;
  });
  return database;
}

function queueSize(database: IDBDatabase): Promise<number> {
  return new Promise((resolve, reject) => {
    const request = database
      .transaction(OFFLINE_QUEUE_STORE, "readonly")
      .objectStore(OFFLINE_QUEUE_STORE)
      .count();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function databaseNames(): Promise<string[]> {
  return (await indexedDB.databases()).map((entry) => entry.name ?? "");
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
  vi.restoreAllMocks();
  await forgetMonitoring();
  await new Promise<void>((resolve) => {
    const request = indexedDB.deleteDatabase(OFFLINE_QUEUE_DB);
    request.onsuccess = request.onerror = request.onblocked = () => resolve();
  });
});

describe("forgetMonitoring", () => {
  it("empties the queue of errors kept offline, while Sentry's own connection is open", async () => {
    const sentryConnection = await seedQueue(3);
    expect(await queueSize(sentryConnection)).toBe(3);

    await forgetMonitoring();

    expect(await queueSize(sentryConnection)).toBe(0);
    sentryConnection.close();
  });

  it("does not create the queue when there is none", async () => {
    await forgetMonitoring();

    expect(await databaseNames()).not.toContain(OFFLINE_QUEUE_DB);
  });

  it("leaves the queue alone without a project address: it is not ours to touch", async () => {
    const sentryConnection = await seedQueue(2);
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    await forgetMonitoring();

    expect(await queueSize(sentryConnection)).toBe(2);
    sentryConnection.close();
  });

  it("never throws when the database cannot be opened, and does not wait for ever", async () => {
    vi.spyOn(indexedDB, "open").mockImplementation(() => {
      throw new Error("blocked");
    });

    await expect(forgetMonitoring()).resolves.toBeUndefined();
  });

  it("gives up on a queue that never answers", async () => {
    vi.useFakeTimers();
    vi.spyOn(indexedDB, "open").mockImplementation(
      () => ({}) as IDBOpenDBRequest,
    );

    const done = forgetMonitoring();
    await vi.advanceTimersByTimeAsync(3500);

    await expect(done).resolves.toBeUndefined();
  });

  it("forgets who was named, and tells Sentry", async () => {
    const monitor: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(monitor);

    await forgetMonitoring();

    expect(monitor.forget).toHaveBeenCalledOnce();
  });
});

describe("the identity", () => {
  it("is given to Sentry when it is already there, and when it arrives later", () => {
    const early: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(early);
    identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
    expect(early.identify).toHaveBeenCalledWith({
      member: "Camille",
      device: "3fa9c1d2",
    });

    const late: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(late);
    expect(late.identify).toHaveBeenCalledWith({
      member: "Camille",
      device: "3fa9c1d2",
    });
  });

  it("is forgotten, so that a monitor attached after a sign-out gets nobody", async () => {
    identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
    await forgetMonitoring();

    const monitor: Monitor = { identify: vi.fn(), forget: vi.fn() };
    attachMonitor(monitor);

    expect(monitor.identify).not.toHaveBeenCalled();
  });

  it("is another sign-out when somebody else is named with none seen between", async () => {
    await forgetMonitoring();
    identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
    const first = telemetryGeneration();

    // The same person again: nothing changes.
    identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
    expect(telemetryGeneration()).toBe(first);

    // Somebody else, from a tab that slept through the sign-out.
    const before = monitoringGeneration();
    identifyMonitoring({ member: "Dominique", device: "9c8b7a6f" });

    expect(monitoringGeneration()).toBe(before + 1);
    expect(telemetryGeneration()).toBe(before + 1);
  });

  it("remembers when it last forgot somebody", async () => {
    const since = Date.now();
    await forgetMonitoring();

    expect(lastForgetAt()).toBeGreaterThanOrEqual(since);
    expect(telemetryGeneration()).toBeUndefined();
  });

  it("is never a reason for a failure", () => {
    attachMonitor({
      identify: () => {
        throw new Error("boom");
      },
      forget: () => {
        throw new Error("boom");
      },
    });

    expect(() =>
      identifyMonitoring({ member: "Camille", device: "3fa9c1d2" }),
    ).not.toThrow();
  });
});

describe("reportIncident", () => {
  const nobody = () => ({ identify: vi.fn(), forget: vi.fn() });
  const incident = { message: "Sync: something", tags: { row_version: 5 } };

  /** The module as the page finds it, before the code of Sentry is loaded. */
  async function beforeSentry() {
    vi.resetModules();
    return import("./identity");
  }

  afterEach(() => {
    attachMonitor(nobody());
  });

  it("goes to Sentry at once when it is there, and never fails", () => {
    const report = vi.fn();
    attachMonitor({ ...nobody(), report });
    reportIncident(incident.message, incident.tags);
    expect(report.mock.calls).toEqual([[incident]]);

    report.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    expect(() => reportIncident("Sync: something")).not.toThrow();
  });

  it("waits for Sentry to be loaded", async () => {
    const identity = await beforeSentry();
    identity.reportIncident(incident.message, incident.tags);
    const report = vi.fn();
    identity.attachMonitor({ ...nobody(), report });
    expect(report.mock.calls).toEqual([[incident]]);
  });

  it("is forgotten by a sign-out before that, and kept by nobody without Sentry", async () => {
    const report = vi.fn();
    const signedOut = await beforeSentry();
    signedOut.reportIncident(incident.message);
    signedOut.forgetIdentity();
    signedOut.attachMonitor({ ...nobody(), report });

    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const without = await beforeSentry();
    without.reportIncident(incident.message);
    without.attachMonitor({ ...nobody(), report });

    expect(report).not.toHaveBeenCalled();
  });
});

describe("inNewTrace", () => {
  afterEach(() => {
    attachMonitor({ identify: vi.fn(), forget: vi.fn() });
  });

  it("only runs the work, once, and returns what it returns, without Sentry", async () => {
    attachMonitor({ identify: vi.fn(), forget: vi.fn() });
    const work = vi.fn(async () => "done");

    await expect(inNewTrace(work)).resolves.toBe("done");
    expect(work).toHaveBeenCalledOnce();
    await expect(
      inNewTrace(async () => {
        throw new Error("sync failed");
      }),
    ).rejects.toThrow("sync failed");
  });

  it("hands the work to Sentry, which runs it in a trace of its own", async () => {
    const inside: boolean[] = [];
    let open = false;
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: async (work) => {
        open = true;
        try {
          return await work();
        } finally {
          open = false;
        }
      },
    });

    const result = await inNewTrace(async () => {
      inside.push(open);
      return 42;
    });

    expect(result).toBe(42);
    expect(inside).toEqual([true]);
  });

  it("runs the work once, without a trace, when Sentry fails before running it", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: () => {
        throw new Error("boom");
      },
    });
    const work = vi.fn(async () => "done");

    await expect(inNewTrace(work)).resolves.toBe("done");
    expect(work).toHaveBeenCalledOnce();
  });

  it("runs the work once, without a trace, when the promise of Sentry fails before running it", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: async () => {
        throw new Error("boom");
      },
    });
    const work = vi.fn(async () => "done");

    await expect(inNewTrace(work)).resolves.toBe("done");
    expect(work).toHaveBeenCalledOnce();
  });

  it("does not run the work twice when the promise of the work fails", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: (work) => work(),
    });
    const work = vi.fn(async () => {
      throw new Error("sync failed");
    });

    await expect(inNewTrace(work)).rejects.toThrow("sync failed");
    expect(work).toHaveBeenCalledOnce();
  });

  it("does not run the work twice when it is the work that throws", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: (work) => work(),
    });
    const work = vi.fn(() => {
      throw new Error("sync failed");
    });

    await expect(inNewTrace(work)).rejects.toThrow("sync failed");
    expect(work).toHaveBeenCalledOnce();
  });
});

describe("shortDeviceId", () => {
  it("is eight hexadecimal characters, stable, and not the identifier", async () => {
    const id = "6b8a3f5e-9d2c-4c1b-8f7a-0e1d2c3b4a59";

    const short = await shortDeviceId(id);

    expect(short).toMatch(/^[0-9a-f]{8}$/);
    expect(await shortDeviceId(id)).toBe(short);
    expect(id).not.toContain(short);
    expect(await shortDeviceId("another-device")).not.toBe(short);
  });
});
