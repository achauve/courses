// @vitest-environment node
import { spawnSync } from "node:child_process";
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  checkOtelPeers,
  readPackages,
  satisfies,
} from "./check-otel-peers.mjs";

// The part of a pnpm lockfile this check reads, with fictional versions: the
// `packages:` section, where `@vercel/otel` lists its peer dependencies.
function lockfile({ api = "1.9.1", logs = "0.223.3", resources = "2.12.2" }) {
  return `lockfileVersion: '9.0'

importers:

  .:
    dependencies:
      '@vercel/otel':
        specifier: ^2.3.0
        version: 2.3.0

packages:

  '@opentelemetry/api-logs@${logs}':
    resolution: {integrity: sha512-fictional}
    engines: {node: '>=8.0.0'}

  '@opentelemetry/api@${api}': {}

  '@opentelemetry/core@2.12.2':
    resolution: {integrity: sha512-fictional}
    peerDependencies:
      '@opentelemetry/api': '>=1.0.0 <1.10.0'

  '@opentelemetry/resources@${resources}':
    resolution: {integrity: sha512-fictional}

  '@vercel/otel@2.3.0':
    resolution: {integrity: sha512-fictional}
    peerDependencies:
      '@opentelemetry/api': '>=1.9.0 <2.0.0'
      '@opentelemetry/api-logs': '>=0.200.0 <0.300.0'
      '@opentelemetry/resources': '>=2.0.0 <3.0.0'

snapshots:

  '@opentelemetry/api@1.99.0': {}
`;
}

describe("satisfies", () => {
  it.each([
    ["1.9.0", ">=1.9.0 <2.0.0", true],
    ["1.10.0", ">=1.9.0 <2.0.0", true],
    ["2.0.0", ">=1.9.0 <2.0.0", false],
    ["1.8.9", ">=1.9.0 <2.0.0", false],
    ["0.223.3", ">=0.200.0 <0.300.0", true],
    ["0.300.0", ">=0.200.0 <0.300.0", false],
    ["3.2.0", ">=2.0.0 <3.0.0", false],
    ["2.12.2", "^2.0.0", true],
    ["3.0.0", "^2.0.0", false],
    ["0.223.3", "^0.223.0", true],
    ["0.224.0", "^0.223.0", false],
    ["1.2.9", "~1.2.3", true],
    ["1.3.0", "~1.2.3", false],
    ["4.0.0", "^2.0.0 || ^4.0.0", true],
    ["3.0.0", "^2.0.0 || ^4.0.0", false],
    ["1.9.1", ">= 1.9.0 < 2.0.0", true],
    ["1.9.1", "1.9.1", true],
    ["1.9.2", "1.9.1", false],
  ])("%s in %s: %s", (version, range, expected) => {
    expect(satisfies(version, range)).toBe(expected);
  });

  it("refuses what it cannot read instead of guessing", () => {
    expect(() => satisfies("1.0.0-beta.1", "^1.0.0")).toThrow(
      /Unsupported version/,
    );
    expect(() => satisfies("1.0.0", "*")).toThrow(/Unsupported range/);
    expect(() => satisfies("1.0.0", "1.x")).toThrow(/Unsupported range/);
    expect(() => satisfies("1.0.0", "")).toThrow(/Empty range/);
  });
});

