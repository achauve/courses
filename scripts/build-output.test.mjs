// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  copyToVercelOutput,
  describeServerDir,
  findPrerenderedDocument,
  readDeploymentId,
  readScreenPayload,
} from "./build-output.mjs";

// A hash of a source route, as Next.js names the folders of route-cache/.
const OWNER =
  "7bcdccf149571c70d8df63e6388d47bbb3386e462d7ef0f0028f7df8fd8d6287";

let root;
let serverDir;

beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), "build-output-"));
  serverDir = path.join(root, ".next", "server");
});

afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function put(file, content = "<html></html>") {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, content);
}

describe("findPrerenderedDocument", () => {
  it("reads a page of a build without an adapter from app/", async () => {
    const file = path.join(serverDir, "app", "plats", "categories.html");
    await put(file);

    expect(
      await findPrerenderedDocument(serverDir, "plats/categories.html"),
    ).toEqual({ file, found: [file] });
  });

  it("reads a page of a build with an adapter from route-cache/", async () => {
    // As `next build` lays it out when NEXT_ADAPTER_PATH is set (Vercel).
    const routeCache = path.join(serverDir, "route-cache", "APP_PAGE");
    const file = path.join(routeCache, OWNER, "$", "plats.html");
    await put(file);
    await put(path.join(routeCache, "other", "$", "courses.html"));

    expect(await findPrerenderedDocument(serverDir, "plats.html")).toEqual({
      file,
      found: [file],
    });
  });

  it("finds nothing when the page is in neither layout", async () => {
    await put(path.join(serverDir, "app", "plats.html"));

    expect(await findPrerenderedDocument(serverDir, "courses.html")).toEqual({
      found: [],
    });
  });

  it("prefers app/ to the copies that next start makes in route-cache/", async () => {
    const plain = path.join(serverDir, "app", "plats.html");
    await put(plain);
    await put(
      path.join(serverDir, "route-cache", "APP_PAGE", OWNER, "$", "plats.html"),
    );

    expect(await findPrerenderedDocument(serverDir, "plats.html")).toEqual({
      file: plain,
      found: [plain],
    });
  });

  it("refuses to choose between two documents of route-cache/", async () => {
    const routeCache = path.join(serverDir, "route-cache", "APP_PAGE");
    const first = path.join(routeCache, "a", "$", "plats.html");
    const second = path.join(routeCache, "b", "$", "plats.html");
    await put(first);
    await put(second);

    expect(await findPrerenderedDocument(serverDir, "plats.html")).toEqual({
      found: [first, second],
    });
  });
});

describe("readScreenPayload", () => {
  const page = () => path.join(serverDir, "app", "courses");
  const meta = (content) => put(`${page()}.meta`, JSON.stringify(content));

  it("reads the whole screen and each segment that Next.js names", async () => {
    await meta({
      headers: { "x-nextjs-stale-time": "300" },
      segmentPaths: ["/_tree", "/!KGFwcCk/courses/__PAGE__"],
    });
    await put(`${page()}.rsc`, "0:l’écran");
    await put(`${page()}.segments/_tree.segment.rsc`, "0:tree");
    await put(
      `${page()}.segments/!KGFwcCk/courses/__PAGE__.segment.rsc`,
      "0:page",
    );

    expect(await readScreenPayload(`${page()}.html`)).toEqual({
      navigation: "0:l’écran",
      segments: { "/_tree": "0:tree", "/!KGFwcCk/courses/__PAGE__": "0:page" },
      staleTime: "300",
    });
  });

  it("fails when a payload is missing: the screen would wait for the network", async () => {
    await meta({ segmentPaths: ["/_tree"] });
    await put(`${page()}.rsc`, "0:");

    await expect(readScreenPayload(`${page()}.html`)).rejects.toThrow(
      "_tree.segment.rsc",
    );
  });

  it("fails when Next.js names no segment", async () => {
    await meta({ headers: {} });

    await expect(readScreenPayload(`${page()}.html`)).rejects.toThrow(
      "names no segment",
    );
  });

  it("refuses a payload that is not text", async () => {
    await meta({ segmentPaths: ["/_tree"] });
    await put(`${page()}.rsc`, Buffer.from([0x30, 0xff]));

    await expect(readScreenPayload(`${page()}.html`)).rejects.toThrow(
      "is not text",
    );
  });
});

describe("readDeploymentId", () => {
  it("reads the identifier the host gave the build", () => {
    expect(
      readDeploymentId('<!DOCTYPE html><html lang="fr" data-dpl-id="dpl_1">'),
    ).toBe("dpl_1");
  });

  it("finds none in a build without one", () => {
    expect(readDeploymentId('<!DOCTYPE html><html lang="fr">')).toBeUndefined();
  });
});

describe("describeServerDir", () => {
  it("lists the adapter, the folders and the HTML files found", async () => {
    await put(path.join(serverDir, "pages", "404.html"));
    await put(path.join(serverDir, "somewhere", "else", "plats.html"));
    await mkdir(path.join(serverDir, "chunks"), { recursive: true });

    const text = await describeServerDir(serverDir, {
      env: { NEXT_ADAPTER_PATH: "/builder/adapter/index.js" },
      nextVersion: "16.5.3",
    });

    expect(text).toContain("app/<page>.html");
    expect(text).toContain("route-cache/APP_PAGE/*/$/<page>.html");
    expect(text).toContain(
      "Deployment adapter (NEXT_ADAPTER_PATH): /builder/adapter/index.js",
    );
    expect(text).toContain(
      `Folders of ${serverDir}: chunks/, pages/, somewhere/`,
    );
    expect(text).toContain(`HTML files under ${serverDir} (2):`);
    expect(text).toContain(`  - ${path.join("pages", "404.html")}`);
    expect(text).toContain(
      `  - ${path.join("somewhere", "else", "plats.html")}`,
    );
  });

  it("says when the build output is missing", async () => {
    const text = await describeServerDir(serverDir, { env: {} });

    expect(text).toContain("Deployment adapter (NEXT_ADAPTER_PATH): none");
    expect(text).toContain(`${serverDir} does not exist`);
  });
});

describe("copyToVercelOutput", () => {
  const files = ["sw.js", "sw.js.map"];

  async function writeWorker(content) {
    const publicDir = path.join(root, "public");
    for (const file of files) {
      await put(path.join(publicDir, file), `${content} ${file}`);
    }
    return publicDir;
  }

  it("writes nothing without a Build Output of Vercel", async () => {
    const distDir = path.join(root, ".next");
    const publicDir = await writeWorker("new");

    expect(await copyToVercelOutput(distDir, publicDir, files)).toBeNull();
    await expect(
      readFile(path.join(distDir, "output", "static", "sw.js")),
    ).rejects.toThrow();
  });

  it("replaces a worker of an earlier build that the adapter copied", async () => {
    const distDir = path.join(root, ".next");
    const staticDir = path.join(distDir, "output", "static");
    await put(path.join(distDir, "output", "config.json"), "{}");
    // A worker of an earlier build, copied from public/ by the adapter.
    await put(path.join(staticDir, "sw.js"), "old sw.js");
    const publicDir = await writeWorker("new");

    expect(await copyToVercelOutput(distDir, publicDir, files)).toBe(staticDir);
    for (const file of files) {
      expect(await readFile(path.join(staticDir, file), "utf8")).toBe(
        `new ${file}`,
      );
    }
  });
});
