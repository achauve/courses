/**
 * Sentry in the browser (ticket #204): errors that nobody caught, promises
 * that were rejected, and the trail of actions before them; the traces of the
 * page loads, of the navigations and of the calls to our own routes; and the
 * console as logs. No replay of the screen, no session tracking, and no
 * console in the trail of actions.
 *
 * This file is a chunk of its own: `src/instrumentation-client.ts` imports it
 * only when the environment gives a project address (`NEXT_PUBLIC_SENTRY_DSN`).
 * It lands in `.next/static/chunks/`, which the service worker precaches, so
 * that it loads without network like the rest of the application.
 *
 * Sentry never gets in the way: whatever fails here is swallowed.
 */
import * as Sentry from "@sentry/nextjs";

import { consoleLogsIntegration } from "./console-logs";
import {
  attachMonitor,
  lastForgetAt,
  monitoringGeneration,
  telemetryGeneration,
} from "./identity";
import {
  SIGN_IN_PATH,
  scrubBreadcrumb,
  scrubBrowserEvent,
  scrubUrl,
} from "./scrub";
import {
  TIMED_OUT_ATTRIBUTE,
  dropOutdatedTelemetry,
  holdsAnError,
  scrubBrowserLog,
  scrubBrowserSpan,
} from "./scrub-telemetry";

/** The integrations kept among the defaults: errors and their causes only. */
const KEPT_INTEGRATIONS = new Set([
  "EventFilters",
  "FunctionToString",
  "BrowserApiErrors",
  "GlobalHandlers",
  "LinkedErrors",
  "Dedupe",
  // Names the files of the build as the source maps know them.
  "NextjsClientStackFrameNormalization",
]);

/** The offline queue holds at most this many envelopes. */
const MAX_QUEUED = 20;

function onSignInScreen(): boolean {
  try {
    return window.location.pathname === SIGN_IN_PATH;
  } catch {
    return false;
  }
}

const offlineTransport = Sentry.makeBrowserOfflineTransport(
  Sentry.makeFetchTransport,
);

type TransportOptions = Parameters<typeof offlineTransport>[0];

/**
 * The transport: errors met offline wait in IndexedDB, in a database of their
 * own that the synchronisation never reads, and leave when the network is
 * back. Only errors wait: the spans and the logs made without a network are
 * lost, so that they never push an error out of the queue of 20. The sign-out
 * an envelope was made before is remembered: an envelope that was being sent
 * while the person signed out is not put back in the queue. The spans and the
 * logs of before a sign-out, or made while nobody was signed in, are taken out
 * of the envelope on its way to the network, whenever the SDK flushes its
 * buffers.
 */
function makeTransport(options: TransportOptions) {
  const started = monitoringGeneration();
  const madeAt = new WeakMap<object, number>();
  const inner = offlineTransport({
    ...options,
    maxQueueSize: MAX_QUEUED,
    flushAtStartup: true,
    shouldStore: (envelope) =>
      holdsAnError(envelope) &&
      (madeAt.get(envelope) ?? started) === monitoringGeneration(),
  });
  return {
    ...inner,
    send: (envelope: Parameters<typeof inner.send>[0]) => {
      // Nobody signed in: only the errors go, as they always did.
      const outgoing = dropOutdatedTelemetry(envelope, telemetryGeneration());
      if (outgoing === undefined) return Promise.resolve({});
      madeAt.set(outgoing, monitoringGeneration());
      return inner.send(outgoing);
    },
  };
}

/**
 * Names the page the error happened on, by its path alone. The integration
 * that would do it (`HttpContext`) also reads the headers, so it is not
 * kept: nothing else of the request is set.
 */
export function withPage<T extends { request?: { url?: string } }>(
  event: T,
): T {
  try {
    if (event.request?.url) return event;
    return { ...event, request: { url: scrubUrl(window.location.pathname) } };
  } catch {
    return event;
  }
}

/**
 * Tells Sentry that the App Router starts a navigation (`onRouterTransitionStart`
 * of `src/instrumentation-client.ts`). Next.js 16 does not go through the
 * methods of the router that the SDK would patch: without this call no
 * navigation is ever seen, and the trace of the page load never ends.
 */
export function captureNavigation(url: string, navigationType: string): void {
  try {
    Sentry.captureRouterTransitionStart(url, navigationType);
  } catch {
    // Sentry never gets in the way of a navigation.
  }
}

