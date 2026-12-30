import { withSentryConfig } from "@sentry/nextjs/config";
import type { NextConfig } from "next";

import {
  contentSecurityPolicy,
  sentryEndpoints,
} from "./src/server/security/content-security-policy";

/**
 * Security headers of every response (ticket #218, first part: the ones that
 * cannot break a screen). The Content-Security-Policy that would restrict
 * scripts and requests is sent apart, in report-only mode (`policyHeaders`).
 * What each one does, and how to change it: `docs/deployment.md`,
 * « En-têtes de sécurité ».
 *
 * - `X-Content-Type-Options`: the browser trusts the declared type of a file.
 * - `Referrer-Policy`: the address of a page goes to no other site (the calls
 *   to Sentry, the links to recipes); our own routes read `Origin`, not
 *   `Referer`.
 * - `Permissions-Policy`: the browser features the application does not use
 *   are closed to it, and to anything it might embed.
 * - `X-Frame-Options` and `frame-ancestors`: no other site may show a page of
 *   the application in a frame. Both say it, for the browsers that know only
 *   one. This is the only directive of a Content-Security-Policy sent now.
 * - `Cross-Origin-Opener-Policy`: a page opened from another site does not
 *   share its window group with the application; the application opens no
 *   window of its own.
 */

/**
 * The Content-Security-Policy, in report-only mode (ticket #218, second part):
 * the browser applies nothing and reports what the policy would have refused.
 * Only in a production build, which is what the end-to-end tests run: the
 * development server needs `eval`, a websocket and inline code that the policy
 * rightly refuses, and would fill the console with violations. A project
 * address that cannot be read gives a policy without Sentry and without report
 * address (and a warning that does not repeat the address): the build goes on,
 * since the SDK would not be able to send anything with it either.
 * Enforcing it is a change of the header name. See
 * `src/server/security/content-security-policy.ts` and
 * `docs/deployment.md`.
 */
function policyHeaders(): { key: string; value: string }[] {
  if (process.env.NODE_ENV !== "production") return [];
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (dsn && !sentryEndpoints(dsn)) {
    console.warn(
      "NEXT_PUBLIC_SENTRY_DSN is not a readable project address: the Content-Security-Policy has no Sentry origin and no report address.",
    );
  }
  return [
    {
      key: "Content-Security-Policy-Report-Only",
      value: contentSecurityPolicy(dsn, {
        // The same release as the SDK and the source maps (`withMonitoring`),
        // and the environment both SDKs name.
        environment: "production",
        release: process.env.VERCEL_GIT_COMMIT_SHA,
      }),
    },
  ];
}

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "same-origin" },
  {
    key: "Permissions-Policy",
    value: [
      "accelerometer",
      "camera",
      "display-capture",
      "geolocation",
      "gyroscope",
      "magnetometer",
      "microphone",
      "payment",
      "usb",
    ]
      .map((feature) => `${feature}=()`)
      .join(", "),
  },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
];

const nextConfig: NextConfig = {
  // Sentry (ticket #204): the project address is written into the build, empty
  // when there is none, so that the build leaves out the code of Sentry (and
  // the service worker does not precache it) rather than carry it unused.
  env: { NEXT_PUBLIC_SENTRY_DSN: process.env.NEXT_PUBLIC_SENTRY_DSN ?? "" },
  // The framework does not announce itself in a header.
  poweredByHeader: false,
  // Only the Docker image asks for it (Dockerfile, docs/self-hosting.md): the
  // build then also writes a standalone server, with the files it needs and
  // nothing else. Without the variable the build is the same as ever, the one
  // of Vercel, of `pnpm start` and of the end-to-end tests.
  ...(process.env.NEXT_OUTPUT === "standalone"
    ? { output: "standalone" as const }
    : {}),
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
          ...securityHeaders,
          ...policyHeaders(),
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
