// Checks that no package of the lockfile is installed outside the versions
// another package declares it works with (its peer dependencies).
//
// pnpm installs anyway and only prints a warning that the CI never reads: an
// update (typically a Dependabot PR) can be green while it installs a set of
// packages their own authors do not support. `pnpm peers check` finds these
// from the lockfile alone (no network, no install). This script runs it, then
// compares what it finds with the accepted gaps listed in
// `scripts/peer-exceptions.json`:
//   - a gap that is not listed fails the check;
//   - a listed gap that no longer exists fails the check (the list must not
//     age: remove the entry);
//   - a listed gap whose review date has passed is only a warning.
// A required peer that is missing, or a conflict between peers, always fails:
// there is no exception for them.
//
// Run on the lockfile of the repository: `node scripts/check-peers.mjs`.
// Run on another lockfile (a pull request's, say) by giving it on the standard
// input: `node scripts/check-peers.mjs --stdin < other-pnpm-lock.yaml`.
// The exit code is 1 when the check fails and 2 when it could not run. The same
// check runs in `pnpm test` (scripts/check-peers.test.mjs), hence in the CI.
// How to read a failure and how to add an exception: docs/dependencies.md.
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const EXCEPTIONS_URL = new URL("./peer-exceptions.json", import.meta.url);
const EXCEPTIONS_FILE = "scripts/peer-exceptions.json";

/** Whether `text` is a real calendar date written `YYYY-MM-DD`. */
function isDate(text) {
  if (typeof text !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(text))
    return false;
  return new Date(`${text}T00:00:00Z`).toISOString().startsWith(text);
}

/** The major version of `x.y.z` (a pre-release suffix is ignored), or null. */
export function majorOf(version) {
  const dot = typeof version === "string" ? version.indexOf(".") : -1;
  const major = dot > 0 ? version.slice(0, dot) : "";
  return /^\d+$/.test(major) ? Number(major) : null;
}

/**
 * Checks the shape of the exceptions file and returns its entries. Every
 * entry needs a reason and a review date: an exception nobody can justify or
 * come back to is how such a list rots.
 */
export function parseExceptions(text) {
  let list;
  try {
    list = JSON.parse(text);
  } catch (error) {
    throw new Error(`${EXCEPTIONS_FILE} is not valid JSON: ${error.message}`);
  }
  if (!Array.isArray(list)) {
    throw new TypeError(
      `${EXCEPTIONS_FILE} must be a JSON array of exceptions.`,
    );
  }
  list.forEach((entry, index) => {
    const where = `${EXCEPTIONS_FILE}, entry ${index + 1}`;
    for (const key of ["dependent", "peer", "reason"]) {
      if (typeof entry?.[key] !== "string" || entry[key].trim() === "") {
        throw new Error(`${where}: "${key}" must be a non-empty string.`);
      }
    }
    if (!Number.isInteger(entry.installedMajor) || entry.installedMajor < 0) {
      throw new Error(
        `${where}: "installedMajor" must be a whole number (the major version installed).`,
      );
    }
    if (!isDate(entry.reviewBy)) {
      throw new Error(
        `${where}: "reviewBy" must be a date written YYYY-MM-DD.`,
      );
    }
  });
  return list;
}

/**
 * Flattens the JSON of `pnpm peers check`. For each gap, the last of `parents`
 * is the package that declares the peer (the others are the path to it).
 * The same gap reached through several paths is kept once.
 */
export function collectIssues(report) {
  const issues = [];
  const conflicts = [];
  const seen = new Set();
  for (const result of Object.values(report)) {
    for (const [kind, group] of [
      ["out-of-range", result.bad],
      ["missing", result.missing],
    ]) {
      for (const [peer, entries] of Object.entries(group ?? {})) {
        for (const entry of entries) {
          const parent = entry.parents?.at(-1);
          const issue = {
            kind,
            dependent: parent?.name ?? "(unknown)",
            dependentVersion: parent?.version ?? "?",
            peer,
            wantedRange: entry.wantedRange,
            foundVersion: entry.foundVersion ?? null,
          };
          const key = JSON.stringify([
            kind,
            issue.dependent,
            issue.dependentVersion,
            peer,
            issue.wantedRange,
            issue.foundVersion,
          ]);
          if (!seen.has(key)) {
            seen.add(key);
            issues.push(issue);
          }
        }
      }
    }
    conflicts.push(...(result.conflicts ?? []));
  }
  return { issues, conflicts };
}

function matches(exception, issue) {
  return (
    issue.kind === "out-of-range" &&
    exception.dependent === issue.dependent &&
    exception.peer === issue.peer &&
    exception.installedMajor === majorOf(issue.foundVersion)
  );
}

/**
 * Compares the gaps with the exceptions.
 * - `failures`: gaps no exception covers, plus conflicts;
 * - `unused`: exceptions that cover no gap any more;
 * - `expired`: exceptions that are used but whose review date is before `today`.
 */
