/**
 * Loaded once by Next.js when the server starts (ticket #200). It registers
 * OpenTelemetry, so that Vercel shows the traces of the requests, and of the
 * calls to the database that `src/db/traced-pool.ts` adds to them.
 *
 * Node.js only: nothing of this reaches the browser, the service worker or
 * the edge runtime. If the registration fails, the server starts without
 * traces: observing the application never keeps it from running.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  try {
    const { registerOTel } = await import("@vercel/otel");
    registerOTel({ serviceName: "courses" });
  } catch {
    console.error("Tracing: the registration failed, traces are off");
  }
}
