import { afterEach, expect, test, vi } from "vitest";

import { requestPersistentStorage } from "./persistent-storage";

function stubStorage(storage: Partial<StorageManager> | undefined) {
  Object.defineProperty(navigator, "storage", {
    configurable: true,
    value: storage,
  });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, "storage");
});

test("is not persistent when the browser has no storage manager", async () => {
  stubStorage(undefined);

  await expect(requestPersistentStorage()).resolves.toBe(false);
});

test("does not ask again when the storage is already persistent", async () => {
  const persist = vi.fn(() => Promise.resolve(true));
  stubStorage({ persisted: () => Promise.resolve(true), persist });

  await expect(requestPersistentStorage()).resolves.toBe(true);
  expect(persist).not.toHaveBeenCalled();
});

test.each([true, false])(
  "returns the browser's answer (%s)",
  async (granted) => {
    const persist = vi.fn(() => Promise.resolve(granted));
    stubStorage({ persisted: () => Promise.resolve(false), persist });

    await expect(requestPersistentStorage()).resolves.toBe(granted);
    expect(persist).toHaveBeenCalledTimes(1);
  },
);

test("is not persistent when the browser rejects the request", async () => {
  stubStorage({
    persisted: () => Promise.resolve(false),
    persist: () => Promise.reject(new Error("private browsing")),
  });

  await expect(requestPersistentStorage()).resolves.toBe(false);
});
