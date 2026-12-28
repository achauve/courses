// Where `next build` leaves what the service worker needs, and where the
// worker must go for the deployment to serve it. Used by
// scripts/build-service-worker.mjs; see docs/deployment.md.
import { copyFile, mkdir, readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

/**
 * The folders, under `.next/server/`, where Next.js 16.5 writes the HTML of a
 * prerendered App Router page:
 * - without a deployment adapter: `app/<page>.html`;
 * - with one (Vercel sets `NEXT_ADAPTER_PATH` during its build):
 *   `route-cache/APP_PAGE/<hash of the source route>/$/<page>.html`, named by
 *   `getRouteCacheKey` (next/dist/server/lib/route-cache-key.js). Nothing is
 *   left in `app/` then.
 */
export const PRERENDERED_LAYOUTS = [
  "app/<page>.html (next build without an adapter)",
  "route-cache/APP_PAGE/*/$/<page>.html (next build with an adapter, as on Vercel)",
];

/** The folder of the Build Output API that Vercel's adapter writes. */
export const VERCEL_OUTPUT = "output";

async function isFile(file) {
  try {
    return (await stat(file)).isFile();
  } catch {
    return false;
  }
}

/**
 * The prerendered document of a screen, looked for in every known layout.
 *
 * A document in `app/` wins: only a build without an adapter writes there,
 * and `next build` empties `.next/` (but its cache) first. The copies that
 * `next start` then makes in `route-cache/` as it serves the screens are the
 * same documents. Without one in `app/`, exactly one must be in
 * `route-cache/`: none means the screen is no longer prerendered (or Next.js
 * moved it again), several an ambiguous build output.
 *
 * @param {string} serverDir `.next/server`
 * @param {string} prerendered the page, as `plats.html` or `plats/categories.html`
 * @returns {Promise<{ file?: string, found: string[] }>}
 */
export async function findPrerenderedDocument(serverDir, prerendered) {
  const plain = path.join(serverDir, "app", prerendered);
  if (await isFile(plain)) return { file: plain, found: [plain] };
  const found = [];
  const routeCache = path.join(serverDir, "route-cache", "APP_PAGE");
  const owners = await readdir(routeCache).catch(() => []);
  for (const owner of owners.sort()) {
    const file = path.join(routeCache, owner, "$", prerendered);
    if (await isFile(file)) found.push(file);
  }
  return found.length === 1 ? { file: found[0], found } : { found };
}

/**
 * What the router asks for to move to a screen without loading its document.
 *
 * @typedef {object} ScreenPayload
 * @property {string} navigation the whole screen
 * @property {Record<string, string>} segments its parts, asked for ahead of a
 *   navigation, by the name the router gives them (`/_tree`)
 * @property {string} [staleTime] seconds the router keeps the whole screen
 *
 * @typedef {object} ScreenPayloads
 * @property {Record<string, ScreenPayload>} screens by path of the screen
 * @property {string} [deploymentId] the identifier the host gave the build
 */

/** The text of a payload: what cannot be sent back to the byte is refused. */
async function readPayload(file) {
  const bytes = await readFile(file);
  const text = bytes.toString("utf8");
  if (!Buffer.from(text, "utf8").equals(bytes)) {
    throw new Error(`${file} is not text`);
  }
  return text;
}

/**
 * The navigation payloads that `next build` writes next to the document of a
 * screen, in both layouts: `<page>.rsc`, `<page>.segments/<name>.segment.rsc`,
 * and `<page>.meta`, which names the segments and gives the headers.
 *
 * @param {string} documentFile the file found by `findPrerenderedDocument`
 * @returns {Promise<ScreenPayload>}
 */
export async function readScreenPayload(documentFile) {
  const page = documentFile.slice(0, -".html".length);
  const { headers, segmentPaths } = JSON.parse(
    await readFile(`${page}.meta`, "utf8"),
  );
  // Without them, the router would load a document at every navigation.
  if (!segmentPaths?.length) throw new Error(`${page}.meta names no segment`);
  return {
    navigation: await readPayload(`${page}.rsc`),
    segments: Object.fromEntries(
      await Promise.all(
        segmentPaths.map(async (name) => [
          name,
          await readPayload(`${page}.segments${name}.segment.rsc`),
        ]),
      ),
    ),
    staleTime: headers?.["x-nextjs-stale-time"],
  };
}

/**
 * The deployment identifier of a document (Vercel's Skew Protection), which
 * its page compares with the one of each payload; none without a host that
 * gives one.
 *
 * @param {string} html
 * @returns {string | undefined}
 */
export function readDeploymentId(html) {
  return /<html[^>]*\sdata-dpl-id="([^"]+)"/.exec(html)?.[1];
}

