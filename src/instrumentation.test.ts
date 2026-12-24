// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];

vi.mock("@vercel/otel", () => ({
  registerOTel: () => {
    order.push("otel");
  },
}));
vi.mock("./server/observability/sentry-server", () => {
  order.push("sentry");
  return {};
});

afterEach(() => {
  order.length = 0;
  vi.unstubAllEnvs();
  vi.resetModules();
  vi.restoreAllMocks();
});

async function register() {
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  const { register: run } = await import("./instrumentation");
  await run();
}

describe("register", () => {
  it("loads nothing of Sentry without a project address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    await register();

    expect(order).toEqual(["otel"]);
  });

  it("starts Sentry after OpenTelemetry's registration, with an address", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );

    await register();

    expect(order).toEqual(["otel", "sentry"]);
  });

  it("does nothing outside the Node.js runtime", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register: run } = await import("./instrumentation");

    await run();

    expect(order).toEqual([]);
  });
});
