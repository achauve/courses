// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

import { POST as pull } from "@/app/api/sync/pull/route";
import { POST as push } from "@/app/api/sync/push/route";
import { newId } from "@/lib/model/ids";
import { SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import { createSyncRoutes, type Connect } from "@/server/sync/http";

import { DEV_SESSION, UnauthenticatedError, requireSession } from "./session";

const request = (path = "/api/sync/pull", body: unknown = {}) =>
  new Request(`https://courses.example${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("requireSession, until authentication exists (#10)", () => {
  it.each(["development", "test"])(
    "accepts the development identity in %s",
    async (environment) => {
      vi.stubEnv("NODE_ENV", environment);

      await expect(requireSession(request())).resolves.toEqual(DEV_SESSION);
    },
  );

  it.each([
    ["production", "production"],
    ["an unknown environment", "staging"],
    ["an empty environment", ""],
    ["no environment at all", undefined],
  ])("refuses everything in %s", async (_name, environment) => {
    vi.stubEnv("NODE_ENV", environment);

    await expect(requireSession(request())).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  });

  it("is not fooled by what the request claims", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const forged = new Request("http://localhost:3000/api/sync/pull", {
      method: "POST",
      headers: {
        host: "localhost:3000",
        cookie: `session=${DEV_SESSION.userId}`,
        authorization: `Bearer ${DEV_SESSION.userId}`,
        "x-user-id": DEV_SESSION.userId,
        "x-forwarded-host": "localhost",
        "x-node-env": "development",
      },
    });

    await expect(requireSession(forged)).rejects.toBeInstanceOf(
      UnauthenticatedError,
    );
  });
});

describe("sync routes in production", () => {
  const validBodies = {
    push: {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: newId(),
      mutations: [],
    },
    pull: { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
  };

  it.each(["push", "pull"] as const)(
    "%s answers 401 before reading anything or opening the database",
    async (route) => {
      vi.stubEnv("NODE_ENV", "production");
      const connect = vi.fn<Connect>();
      const routes = createSyncRoutes(connect);
      const incoming = request(`/api/sync/${route}`, validBodies[route]);
      const readBody = vi.spyOn(incoming, "json");

      const response = await routes[route](incoming);

      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthenticated" });
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(readBody).not.toHaveBeenCalled();
      expect(connect).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["push", push],
    ["pull", pull],
  ] as const)(
    "the %s route file itself refuses in production",
    async (route, handler) => {
      vi.stubEnv("NODE_ENV", "production");
      // No database is configured here: reaching it would not answer 401.
      vi.stubEnv("DATABASE_URL", undefined);

      const response = await handler(
        request(`/api/sync/${route}`, validBodies[route]),
      );

      expect(response.status).toBe(401);
    },
  );

  it("refuses a request without a body the same way", async () => {
    vi.stubEnv("NODE_ENV", "production");
    const routes = createSyncRoutes(vi.fn<Connect>());

    const response = await routes.push(
      new Request("https://courses.example/api/sync/push", { method: "POST" }),
    );

    expect(response.status).toBe(401);
  });
});