/** Every file under `dir` whose name ends with `extension`, relative to `dir`. */
export async function listFiles(dir, extension) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true })
    // A missing folder is reported as such by the caller.
    .catch(() => []);
  return entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(extension))
    .map((entry) => path.relative(dir, path.join(entry.parentPath, entry.name)))
    .sort();
}

/**
 * What the error of a failed lookup shows, so that one failed deployment is
 * enough to see where the documents went: the layouts looked for, the
 * adapter, the folders of `.next/server/` and the HTML files they hold.
 */
export async function describeServerDir(
  serverDir,
  { env = process.env, nextVersion } = {},
) {
  const folders = await readdir(serverDir, { withFileTypes: true }).then(
    (entries) =>
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${entry.name}/`)
        .sort(),
    () => null,
  );
  const html = folders === null ? [] : await listFiles(serverDir, ".html");
  const distDir = path.dirname(serverDir);
  const distFolders = await readdir(distDir, { withFileTypes: true }).then(
    (entries) =>
      entries
        .filter((entry) => entry.isDirectory())
        .map((entry) => `${entry.name}/`)
        .sort(),
    () => [],
  );
  const shown = 60;
  return [
    `Looked for, under ${serverDir}:`,
    ...PRERENDERED_LAYOUTS.map((layout) => `  - ${layout}`),
    `Next.js: ${nextVersion ?? "unknown"}`,
    `Deployment adapter (NEXT_ADAPTER_PATH): ${env.NEXT_ADAPTER_PATH || "none"}`,
    `Folders of ${distDir}: ${distFolders.join(", ") || "none"}`,
    folders === null
      ? `${serverDir} does not exist: did \`next build\` run, with the default distDir?`
      : `Folders of ${serverDir}: ${folders.join(", ") || "none"}`,
    `HTML files under ${serverDir} (${html.length}):`,
    ...html.slice(0, shown).map((file) => `  - ${file}`),
    ...(html.length > shown ? [`  … and ${html.length - shown} more`] : []),
  ].join("\n");
}

/**
 * Copies the files of the worker into the Build Output of Vercel, when the
 * adapter wrote one (`.next/output/config.json`). A safeguard: the adapter
 * copies `public/` there during `next build`, before the worker is built, and
 * Vercel's builder (`@vercel/next` 41.0.2) copies `public/` again once the
 * build command ends, but skips the files already there. On a clean checkout
 * that later copy ships the new worker; a worker left in `public/` by an
 * earlier build, or a builder that drops that step, would ship a stale one or
 * none. Writing them here makes the deployed worker this build's either way.
 *
 * @param {string} distDir `.next`
 * @param {string} publicDir `public`
 * @param {string[]} files paths relative to `publicDir`
 * @returns {Promise<string | null>} the folder written to, or null without a Build Output
 */
export async function copyToVercelOutput(distDir, publicDir, files) {
  const output = path.join(distDir, VERCEL_OUTPUT);
  if (!(await isFile(path.join(output, "config.json")))) return null;
  const staticDir = path.join(output, "static");
  for (const file of files) {
    const destination = path.join(staticDir, file);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(path.join(publicDir, file), destination);
  }
  return staticDir;
}