/**
 * Says on the span of a request that the device gave up on it for lack of an
 * answer (ticket #322): that fact alone, on the span the SDK makes anyway, so
 * that these requests can be counted. The reason of the abort tells it from
 * any other. The SDK ends the span as soon as the request fails: it is said
 * when the signal is aborted, just before.
 */
function markTimedOutRequests(): void {
  Sentry.getClient()?.on("beforeOutgoingRequestSpan", (span, { input }) => {
    try {
      const { signal } = ((input as unknown[])[1] ?? {}) as RequestInit;
      signal?.addEventListener("abort", () => {
        if ((signal.reason as Error | undefined)?.name === "TimeoutError") {
          span.setAttribute(TIMED_OUT_ATTRIBUTE, true);
        }
      });
    } catch {
      // Sentry never gets in the way of a request.
    }
  });
}

/** Starts Sentry. Does nothing without a project address. */
export function startBrowserMonitoring(): void {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  try {
    Sentry.init({
      dsn,
      environment: "production",
      // Version 11 has no `sendDefaultPii`: `dataCollection` replaces it, and
      // everything it lists is off. The person is named by `setUser` alone.
      dataCollection: {
        userInfo: false,
        cookies: false,
        httpHeaders: false,
        httpBodies: [],
        urlQueryParams: false,
        databaseQueryData: false,
      },
      // No sessions, no replay. Spans and logs: see below.
      integrations: (defaults) => [
        ...defaults.filter((integration) =>
          KEPT_INTEGRATIONS.has(integration.name),
        ),
        // The trail of actions: a click keeps its selector only (see
        // `scrubBreadcrumb`). In this version of the SDK the console is not
        // an option of this integration (it has none) but an integration of
        // its own, `Console`, which is left out of the kept list above: the
        // console is never wrapped. The test checks both.
        Sentry.breadcrumbsIntegration({
          // Only the classes of an element name it: any other attribute (an
          // id, a title, a label) may hold what the household wrote.
          dom: {
            maskAttribute: (key, value) => (key === "class" ? value : ""),
          },
          fetch: true,
          history: true,
          xhr: true,
          sentry: false,
        }),
        // The page loads, the navigations and the calls to our own routes,
        // with the timings of each request, the long tasks and frames, and
        // the interactions (INP). Whatever such a span says of an element or
        // a script is cleaned (see `scrub-telemetry.ts`). Left out: the spans
        // of resources (scripts, styles, images: the application is
        // precached, they carry no information), and the link to the
        // previous trace (links never leave).
        Sentry.browserTracingIntegration({
          ignoreResourceSpans: [
            "resource.script",
            "resource.css",
            "resource.img",
            "resource.link",
            "resource.other",
          ],
          enableLongTask: true,
          enableLongAnimationFrame: true,
          enableInp: true,
          enableHTTPTimings: true,
          linkPreviousTrace: "off",
        }),
        // The console, as logs: the sentence the code wrote, cleaned like the
        // message of an error; the other arguments are told by their kind
        // (see `console-logs.ts`).
        consoleLogsIntegration(),
      ],
      tracesSampleRate: 1,
      // The headers of the trace go to our own routes and to nothing else:
      // an address that starts with `/api/` on this origin. `traceparent` is
      // the one the server reads; `sentry-trace` and `baggage` come with it.
      tracePropagationTargets: [/^\/api\//],
      propagateTraceparent: true,
      beforeSendSpan: (span) =>
        scrubBrowserSpan(span, {
          generation: telemetryGeneration(),
          onSignInScreen: onSignInScreen(),
          signedOutAt: lastForgetAt(),
        }),
      beforeSendLog: (log) =>
        scrubBrowserLog(log, {
          generation: telemetryGeneration(),
          onSignInScreen: onSignInScreen(),
        }),
      maxBreadcrumbs: 30,
      beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
      beforeSend: (event) =>
        scrubBrowserEvent(withPage(event), {
          onSignInScreen: onSignInScreen(),
        }),
      transport: makeTransport,
    });
    markTimedOutRequests();
    attachMonitor({
      identify: ({ member, device }) => {
        Sentry.setUser({ id: device, username: member });
      },
      forget: () => {
        Sentry.setUser(null);
        Sentry.getCurrentScope().clearBreadcrumbs();
        Sentry.getIsolationScope().clearBreadcrumbs();
      },
      newTrace: (work) => Sentry.startNewTrace(work),
      report: ({ message, tags }) => {
        Sentry.captureMessage(message, { level: "error", tags });
      },
    });
  } catch {
    // Sentry that cannot start leaves the application as it is.
  }
}
