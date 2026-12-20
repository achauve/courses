/// <reference lib="esnext" />
/// <reference lib="webworker" />
import type { PrecacheEntry, SerwistGlobalConfig } from "serwist";
import { ExpirationPlugin, Serwist, StaleWhileRevalidate } from "serwist";

// `self.__SW_MANIFEST` is replaced at build time by the list of files to
// precache (see scripts/build-service-worker.mjs).
declare global {
  interface WorkerGlobalScope extends SerwistGlobalConfig {
    __SW_MANIFEST: (PrecacheEntry | string)[] | undefined;
  }
}

declare const self: ServiceWorkerGlobalScope;

const RSC_CACHE_NAME = "rsc-payloads";

const serwist = new Serwist({
  // Installed with the worker and served cache-first: the documents of the
  // four screens, the JavaScript and CSS of the build, fonts and icons. This
  // is what lets the app start without network.
  precacheEntries: self.__SW_MANIFEST,
  // A new version waits until the user accepts it (or until the app is fully
  // closed): activating it under a running page would mix two builds.
  // The page asks for it with a `SKIP_WAITING` message, which Serwist handles.
  skipWaiting: false,
  // Take control of the page that installed the worker, so that the very
  // first visit is enough to work offline.
  clientsClaim: true,
  runtimeCaching: [
    {
      // Payloads the Next.js router fetches to move between screens. They are
      // static for a given build, so the cached copy is served at once (no
      // waiting on a weak connection) and refreshed in the background. When
      // none is cached, the router falls back to loading the precached
      // document.
      matcher: ({ request, sameOrigin }) =>
        sameOrigin && request.headers.get("RSC") === "1",
      handler: new StaleWhileRevalidate({
        cacheName: RSC_CACHE_NAME,
        plugins: [new ExpirationPlugin({ maxEntries: 64 })],
      }),
    },
  ],
  // Everything else goes to the network untouched. In particular, no API
  // response is ever served from a cache.
});

// Payloads cached by the previous version belong to the previous build.
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.delete(RSC_CACHE_NAME));
});

serwist.addEventListeners();
