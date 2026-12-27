// Checks that the OpenTelemetry packages of the lockfile stay inside what
// `@vercel/otel` supports.
//
// `@vercel/otel` declares the `@opentelemetry/*` versions it works with as peer
// dependencies. pnpm only warns when a version falls outside, and no test of
// the CI sends real logs or traces, so an update (typically a Dependabot PR)
// to an unsupported version would go green and break the telemetry in
// production without a sound. This reads the lockfile only (no network, no
// install) and reports every installed version of a package named in these
// peer dependencies that is outside the declared range.
//
// Run on the lockfile of the repository: `node scripts/check-otel-peers.mjs`.
// Run on another lockfile (a pull request's, say) by giving it on the standard
// input: `node scripts/check-otel-peers.mjs --stdin < other-pnpm-lock.yaml`.
// The exit code is 1 when a version is outside. The same check runs in
// `pnpm test` (scripts/check-otel-peers.test.mjs), hence in the CI. Why and how
// to lift the rule: docs/dependencies.md.
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const OTEL_PACKAGE = "@vercel/otel";

/**
 * Parses an exact `major.minor.patch` version. A pre-release or a build
 * suffix is refused rather than guessed at: the answer would be wrong.
 */
function parseVersion(text) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(text.trim());
  if (!match) {
    throw new Error(`Unsupported version "${text}" (expected x.y.z).`);
  }
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

function compare(a, b) {
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  }
  return 0;
}

/** The comparators `^1.2.3` and `~1.2.3` stand for, as `[operator, version]`. */
function expandShorthand(operator, text) {
  const low = parseVersion(text);
  let high;
  if (operator === "~") {
    high = [low[0], low[1] + 1, 0];
  } else if (low[0] > 0) {
    high = [low[0] + 1, 0, 0];
  } else if (low[1] > 0) {
    high = [0, low[1] + 1, 0];
  } else {
    high = [0, 0, low[2] + 1];
  }
  return [
    [">=", low],
    ["<", high],
  ];
}

/** One term of a range (`>=1.0.0`, `<2.0.0`, `^1.2.3`, `1.2.3`). */
function parseComparator(term) {
  const match = /^(>=|<=|>|<|=|\^|~)?\s*(\d+\.\d+\.\d+)$/.exec(term);
  if (!match) {
    throw new Error(
      `Unsupported range "${term}" (supported: x.y.z with >=, >, <=, <, =, ^, ~, and || between alternatives).`,
    );
  }
  const [, operator = "=", version] = match;
  if (operator === "^" || operator === "~") {
    return expandShorthand(operator, version);
  }
  return [[operator, parseVersion(version)]];
}

/** Whether `version` (x.y.z) is inside `range` (npm syntax, subset). */
export function satisfies(version, range) {
  const parsed = parseVersion(version);
  return range.split("||").some((alternative) => {
    // `>= 1.0.0` and `>=1.0.0` are the same: glue an operator to its version.
    const terms = alternative
      .trim()
      .replace(/(>=|<=|>|<|=|\^|~)\s+/g, "$1")
      .split(/\s+/)
      .filter(Boolean);
    if (terms.length === 0) {
      throw new Error(`Empty range "${range}".`);
    }
    return terms
      .flatMap((term) => parseComparator(term))
      .every(([operator, bound]) => {
        const order = compare(parsed, bound);
        switch (operator) {
          case ">=":
            return order >= 0;
          case ">":
            return order > 0;
          case "<=":
            return order <= 0;
          case "<":
            return order < 0;
          default:
            return order === 0;
        }
      });
  });
}

/**
 * The key of an entry of `packages:` (`  '@scope/name@1.2.3':`, or the same
 * followed by ` {}` when the entry is empty), or null for any other line.
 * Plain string handling on purpose: the shape is fixed and a regular
 * expression with two open-ended parts around the colon is ambiguous.
 */
function entryKey(line) {
  if (!line.startsWith("  ") || line.startsWith("   ")) return null;
  const text = line.slice(2).trimEnd();
  if (text.endsWith(": {}")) return text.slice(0, -4);
  if (text.endsWith(":")) return text.slice(0, -1);
  return null;
}

/**
 * A peer dependency of an entry (`      '@scope/name': '>=1.0.0 <2.0.0'`) as
 * `[name, range]`, or null for any other line. The name never holds a colon.
 */
