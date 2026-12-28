// Builds the service worker into public/sw.js. Runs after `next build`
// (see the `build` script of package.json): the list of files to precache
// comes from the build output.
//
// The worker is a plain static file. It is not served by a Next.js route:
// with Cache Components, a route that reads the build output would be rendered
// on demand, on a server that no longer has these files.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { getManifest } from "@serwist/build";
import { build } from "esbuild";

import {
  copyToVercelOutput,
  describeServerDir,
  findPrerenderedDocument,
  readDeploymentId,
  readScreenPayload,
} from "./build-output.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = path.join(root, ".next");
const serverDir = path.join(distDir, "server");

// The screens that must open without network: every route of the navigation
// (src/components/app-shell/navigation.ts). Each one is a static document,
// prerendered by `next build`: `prerendered` is its file, found under
// .next/server/ in one of the layouts of scripts/build-output.mjs. The payloads
// that the router asks for to move between the screens are next to it, and go
// into the worker itself.
const SCREENS = [
  { url: "/", prerendered: "index.html" },
  { url: "/plats", prerendered: "plats.html" },
  { url: "/plats/categories", prerendered: "plats/categories.html" },
  { url: "/courses", prerendered: "courses.html" },
  { url: "/courses/magasins", prerendered: "courses/magasins.html" },
  { url: "/courses/reguliers", prerendered: "courses/reguliers.html" },
  { url: "/historique", prerendered: "historique.html" },
  { url: "/conflits", prerendered: "conflits.html" },
  { url: "/appareils", prerendered: "appareils.html" },
  { url: "/connexion", prerendered: "connexion.html" },
];

const WORKER_FILES = ["sw.js", "sw.js.map"];
const OUTPUT_FILES = WORKER_FILES.map((file) => `public/${file}`);

/** A document changes revision, and is downloaded again, when its HTML changes. */
async function screenEntry({ url, prerendered }) {
  const { file, found } = await findPrerenderedDocument(serverDir, prerendered);
  if (file === undefined) {
    return {
      problem:
        found.length === 0
          ? `${url}: no ${prerendered}`
          : `${url}: ${found.length} files named ${prerendered}, one expected:\n${found.map((name) => `    - ${path.relative(serverDir, name)}`).join("\n")}`,
    };
  }
  const html = await readFile(file);
  return {
    entry: { url, revision: createHash("sha256").update(html).digest("hex") },
    source: path.relative(serverDir, file),
    payload: [url, await readScreenPayload(file)],
    deploymentId: readDeploymentId(html.toString("utf8")),
  };
}

// Every screen is looked for before failing, so that the error lists all the
// missing ones at once.
const screens = await Promise.all(SCREENS.map(screenEntry));
const problems = screens.flatMap(({ problem }) => (problem ? [problem] : []));
if (problems.length > 0) {
  throw new Error(
    [
      `Cannot precache ${problems.length} of the ${SCREENS.length} screens. Run \`next build\` first, and check that each screen is still prerendered.`,
      ...problems.map((problem) => `  - ${problem}`),
      await describeServerDir(serverDir, {
        nextVersion: await readFile(
          path.join(root, "node_modules/next/package.json"),
          "utf8",
        ).then(
          (text) => JSON.parse(text).version,
          () => undefined,
        ),
      }),
    ].join("\n"),
  );
}
// Says which layout this build used: app/ without an adapter, route-cache/
// with one.
const layouts = new Set(screens.map(({ source }) => source.split(path.sep)[0]));
console.log(
  `Service worker: ${SCREENS.length} screens, read from .next/server/{${[...layouts].join(",")}}/.`,
);

const { manifestEntries, count, size, warnings } = await getManifest({
  globDirectory: root,
  globPatterns: [
    // JavaScript, CSS, fonts and images of the build.
    ".next/static/**/*.{js,css,woff2,ico,png,svg,jpg,jpeg,webp,avif}",
    // Icons and other public files.
    "public/**/*",
  ],
  globIgnores: OUTPUT_FILES,
  // These file names already contain a hash of their content.
  dontCacheBustURLsMatching: /^\/_next\/static\//,
  modifyURLPrefix: { ".next/static/": "/_next/static/", "public/": "/" },
  additionalPrecacheEntries: screens.map(({ entry }) => entry),
});

for (const warning of warnings) {
  console.warn(`Service worker: ${warning}`);
}

/** @type {import("./build-output.mjs").ScreenPayloads} */
const screenPayloads = {
  screens: Object.fromEntries(screens.map(({ payload }) => payload)),
  deploymentId: screens[0].deploymentId,
};

await build({
  entryPoints: [path.join(root, "src/service-worker/sw.ts")],
  outfile: path.join(root, "public/sw.js"),
  bundle: true,
  minify: true,
  sourcemap: true,
  // A classic (non-module) worker script, supported by every browser that has
  // service workers.
  format: "iife",
  platform: "browser",
  target: "es2022",
  define: {
    "self.__SW_MANIFEST": JSON.stringify(manifestEntries),
    "self.__SCREEN_PAYLOADS": JSON.stringify(screenPayloads),
    "process.env.NODE_ENV": '"production"',
  },
  logLevel: "warning",
});

console.log(
  `Service worker: public/sw.js, ${count} precached files (${(size / 1024).toFixed(0)} KiB).`,
);

const vercelStatic = await copyToVercelOutput(
  distDir,
  path.join(root, "public"),
  WORKER_FILES,
);
console.log(
  vercelStatic === null
    ? "Service worker: no Vercel Build Output (.next/output/config.json), served from public/."
    : `Service worker: also copied to ${path.relative(root, vercelStatic)}/, the Build Output of Vercel's adapter.`,
);
