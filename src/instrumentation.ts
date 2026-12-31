/**
 * Loaded once by Next.js when the server starts (ticket #200). It registers
 * OpenTelemetry, so that Vercel shows the traces of the requests, and of the
 * calls to the database that `src/db/traced-pool.ts` adds to them.
 *
 * Node.js only: nothing of this reaches the browser, the service worker or
 * the edge runtime. If the registration fails, the server starts without
 * traces: observing the application never keeps it from running. It also
 * starts Sentry (ticket #204): the errors, the logs and the spans of the five
 * routes. There is one tracer provider, the one registered here; when the
 * environment gives a project address, it is given a second span processor,
 * next to the one of Vercel, that sends a cleaned copy of the spans to Sentry.
 *
 * Before all that, a production server off Vercel checks its variables, and
 * stops when one is missing or wrong (ticket #325). On Vercel the build has
 * done it, and nothing runs here.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NODE_ENV === "production" && !process.env.VERCEL_ENV) {
    const { stopUnlessComplete } = await import("./server/startup-check");
    stopUnlessComplete(process.env);
  }
  try {
    const { registerOTel } = await import("@vercel/otel");
    const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
    const sentry = dsn
      ? (
          await import("./server/observability/sentry-spans")
        ).createSentrySpanProcessor(dsn)
      : undefined;
    registerOTel({
      serviceName: "courses",
      // "auto" is what `@vercel/otel` does without this option: Vercel's own.
      ...(sentry === undefined ? {} : { spanProcessors: ["auto", sentry] }),
    });
  } catch {
    console.error("Tracing: the registration failed, traces are off");
  }
  // Sentry (ticket #204) comes after OpenTelemetry, so that it finds the
  // tracer provider of `@vercel/otel` in place, and only when the
  // environment gives a project address: without one it is not even loaded.
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return;
  try {
    await import("./server/observability/sentry-server");
  } catch {
    console.error("Errors: Sentry could not start, errors are not reported");
  }
}