function peerEntry(line) {
  if (!line.startsWith("      ") || line.startsWith("       ")) return null;
  const text = line.slice(6);
  const colon = text.indexOf(": ");
  if (colon <= 0) return null;
  const range = text.slice(colon + 2).trim();
  return range === "" ? null : [unquote(text.slice(0, colon)), unquote(range)];
}

/** Removes the quotes pnpm puts around some keys and values. */
function unquote(text) {
  return text.replace(/^'(.*)'$/, "$1").replace(/^"(.*)"$/, "$1");
}

/**
 * What the `packages:` section of a pnpm lockfile says: every `name@version`
 * entry, and the peer dependencies of the entries of `@vercel/otel`.
 */
export function readPackages(lockfileText) {
  const entries = [];
  const peers = new Map();
  let inPackages = false;
  let current = null;
  let inPeers = false;

  for (const line of lockfileText.split("\n")) {
    if (/^\S/.test(line)) {
      inPackages = line.trim() === "packages:";
      current = null;
      inPeers = false;
      continue;
    }
    if (!inPackages) continue;

    const key = entryKey(line);
    if (key !== null) {
      const id = unquote(key);
      const at = id.lastIndexOf("@");
      current = { name: id.slice(0, at), version: id.slice(at + 1) };
      entries.push(current);
      inPeers = false;
      continue;
    }
    if (!current) continue;

    if (/^ {4}\S/.test(line)) {
      inPeers = line.trim() === "peerDependencies:";
      continue;
    }
    const peer =
      inPeers && current.name === OTEL_PACKAGE ? peerEntry(line) : null;
    if (peer) {
      const [name, range] = peer;
      const ranges = peers.get(current.version) ?? {};
      ranges[name] = range;
      peers.set(current.version, ranges);
    }
  }
  return { entries, peers };
}

/**
 * Every installed version outside the peer ranges of `@vercel/otel`, as
 * sentences ready to print. An empty list means all is well.
 */
export function checkOtelPeers(lockfileText) {
  const { entries, peers } = readPackages(lockfileText);
  const otelVersions = entries
    .filter((entry) => entry.name === OTEL_PACKAGE)
    .map((entry) => entry.version);

  if (otelVersions.length !== 1) {
    return [
      otelVersions.length === 0
        ? `${OTEL_PACKAGE} is not in the lockfile: this check no longer has a range to hold the OpenTelemetry packages to (docs/dependencies.md).`
        : `${OTEL_PACKAGE} is installed in several versions (${otelVersions.join(", ")}): this check expects one (docs/dependencies.md).`,
    ];
  }

  const [otelVersion] = otelVersions;
  const ranges = peers.get(otelVersion) ?? {};
  const constrained = Object.entries(ranges).filter(([name]) =>
    name.startsWith("@opentelemetry/"),
  );
  if (constrained.length === 0) {
    return [
      `${OTEL_PACKAGE}@${otelVersion} declares no @opentelemetry/* peer dependency in the lockfile: nothing to check against, the script needs an update (docs/dependencies.md).`,
    ];
  }

  const problems = [];
  for (const [name, range] of constrained) {
    for (const entry of entries.filter((item) => item.name === name)) {
      if (!satisfies(entry.version, range)) {
        problems.push(
          `${name}@${entry.version} is outside "${range}", the range ${OTEL_PACKAGE}@${otelVersion} supports.`,
        );
      }
    }
  }
  return problems;
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

async function main() {
  const [option, ...extra] = process.argv.slice(2);
  if (extra.length > 0 || (option !== undefined && option !== "--stdin")) {
    console.error(
      "Usage: node scripts/check-otel-peers.mjs [--stdin]  (the lockfile of the repository, or one on the standard input)",
    );
    process.exitCode = 2;
    return;
  }

  const source =
    option === "--stdin" ? "the lockfile on stdin" : "pnpm-lock.yaml";
  const text =
    option === "--stdin"
      ? await readStdin()
      : await readFile(new URL("../pnpm-lock.yaml", import.meta.url), "utf8");
  const problems = checkOtelPeers(text);
  if (problems.length === 0) {
    console.log(
      `OpenTelemetry versions of ${source} are inside what ${OTEL_PACKAGE} supports.`,
    );
    return;
  }
  for (const problem of problems) {
    console.error(`::error::${problem}`);
  }
  console.error(
    `${problems.length} OpenTelemetry version(s) outside what ${OTEL_PACKAGE} supports. Do not merge: see "OpenTelemetry" in docs/dependencies.md.`,
  );
  process.exitCode = 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
