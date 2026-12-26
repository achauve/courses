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
import { config } from "zod";

// Zod compiles a faster parser for each object schema, with `new Function`,
// after trying whether it may. A page under a Content-Security-Policy reports
// that attempt as a violation even though zod catches the refusal, once per
// page load and device (ticket #218). Without the compiled parsers, schemas
// parse the same way; the payloads here are small. This is synchronous, at the
// top of the first client file, so it runs before any schema is built.
config({ jitless: true });

let monitoring: typeof import("@/lib/monitoring/browser") | undefined;

if (process.env.NEXT_PUBLIC_SENTRY_DSN) {
  import("@/lib/monitoring/browser")
    .then((loaded) => {
      monitoring = loaded;
      loaded.startBrowserMonitoring();
    })
    .catch(() => {
      // Blocked, unreachable or broken: the application goes on without it.
    });
}

/**
 * Called by the App Router when a navigation starts. It hands it to Sentry
 * once its chunk is loaded, and does nothing before that, or without a
 * project address: this file never imports Sentry itself, so that the
 * first load carries none of it.
 */
export function onRouterTransitionStart(
  url: string,
  navigationType: string,
): void {
  try {
    monitoring?.captureNavigation(url, navigationType);
  } catch {
    // A navigation is never held back by what observes it.
  }
}
