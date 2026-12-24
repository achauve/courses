import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { LocalDbProvider } from "@/lib/local-db/hooks";
import {
  markSessionRefused,
  readDeviceId,
  readSignedInAt,
} from "@/lib/local-db/meta";
import { purgeDevice } from "@/lib/local-db/purge";
import { createTestDb } from "@/lib/local-db/testing";

import { MonitoringIdentity } from "./monitoring-identity";

const identify = vi.hoisted(() => vi.fn());
const forget = vi.hoisted(() => vi.fn());
vi.mock("@/lib/monitoring/identity", async (original) => ({
  ...(await original<typeof import("@/lib/monitoring/identity")>()),
  identifyMonitoring: identify,
  forgetIdentity: forget,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));

let db: LocalDb;

beforeEach(() => {
  identify.mockReset();
  forget.mockReset();
  vi.stubEnv(
    "NEXT_PUBLIC_SENTRY_DSN",
    "https://public@o0.ingest.example.test/1",
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await db.delete();
});

function renderIdentity() {
  render(
    <LocalDbProvider db={db}>
      <MonitoringIdentity />
    </LocalDbProvider>,
  );
}

describe("what Sentry is told of the person (ticket #204)", () => {
  it("names the first name and a short identifier of the device, once signed in", async () => {
    db = createTestDb();
    const deviceId = await readDeviceId(db);

    renderIdentity();

    await waitFor(() => expect(identify).toHaveBeenCalledOnce());
    const [identity] = identify.mock.calls[0]!;
    expect(identity).toEqual({
      member: "Camille",
      device: expect.stringMatching(/^[0-9a-f]{8}$/),
    });
    expect(JSON.stringify(identity)).not.toContain(deviceId);
    expect(JSON.stringify(identity)).not.toContain("@");
  });

  it("names nobody before the sign-in", async () => {
    db = createTestDb({ signedIn: false });
    await readDeviceId(db).catch(() => undefined);

    renderIdentity();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(identify).not.toHaveBeenCalled();
  });

  it("waits for the device to have an identifier, and creates none", async () => {
    db = createTestDb();

    renderIdentity();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(identify).not.toHaveBeenCalled();
    expect(await db.meta.get("deviceId")).toBeUndefined();

    await readDeviceId(db);
    await waitFor(() => expect(identify).toHaveBeenCalledOnce());
  });

  it("does nothing without a project address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    db = createTestDb();
    await readDeviceId(db);

    renderIdentity();
    await new Promise((resolve) => setTimeout(resolve, 50));

    expect(identify).not.toHaveBeenCalled();
  });
});

describe("another tab of the device (ticket #204)", () => {
  it("forgets the person when this device signs out elsewhere, and not when its session is refused", async () => {
    db = createTestDb();
    await readDeviceId(db);
    renderIdentity();
    await waitFor(() => expect(identify).toHaveBeenCalledOnce());
    expect(forget).not.toHaveBeenCalled();

    // The session is refused: the device locks, nobody signed out.
    await markSessionRefused(db, await readSignedInAt(db));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(forget).not.toHaveBeenCalled();

    // A sign-out in another tab empties the same local database.
    await purgeDevice(db, { revocationPending: false });
    await waitFor(() => expect(forget).toHaveBeenCalled());
  });
});
