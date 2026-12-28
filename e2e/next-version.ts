/**
 * What a test about a new version of the application imports instead of
 * `./fixtures` (ticket #301): the same device signed in, on an address of its
 * own where a second version can be put online during the test.
 *
 * The build of the tests makes one version. A small server, started by the
 * test, passes every request on to it. Once `release()` is called, it serves
 * what a deployment changes for a device: another `sw.js`, whose documents
 * have another revision, and these documents, which say « version 2 ». The
 * code of the application is the same in both.
 *
 * It answers over the network, as a deployment does: Playwright cannot answer
 * the requests of a service worker itself on WebKit.
 */
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";

import { test as base, type Page } from "./fixtures";

const VERSION = "e2e-version";

/** Set by the server on a document of the second version only. */
export const SECOND_VERSION = `meta[name="${VERSION}"]`;
export const secondVersion = (page: Page) => page.locator(SECOND_VERSION);

/** Which would belong to the other connection, or let it answer « 304 ». */
const NOT_PASSED_ON = [
  "accept-encoding",
  "connection",
  "host",
  "if-modified-since",
  "if-none-match",
];
/** `fetch` has decoded the body, and its length may change here. */
const NOT_PASSED_BACK = [
  "connection",
  "content-encoding",
  "content-length",
  "etag",
  "keep-alive",
  "transfer-encoding",
];

function passOn(request: IncomingMessage, application: string) {
  const headers = new Headers();
  for (const [name, value] of Object.entries(request.headers)) {
    if (value !== undefined && !NOT_PASSED_ON.includes(name)) {
      headers.set(name, String(value));
    }
  }
  return fetch(new URL(request.url!, application), {
    method: request.method,
    headers,
    redirect: "manual",
  });
}

/** What the second version changes in a file of the first one. */
function change(path: string, type: string, text: string): string {
  if (path === "/sw.js") {
    const changed = text.replace(/(revision:"[0-9a-f]{64})"/g, '$1-2"');
    if (changed === text) throw new Error("No revision found in sw.js");
    return changed;
  }
  return type.startsWith("text/html")
    ? text.replace("<head>", `<head><meta name="${VERSION}" content="2"/>`)
    : text;
}

async function startServer(application: string) {
  let released = false;
  const server = createServer((request, response) => {
    const answer = async () => {
      const source = await passOn(request, application);
      const type = source.headers.get("content-type") ?? "";
      const path = new URL(request.url!, application).pathname;
      const changes =
        released && (path === "/sw.js" || type.startsWith("text/html"));
      const body = changes
        ? change(path, type, await source.text())
        : Buffer.from(await source.arrayBuffer());
      for (const [name, value] of source.headers) {
        if (!NOT_PASSED_BACK.includes(name)) response.setHeader(name, value);
      }
      response.writeHead(source.status).end(body);
    };
    // Seen by the page as a network failure, and said in the report.
    answer().catch((error: unknown) => {
      console.error(`[next-version] ${request.url}:`, error);
      response.destroy();
    });
  });
  // This machine only, on a port that the system picks among the free ones.
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    origin: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    release: () => {
      released = true;
    },
    stop: async () => {
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

type Deployment = Awaited<ReturnType<typeof startServer>>;

export const test = base.extend<{ deployment: Deployment }>({
  deployment: async ({}, provide, testInfo) => {
    const deployment = await startServer(testInfo.project.use.baseURL!);
    try {
      await provide(deployment);
    } finally {
      await deployment.stop();
    }
  },
  baseURL: async ({ deployment }, provide) => {
    await provide(deployment.origin);
  },
  // Another port is another origin, with a local database of its own: the
  // device signed in is written there, from the same file as for every test.
  storageState: async ({ deployment, storageState }, provide) => {
    if (typeof storageState !== "string") {
      throw new Error("The device signed in is expected as a file");
    }
    const saved = JSON.parse(await readFile(storageState, "utf8")) as {
      cookies: [];
      origins: { origin: string; localStorage: [] }[];
    };
    await provide({
      ...saved,
      origins: saved.origins.map((entry) => ({
        ...entry,
        origin: deployment.origin,
      })),
    });
  },
});