export function evaluate({ issues, conflicts }, exceptions, today) {
  const failures = issues.filter(
    (issue) => !exceptions.some((exception) => matches(exception, issue)),
  );
  const unused = exceptions.filter(
    (exception) => !issues.some((issue) => matches(exception, issue)),
  );
  const expired = exceptions.filter(
    (exception) => !unused.includes(exception) && exception.reviewBy < today,
  );
  return { failures, conflicts, unused, expired };
}

function describeIssue(issue) {
  const who = `${issue.dependent}@${issue.dependentVersion}`;
  if (issue.kind === "missing") {
    return `${who} needs "${issue.peer}" ${issue.wantedRange}, and the lockfile installs none.`;
  }
  return `${who} supports "${issue.peer}" ${issue.wantedRange}, and the lockfile installs ${issue.foundVersion}.`;
}

function describeException(exception) {
  return `${exception.dependent} / ${exception.peer} ${exception.installedMajor}.x (review by ${exception.reviewBy})`;
}

/** The text printed when the check fails or warns: what, why, and what to do. */
export function formatReport({ failures, conflicts, unused, expired }) {
  const lines = [];
  if (failures.length > 0 || conflicts.length > 0) {
    lines.push(
      "Peer dependencies: the lockfile installs packages outside the versions their dependents support.",
      "",
    );
    failures.forEach((issue, index) =>
      lines.push(`${index + 1}. ${describeIssue(issue)}`),
    );
    conflicts.forEach((conflict) =>
      lines.push(`- Conflict between peers: ${JSON.stringify(conflict)}`),
    );
    lines.push(
      "",
      "What to do:",
      "- Prefer a version inside the declared range, or wait for the dependent to support the new one.",
      `- If the gap is accepted on purpose, add an entry (dependent, peer, installedMajor, reason, reviewBy) to ${EXCEPTIONS_FILE}.`,
      "- A missing peer or a conflict has no exception: fix the dependencies.",
      "- Details: docs/dependencies.md, section « Peer dependencies ».",
    );
  }
  if (unused.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(
      `${EXCEPTIONS_FILE} lists gaps that no longer exist. Remove these entries:`,
    );
    for (const exception of unused)
      lines.push(`- ${describeException(exception)}: ${exception.reason}`);
  }
  if (expired.length > 0) {
    if (lines.length > 0) lines.push("");
    lines.push(
      `Warning: these exceptions of ${EXCEPTIONS_FILE} are past their review date. Check whether they are still needed, then move the date or remove the entry:`,
    );
    for (const exception of expired)
      lines.push(`- ${describeException(exception)}: ${exception.reason}`);
  }
  return lines.join("\n");
}

/**
 * Runs `pnpm peers check` on the lockfile of a directory and returns its JSON.
 * The command exits with 1 when it finds gaps and still prints the JSON; any
 * other outcome (no pnpm, no JSON) is an error, never a pass.
 */
export function runPeersCheck(directory, spawn = spawnSync) {
  const result = spawn(
    "pnpm",
    ["peers", "check", "--lockfile-only", "--json", "--dir", directory],
    { encoding: "utf8" },
  );
  if (result.error) {
    throw new Error(`Could not run pnpm: ${result.error.message}`);
  }
  try {
    return JSON.parse(result.stdout);
  } catch {
    const detail = (result.stderr || result.stdout || "").trim().slice(0, 300);
    throw new Error(
      `pnpm peers check gave no JSON (exit code ${result.status}). ${detail}`,
    );
  }
}

/** Runs the check on a lockfile given as text, in a throwaway directory. */
export function runOnLockfile(lockfile, run = runPeersCheck) {
  const directory = mkdtempSync(join(tmpdir(), "peers-"));
  try {
    copyFileSync(join(ROOT, "package.json"), join(directory, "package.json"));
    writeFileSync(join(directory, "pnpm-lock.yaml"), lockfile);
    return run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * The command. Returns the exit code. The pieces it needs from outside are
 * parameters so that the tests can replace them.
 */
export function main(
  args,
  {
    readStdin = () => readFileSync(0, "utf8"),
    run = runPeersCheck,
    readExceptions = () => readFileSync(EXCEPTIONS_URL, "utf8"),
    today = new Date().toISOString().slice(0, 10),
    log = console.log,
    error = console.error,
  } = {},
) {
  if (args.length > 1 || (args.length === 1 && args[0] !== "--stdin")) {
    error("Usage: node scripts/check-peers.mjs [--stdin]");
    return 2;
  }
  try {
    const exceptions = parseExceptions(readExceptions());
    const report =
      args[0] === "--stdin" ? runOnLockfile(readStdin()) : run(ROOT);
    const outcome = evaluate(collectIssues(report), exceptions, today);
    const failed =
      outcome.failures.length > 0 ||
      outcome.conflicts.length > 0 ||
      outcome.unused.length > 0;
    const text = formatReport(outcome);
    if (text) (failed ? error : log)(text);
    if (!failed)
      log(
        `Peer dependencies: no unexpected gap (${exceptions.length} accepted).`,
      );
    return failed ? 1 : 0;
  } catch (caught) {
    error(`Peer dependencies: the check could not run. ${caught.message}`);
    return 2;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