describe("checkOtelPeers", () => {
  it("passes when every version is inside the peer ranges", () => {
    expect(checkOtelPeers(lockfile({}))).toEqual([]);
  });

  it("names every version outside the range, whatever the package", () => {
    const problems = checkOtelPeers(
      lockfile({ logs: "3.2.0", resources: "3.2.0" }),
    );

    expect(problems).toEqual([
      '@opentelemetry/api-logs@3.2.0 is outside ">=0.200.0 <0.300.0", the range @vercel/otel@2.3.0 supports.',
      '@opentelemetry/resources@3.2.0 is outside ">=2.0.0 <3.0.0", the range @vercel/otel@2.3.0 supports.',
    ]);
  });

  it("does not hold a package that @vercel/otel names no range for", () => {
    // `core` is not a peer dependency of @vercel/otel: its own peer range is
    // not this check's business.
    expect(checkOtelPeers(lockfile({ api: "1.9.1" }))).toEqual([]);
  });

  it("ignores the snapshots section", () => {
    // `@opentelemetry/api@1.99.0` sits in `snapshots:` of the fixture only.
    expect(checkOtelPeers(lockfile({}))).toEqual([]);
  });

  it("fails when it has no range to compare with", () => {
    const withoutOtel = lockfile({}).replace(
      /\n {2}'@vercel\/otel@2\.3\.0':[\s\S]*?\n\nsnapshots:/,
      "\n\nsnapshots:",
    );

    expect(checkOtelPeers(withoutOtel)).toEqual([
      expect.stringContaining("@vercel/otel is not in the lockfile"),
    ]);
  });

  it("fails when @vercel/otel stops declaring OpenTelemetry peers", () => {
    const withoutPeers = lockfile({}).replace(
      /( {4}peerDependencies:\n)( {6}'@opentelemetry\/[^\n]*\n)+(?=\nsnapshots:)/,
      "",
    );

    expect(checkOtelPeers(withoutPeers)).toEqual([
      expect.stringContaining("declares no @opentelemetry/* peer dependency"),
    ]);
  });

  it("fails when @vercel/otel is installed twice", () => {
    const twice = lockfile({}).replace(
      "\nsnapshots:",
      "\n  '@vercel/otel@2.4.0':\n    resolution: {integrity: sha512-fictional}\n\nsnapshots:",
    );

    expect(checkOtelPeers(twice)).toEqual([
      expect.stringContaining("installed in several versions (2.3.0, 2.4.0)"),
    ]);
  });
});

describe("readPackages", () => {
  it("reads the entries and the peers of @vercel/otel", () => {
    const { entries, peers } = readPackages(lockfile({}));

    expect(entries.map((entry) => `${entry.name}@${entry.version}`)).toEqual([
      "@opentelemetry/api-logs@0.223.3",
      "@opentelemetry/api@1.9.1",
      "@opentelemetry/core@2.12.2",
      "@opentelemetry/resources@2.12.2",
      "@vercel/otel@2.3.0",
    ]);
    expect(peers.get("2.3.0")).toEqual({
      "@opentelemetry/api": ">=1.9.0 <2.0.0",
      "@opentelemetry/api-logs": ">=0.200.0 <0.300.0",
      "@opentelemetry/resources": ">=2.0.0 <3.0.0",
    });
  });
});

describe("the lockfile of the repository", () => {
  // This is the check of the CI: a pull request that brings an OpenTelemetry
  // package outside what @vercel/otel supports fails here. See "OpenTelemetry"
  // in docs/dependencies.md.
  it("holds the OpenTelemetry packages inside what @vercel/otel supports", async () => {
    const text = await readFile(
      new URL("../pnpm-lock.yaml", import.meta.url),
      "utf8",
    );

    expect(checkOtelPeers(text)).toEqual([]);
  });
});

describe("the command line", () => {
  const script = new URL("./check-otel-peers.mjs", import.meta.url);

  function run(args, input) {
    return spawnSync(process.execPath, [script.pathname, ...args], {
      input,
      encoding: "utf8",
    });
  }

  it("checks the lockfile of the repository without an argument", () => {
    const result = run([]);

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("pnpm-lock.yaml");
  });

  it("checks a lockfile given on the standard input", () => {
    const ok = run(["--stdin"], lockfile({}));
    const bad = run(["--stdin"], lockfile({ resources: "3.2.0" }));

    expect(ok.status).toBe(0);
    expect(bad.status).toBe(1);
    expect(bad.stderr).toContain("@opentelemetry/resources@3.2.0 is outside");
  });

  it("takes no path: any other argument is refused", () => {
    const result = run(["some/other/pnpm-lock.yaml"]);

    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
  });
});
