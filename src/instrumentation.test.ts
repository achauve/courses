// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const order: string[] = [];
const registered: unknown[] = [];
const processor = { name: "sentry-processor" };

vi.mock("@vercel/otel", () => ({
  registerOTel: (options: unknown) => {
    order.push("otel");
    registered.push(options);
  },
}));
vi.mock("./server/observability/sentry-spans", () => ({
  createSentrySpanProcessor: () => processor,
}));
vi.mock("./server/observability/sentry-server", () => {
  order.push("sentry");
  return {};
});

afterEach(() => {
  order.length = 0;
  registered.length = 0;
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
    // Vercel's own processors only: no option is given.
    expect(registered).toEqual([{ serviceName: "courses" }]);
  });

  it("starts Sentry after OpenTelemetry's registration, with an address", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );

    await register();

    expect(order).toEqual(["otel", "sentry"]);
    // The processor of Sentry comes next to Vercel's ("auto"), not instead.
    expect(registered).toEqual([
      { serviceName: "courses", spanProcessors: ["auto", processor] },
    ]);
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
