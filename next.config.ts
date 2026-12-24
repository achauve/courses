import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sentry (ticket #204): the project address is written into the build, empty
  // when there is none, so that the build leaves out the code of Sentry (and
  // the service worker does not precache it) rather than carry it unused.
  env: { NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN ?? "" },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        // A private application: no search engine should list it, whatever
        // the page (the sign-in page is public, the rest is the app shell).
        // robots.txt asks crawlers to stay away; this header is what keeps a
        // page out of the results when one finds it anyway.
        source: "/:path*",
        headers: [
          { key: "X-Robots-Tag", value: "noindex, nofollow, noarchive" },
        ],
      },
      {
        // The browser must always revalidate the service worker script, or a
        // new deployment could go unnoticed.
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
    ];
  },
};

/**
 * Sentry (ticket #204) takes part in the build only when the environment gives
 * a project address: without one (a development machine, the CI) the
 * configuration is the one above, to the letter, and nothing of Sentry is
 * built in.
 *
 * What the options do, one by one. The ones that switch off are there because
 * the errors of the server reach Sentry by a single entry point
 * (`src/server/observability/failure-report.ts`), the spans of the server
 * come from OpenTelemetry (`src/server/observability/sentry-spans.ts`), and
 * nothing else may wrap the routes:
 * - `autoInstrument: false` and `buildTimeInstrumentation: false`: no wrapper
 *   around the routes, the server components or the proxy, at build time;
 * - `routeManifestInjection: false`: no list of the routes in the browser
 *   bundle (the routes of the application have no parameter: a page is named
 *   by its path);
 * - `bundleSizeOptimizations`: the debug messages are left out of the bundle.
 *   The code of tracing is kept: the browser traces its page loads, its
 *   navigations and its calls to our own routes;
 * - `telemetry: false`: the build does not report to Sentry about itself;
 * - `sourcemaps`: uploaded only with `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and
 *   `SENTRY_PROJECT` (all three come from Vercel, none is required), and
 *   deleted from the build afterwards; `widenClientFileUpload` covers every
 *   chunk, not only the main ones; a failed upload is a warning, never a
 *   failed deployment (`errorHandler`);
 * - `release`: the commit of the deployment, the same name for the browser,
 *   the server and the source maps.
 * - `tunnelRoute: false`: no tunnel. Left undefined, the SDK would add, on
 *   Vercel, a public route (`/sentry-tunnel`) and a rewrite of every request
 *   with an envelope content type. The browser talks to Sentry directly, and
 *   the service worker neither caches nor routes these requests.
 */
function withMonitoring(config: NextConfig): NextConfig {
  if (!process.env.NEXT_PUBLIC_SENTRY_DSN) return config;
  return withSentryConfig(config, {
    org: process.env.SENTRY_ORG,
    project: process.env.SENTRY_PROJECT,
    authToken: process.env.SENTRY_AUTH_TOKEN,
    release: { name: process.env.VERCEL_GIT_COMMIT_SHA },
    tunnelRoute: false,
    telemetry: false,
    silent: true,
    errorHandler: (error) => {
      console.warn(`Sentry: the build step failed (${error.name}), going on`);
    },
    autoInstrument: false,
    buildTimeInstrumentation: false,
    routeManifestInjection: false,
    widenClientFileUpload: true,
    sourcemaps: {
      upload: Boolean(process.env.SENTRY_AUTH_TOKEN),
      delete: true,
    },
    bundleSizeOptimizations: {
      excludeDebugStatements: true,
    },
  });
}

export default withMonitoring(nextConfig);
