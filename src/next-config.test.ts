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

describe("next.config, Content-Security-Policy (ticket #218)", () => {
  async function everyPathHeaders(): Promise<Record<string, string>> {
    const config = await load();
    const rules = (await config.headers?.()) ?? [];
    const rule = rules.find((entry) => entry.source === "/:path*");
    return Object.fromEntries(
      (rule?.headers ?? []).map(({ key, value }) => [key, value]),
    );
  }

  it("sends the policy in report-only mode, on every path, in a production build", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://abc123@o1.ingest.example.test/42",
    );

    const headers = await everyPathHeaders();

    expect(headers["Content-Security-Policy-Report-Only"]).toContain(
      "connect-src 'self' https://o1.ingest.example.test;",
    );
    expect(headers["Content-Security-Policy-Report-Only"]).toContain(
      "report-uri https://o1.ingest.example.test/api/42/security/?sentry_key=abc123",
    );
    // What is enforced apart, and only that.
    expect(headers["Content-Security-Policy"]).toBe("frame-ancestors 'none'");
  });

  it("names the environment and the release of the build in the report address", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://abc123@o1.ingest.example.test/42",
    );
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "0a1b2c3d");

    const policy = (await everyPathHeaders())[
      "Content-Security-Policy-Report-Only"
    ];

    expect(policy).toContain(
      "report-uri https://o1.ingest.example.test/api/42/security/?sentry_key=abc123&sentry_environment=production&sentry_release=0a1b2c3d",
    );
  });

  it("leaves the release out of the report address when the build has none", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://abc123@o1.ingest.example.test/42",
    );
    vi.stubEnv("VERCEL_GIT_COMMIT_SHA", "");

    const policy = (await everyPathHeaders())[
      "Content-Security-Policy-Report-Only"
    ];

    expect(policy).not.toContain("sentry_release");
  });

  it("has no report address and no Sentry origin without a project address", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    const policy = (await everyPathHeaders())[
      "Content-Security-Policy-Report-Only"
    ];

    expect(policy).toContain("connect-src 'self';");
    expect(policy).not.toContain("report-uri");
  });

  it("goes on with a project address that cannot be read, without repeating it", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "http://secret-key@host.example.test/x",
    );
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);

    const policy = (await everyPathHeaders())[
      "Content-Security-Policy-Report-Only"
    ];

    expect(policy).not.toContain("report-uri");
    expect(warn).toHaveBeenCalledOnce();
    expect(JSON.stringify(warn.mock.calls)).not.toContain("secret-key");
    warn.mockRestore();
  });

  it("is not sent by the development server, which needs eval and a websocket", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://abc123@o1.ingest.example.test/42",
    );

    const headers = await everyPathHeaders();

    expect(headers["Content-Security-Policy-Report-Only"]).toBeUndefined();
    expect(headers["Content-Security-Policy"]).toBe("frame-ancestors 'none'");
  });
});
