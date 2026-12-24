/**
 * Loaded once by Next.js when the server starts (ticket #200). It registers
 * OpenTelemetry, so that Vercel shows the traces of the requests, and of the
 * calls to the database that `src/db/traced-pool.ts` adds to them.
 *
 * Node.js only: nothing of this reaches the browser, the service worker or
 * the edge runtime. If the registration fails, the server starts without
 * traces: observing the application never keeps it from running. It also
 * starts Sentry, for the errors of the five routes (ticket #204).
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { registerOTel } = await import("@vercel/otel");
    registerOTel({ serviceName: "courses" });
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
