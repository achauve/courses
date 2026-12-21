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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// The screens that must open without network: every route of the navigation
// (src/components/app-shell/navigation.ts). Each one is a static document,
// prerendered by `next build` at the given path under .next/server/app/.
const SCREENS = [
  { url: "/", prerendered: "index.html" },
  { url: "/plats", prerendered: "plats.html" },
  { url: "/plats/categories", prerendered: "plats/categories.html" },
  { url: "/courses", prerendered: "courses.html" },
  { url: "/courses/magasins", prerendered: "courses/magasins.html" },
  { url: "/historique", prerendered: "historique.html" },
  { url: "/conflits", prerendered: "conflits.html" },
  { url: "/connexion", prerendered: "connexion.html" },
];

const OUTPUT_FILES = ["public/sw.js", "public/sw.js.map"];

/** A document changes revision, and is downloaded again, when its HTML changes. */
async function screenEntry({ url, prerendered }) {
  const file = path.join(root, ".next/server/app", prerendered);
  let html;
  try {
    html = await readFile(file);
  } catch (error) {
    throw new Error(
      `Cannot precache ${url}: ${file} is missing. Run \`next build\` first, and check that the screen is still prerendered.`,
      { cause: error },
    );
  }
  return { url, revision: createHash("sha256").update(html).digest("hex") };
}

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
  additionalPrecacheEntries: await Promise.all(SCREENS.map(screenEntry)),
});

for (const warning of warnings) {
  console.warn(`Service worker: ${warning}`);
}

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
    "process.env.NODE_ENV": '"production"',
  },
  logLevel: "warning",
});

console.log(
  `Service worker: public/sw.js, ${count} precached files (${(size / 1024).toFixed(0)} KiB).`,
);
