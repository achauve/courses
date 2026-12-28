/**
 * What a test about a new version of the application imports instead of
 * `./fixtures` (ticket #301): the same device signed in, on an address of its
 * own where a second version can be put online during the test, and where the
 * server can stop answering (`fallSilent`).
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
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import type { AddressInfo } from "node:net";
import { buffer, text } from "node:stream/consumers";

import { test as base, type Page } from "./fixtures";

const VERSION = "e2e-version";

/** Set by the server on a document of the second version only. */
export const SECOND_VERSION = `meta[name="${VERSION}"]`;
export const secondVersion = (page: Page) => page.locator(SECOND_VERSION);

/**
 * Left out both ways: they belong to one connection, let the application
 * answer « 304 », or say the length of a body that may change here.
 */
const LEFT_OUT = [
  "accept-encoding",
  "connection",
  "content-length",
  "etag",
  "host",
  "if-modified-since",
  "if-none-match",
  "keep-alive",
  "transfer-encoding",
];

const headersOf = (message: IncomingMessage): IncomingHttpHeaders =>
  Object.fromEntries(
    Object.entries(message.headers).filter(
      ([name]) => !LEFT_OUT.includes(name),
    ),
  );

/** Always to the application, whatever address the request asks for. */
function passOn(request: IncomingMessage, application: URL) {
  return new Promise<IncomingMessage>((resolve, reject) => {
    const passed = httpRequest(
      {
        host: application.hostname,
        port: application.port,
        path: request.url,
        method: request.method,
        // The application takes a `POST` from its own pages only: it is told
        // the address they are served from, as a host does.
        headers: {
          ...headersOf(request),
          "x-forwarded-host": request.headers.host,
        },
      },
      resolve,
    );
    passed.on("error", reject);
    request.pipe(passed);
  });
}

/** What the second version changes in a file of the first one. */
function change(content: string, isWorker: boolean): string {
  if (isWorker) {
    const changed = content.replace(/(revision:"[0-9a-f]{64})"/g, '$1-2"');
    if (changed === content) throw new Error("No revision found in sw.js");
    return changed;
  }
  return content.replace(
    "<head>",
    `<head><meta name="${VERSION}" content="2"/>`,
  );
}

export async function startServer(application: URL) {
  let released = false;
  let silent = false;
  let deliversInSilence = false;
  let unansweredPushes = 0;
  const routerRequests: string[] = [];
  const server = createServer((request, response) => {
    // A path only: a full address would name a server of its own.
    if (!request.url?.startsWith("/")) {
      response.writeHead(400).end();
      return;
    }
    // Neither refused nor answered: the request waits, as on a weak connection.
    if (silent) {
      if (request.headers.rsc === "1") routerRequests.push(request.url);
      if (request.url === "/api/sync/push") unansweredPushes += 1;
      if (deliversInSilence) {
        passOn(request, application).then(
          (answer) => answer.resume(),
          () => {},
        );
      }
      return;
    }
    const answer = async () => {
      const source = await passOn(request, application);
      const isWorker = request.url === "/sw.js";
      const isDocument =
        source.headers["content-type"]?.startsWith("text/html") ?? false;
      const body =
        released && (isWorker || isDocument)
          ? change(await text(source), isWorker)
          : await buffer(source);
      response.writeHead(source.statusCode!, headersOf(source)).end(body);
    };
    // Seen by the page as a network failure, and said in the report.
    answer().catch((error: unknown) => {
      console.error("[next-version] %s:", request.url, error);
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
    /**
     * From now on, takes every request and never answers (ticket #318): what
     * a phone gets from a network it shows, but where nothing gets through.
     * `delivers`: the application receives them all the same, and only its
     * answers are lost (ticket #322).
     */
    fallSilent: ({ delivers = false } = {}) => {
      silent = true;
      deliversInSilence = delivers;
    },
    /** How many pushes of the sync were left without an answer. */
    unansweredPushes: () => unansweredPushes,
    /** Answers the requests that arrive from now on, not those that wait. */
    answerAgain: () => {
      silent = false;
    },
    /** What the router has asked of the server since then, and waits for. */
    routerRequests,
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
    const deployment = await startServer(
      new URL(testInfo.project.use.baseURL!),
    );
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
