/**
 * Sentry in the browser (ticket #204): errors that nobody caught, promises
 * that were rejected, and the trail of actions before them. No replay of the
 * screen, no measure of slowness, no session tracking, no console.
 *
 * This file is a chunk of its own: `src/instrumentation-client.ts` imports it
 * only when the environment gives a project address (`NEXT_PUBLIC_SENTRY_DSN`).
 * It lands in `.next/static/chunks/`, which the service worker precaches, so
 * that it loads without network like the rest of the application.
 *
 * Sentry never gets in the way: whatever fails here is swallowed.
 */
import * as Sentry from "@sentry/nextjs";

import { attachMonitor, monitoringGeneration } from "./identity";
import { SIGN_IN_PATH, scrubBreadcrumb, scrubBrowserEvent } from "./scrub";

/** The integrations kept among the defaults: errors and their causes only. */
const KEPT_INTEGRATIONS = new Set([
  "EventFilters",
  "FunctionToString",
  "BrowserApiErrors",
  "GlobalHandlers",
  "LinkedErrors",
  "Dedupe",
  // Gives the files of the build their names for the maps of the sources.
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
 * back. The sign-out an envelope was made before is remembered: an envelope
 * that was being sent while the person signed out is not put back in the
 * queue.
 */
function makeTransport(options: TransportOptions) {
  const started = monitoringGeneration();
  const madeAt = new WeakMap<object, number>();
  const inner = offlineTransport({
    ...options,
    maxQueueSize: MAX_QUEUED,
    flushAtStartup: true,
    shouldStore: (envelope) =>
      (madeAt.get(envelope) ?? started) === monitoringGeneration(),
  });
  return {
    ...inner,
    send: (envelope: Parameters<typeof inner.send>[0]) => {
      madeAt.set(envelope, monitoringGeneration());
      return inner.send(envelope);
    },
  };
}

/**
 * Names the page the error happened on. The integration that would do it
 * (`HttpContext`) also reads the headers, so it is not kept: the address of
 * the page is taken here, and `scrubBrowserEvent` cuts it to its path.
 */
function withPage<T extends { request?: { url?: string } }>(event: T): T {
  try {
    if (event.request?.url) return event;
    return {
      ...event,
      request: { ...event.request, url: window.location.href },
    };
  } catch {
    return event;
  }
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
      // Errors only: no tracing, no sessions, no replay.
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
      ],
      maxBreadcrumbs: 30,
      beforeBreadcrumb: (breadcrumb) => scrubBreadcrumb(breadcrumb),
      beforeSend: (event) =>
        scrubBrowserEvent(withPage(event), {
          onSignInScreen: onSignInScreen(),
        }),
      transport: makeTransport,
    });
    attachMonitor({
      identify: ({ member, device }) => {
        Sentry.setUser({ id: device, username: member });
      },
      forget: () => {
        Sentry.setUser(null);
        Sentry.getCurrentScope().clearBreadcrumbs();
        Sentry.getIsolationScope().clearBreadcrumbs();
      },
    });
  } catch {
    // Sentry that cannot start leaves the application as it is.
  }
}
