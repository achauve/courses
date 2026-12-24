/**
 * Runs in the browser before the application is interactive (Next.js
 * `instrumentation-client`). It starts Sentry (ticket #204) when the
 * environment gives a project address, and does nothing otherwise: no code
 * of Sentry is loaded, nothing is sent. The code of Sentry is a chunk of its
 * own, loaded here by a dynamic import, and the service worker precaches it
 * with the other files of the build.
 *
 * Whatever goes wrong here stays here: the application starts all the same.
 */
if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  import("@/lib/monitoring/browser")
    .then((monitoring) => monitoring.startBrowserMonitoring())
    .catch(() => {
      // Blocked, unreachable or broken: the application goes on without it.
    });
}

// A module, so that it can be imported by its test.
export {};
