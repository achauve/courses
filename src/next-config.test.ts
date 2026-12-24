// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load() {
  return (await import("../next.config")).default;
}

describe("next.config (ticket #204)", () => {
  it("is the plain configuration, to the letter, without a project address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    const config = await load();

    expect(config.webpack).toBeUndefined();
    expect(config.rewrites).toBeUndefined();
  });

  // Written into the build, an empty address lets the bundler drop the code of
  // Sentry (and the service worker not precache it); left unset, the code is
  // built in and precached though it never runs.
  it("writes the project address into the build, empty when there is none", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    expect((await load()).env).toEqual({ NEXT_PUBLIC_SENTRY_DSN: "" });

    vi.resetModules();
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
    expect((await load()).env).toMatchObject({
      NEXT_PUBLIC_SENTRY_DSN: "https://public@o0.ingest.example.test/1",
    });
  });

  // The SDK's managed tunnel is set up only for a build on Vercel
  // (`VERCEL`, a `VERCEL_ENV` that is not `development`, and `build` among the
  // arguments). Where it is, it also writes a route handler into `src/app`:
  // should this test ever fail, delete `src/app/sentry-tunnel` (git status).
  it("adds no route and no rewrite for a tunnel, in a build on Vercel", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
    vi.stubEnv("VERCEL", "1");
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SENTRY_AUTH_TOKEN", "");
    const argv = process.argv;
    process.argv = [...argv, "build"];
    try {
      const config = await load();
      const rewrites = await config.rewrites?.();

      expect(JSON.stringify(rewrites ?? [])).not.toContain("x-sentry-envelope");
      expect(JSON.stringify(rewrites ?? [])).not.toContain("sentry");
    } finally {
      process.argv = argv;
    }
  });
});
