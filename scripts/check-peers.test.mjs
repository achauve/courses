// @vitest-environment node
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  collectIssues,
  evaluate,
  formatReport,
  main,
  majorOf,
  parseExceptions,
  runOnLockfile,
  runPeersCheck,
} from "./check-peers.mjs";

// A small lockfile of made-up packages: `example-plugin` supports
// `example-host` ^1.0.0 (`peerRange`), and `example-host` 2.0.0 is installed.
function sampleLockfile(peerRange, { optional = false } = {}) {
  const meta = optional
    ? "\n    peerDependenciesMeta:\n      example-host:\n        optional: true"
    : "";
  return `lockfileVersion: '9.0'

settings:
  autoInstallPeers: true
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      example-host:
        specifier: 2.0.0
        version: 2.0.0
      example-plugin:
        specifier: 1.0.0
        version: 1.0.0(example-host@2.0.0)

packages:

  example-host@2.0.0:
    resolution: {integrity: sha512-AAAA}

  example-plugin@1.0.0:
    resolution: {integrity: sha512-BBBB}
    peerDependencies:
      example-host: ${peerRange}${meta}

snapshots:

  example-host@2.0.0: {}

  example-plugin@1.0.0(example-host@2.0.0):
    dependencies:
      example-host: 2.0.0
`;
}

// Same, with `example-host` absent: the required peer is missing.
const MISSING_LOCKFILE = `lockfileVersion: '9.0'

settings:
  autoInstallPeers: false
  excludeLinksFromLockfile: false

importers:

  .:
    dependencies:
      example-plugin:
        specifier: 1.0.0
        version: 1.0.0

packages:

  example-plugin@1.0.0:
    resolution: {integrity: sha512-BBBB}
    peerDependencies:
      example-host: ^1.0.0

snapshots:

  example-plugin@1.0.0: {}
`;

const directories = [];

/** A directory with a package.json and the given lockfile; removed after the test. */
function projectWith(lockfile) {
  const directory = mkdtempSync(join(tmpdir(), "peers-test-"));
  directories.push(directory);
  writeFileSync(
    join(directory, "package.json"),
    JSON.stringify({
      name: "sample",
      private: true,
      dependencies: { "example-plugin": "1.0.0", "example-host": "2.0.0" },
    }),
  );
  writeFileSync(join(directory, "pnpm-lock.yaml"), lockfile);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const EXCEPTION = {
  dependent: "example-plugin",
  peer: "example-host",
  installedMajor: 2,
  reason: "The plugin works with the host 2 in practice.",
  reviewBy: "2027-03-27",
};

const OUT_OF_RANGE_REPORT = {
  ".": {
    bad: {
      "example-host": [
        {
          parents: [
            { name: "example-app", version: "3.0.0" },
            { name: "example-plugin", version: "1.0.0" },
          ],
          optional: false,
          wantedRange: "^1.0.0",
          foundVersion: "2.0.0",
          resolvedFrom: [],
        },
      ],
    },
    missing: {},
    conflicts: [],
    intersections: {},
  },
};

const CLEAN_REPORT = {
  ".": { bad: {}, missing: {}, conflicts: [], intersections: {} },
};

describe("majorOf", () => {
  it("reads the major version", () => {
    expect(majorOf("10.17.0")).toBe(10);
    expect(majorOf("2.0.0-beta.1")).toBe(2);
  });

  it("gives null when there is none", () => {
    expect(majorOf(null)).toBeNull();
    expect(majorOf("latest")).toBeNull();
    expect(majorOf(".1.0")).toBeNull();
  });
});

describe("parseExceptions", () => {
  it("accepts a well-formed list, and an empty one", () => {
    expect(parseExceptions(JSON.stringify([EXCEPTION]))).toEqual([EXCEPTION]);
    expect(parseExceptions("[]")).toEqual([]);
  });

  it("refuses what is not JSON or not a list", () => {
    expect(() => parseExceptions("{")).toThrow(/not valid JSON/);
    expect(() => parseExceptions("{}")).toThrow(/must be a JSON array/);
  });

  it.each(["dependent", "peer", "reason"])(
    "refuses an entry without %s",
    (key) => {
      expect(() =>
        parseExceptions(JSON.stringify([{ ...EXCEPTION, [key]: "  " }])),
      ).toThrow(new RegExp(`entry 1: "${key}"`));
      const without = { ...EXCEPTION };
      delete without[key];
      expect(() => parseExceptions(JSON.stringify([without]))).toThrow(
        new RegExp(`"${key}"`),
      );
    },
  );

  it("refuses an entry that is not an object", () => {
    expect(() => parseExceptions("[null]")).toThrow(/"dependent"/);
  });

  it("refuses an installed major that is not a whole number", () => {
    expect(() =>
      parseExceptions(JSON.stringify([{ ...EXCEPTION, installedMajor: "2" }])),
    ).toThrow(/installedMajor/);
    expect(() =>
      parseExceptions(JSON.stringify([{ ...EXCEPTION, installedMajor: 2.5 }])),
    ).toThrow(/installedMajor/);
    expect(() =>
      parseExceptions(JSON.stringify([{ ...EXCEPTION, installedMajor: -1 }])),
    ).toThrow(/installedMajor/);
  });

  it.each(["2027-3-27", "27/03/2027", "2027-02-30", "", 20270327])(
    "refuses the review date %j",
    (reviewBy) => {
      expect(() =>
        parseExceptions(JSON.stringify([{ ...EXCEPTION, reviewBy }])),
      ).toThrow(/reviewBy/);
    },
  );

  it("names the entry that is wrong", () => {
    expect(() =>
      parseExceptions(
        JSON.stringify([EXCEPTION, { ...EXCEPTION, reviewBy: "soon" }]),
      ),
    ).toThrow(/entry 2/);
  });
});

describe("collectIssues", () => {
  it("names the package that declares the peer, the last of the parents", () => {
    const { issues, conflicts } = collectIssues(OUT_OF_RANGE_REPORT);
    expect(conflicts).toEqual([]);
    expect(issues).toEqual([
      {
        kind: "out-of-range",
        dependent: "example-plugin",
        dependentVersion: "1.0.0",
        peer: "example-host",
        wantedRange: "^1.0.0",
        foundVersion: "2.0.0",
      },
    ]);
  });

  it("keeps a gap reached through several paths once", () => {
    const entry = OUT_OF_RANGE_REPORT["."].bad["example-host"][0];
    const otherPath = {
      ...entry,
      parents: [{ name: "example-other", version: "1.0.0" }, ...entry.parents],
    };
    const report = {
      ".": {
        ...OUT_OF_RANGE_REPORT["."],
        bad: { "example-host": [entry, otherPath] },
      },
    };
    expect(collectIssues(report).issues).toHaveLength(1);
  });

  it("keeps the same gap of two projects once, and two dependents apart", () => {
    const entry = OUT_OF_RANGE_REPORT["."].bad["example-host"][0];
    const second = {
      ...entry,
      parents: [{ name: "example-second", version: "1.0.0" }],
    };
    const report = {
      ".": {
        ...OUT_OF_RANGE_REPORT["."],
        bad: { "example-host": [entry, second] },
      },
      "packages/other": OUT_OF_RANGE_REPORT["."],
    };
    expect(
      collectIssues(report).issues.map((issue) => issue.dependent),
    ).toEqual(["example-plugin", "example-second"]);
  });

  it("reports a missing peer, which has no installed version", () => {
    const report = {
      ".": {
        bad: {},
        missing: {
          "example-host": [
            {
              parents: [{ name: "example-plugin", version: "1.0.0" }],
              optional: false,
              wantedRange: "^1.0.0",
            },
          ],
        },
        conflicts: [],
        intersections: {},
      },
    };
    expect(collectIssues(report).issues).toEqual([
      {
        kind: "missing",
        dependent: "example-plugin",
        dependentVersion: "1.0.0",
        peer: "example-host",
        wantedRange: "^1.0.0",
        foundVersion: null,
      },
    ]);
  });

  it("passes conflicts on, and tolerates a project with no group at all", () => {
    const report = {
      ".": { conflicts: [{ peer: "example-host" }] },
      other: {},
    };
    expect(collectIssues(report)).toEqual({
      issues: [],
      conflicts: [{ peer: "example-host" }],
    });
  });

  it("copes with an entry that has no parents", () => {
    const report = {
      ".": {
        bad: {
          "example-host": [{ wantedRange: "^1.0.0", foundVersion: "2.0.0" }],
        },
      },
    };
    expect(collectIssues(report).issues[0]).toMatchObject({
      dependent: "(unknown)",
      dependentVersion: "?",
    });
  });
});

describe("evaluate", () => {
  const found = collectIssues(OUT_OF_RANGE_REPORT);

  it("fails on a gap no exception covers", () => {
    const outcome = evaluate(found, [], "2026-12-27");
    expect(outcome.failures).toHaveLength(1);
    expect(outcome.unused).toEqual([]);
  });

  it("tolerates a gap its exception covers", () => {
    const outcome = evaluate(found, [EXCEPTION], "2026-12-27");
    expect(outcome).toEqual({
      failures: [],
      conflicts: [],
      unused: [],
      expired: [],
    });
  });

  it.each([
    ["another dependent", { dependent: "example-second" }],
    ["another peer", { peer: "example-other" }],
    ["another major", { installedMajor: 3 }],
  ])(
    "does not let an exception for %s cover the gap, and calls it unused",
    (_name, change) => {
      const exception = { ...EXCEPTION, ...change };
      const outcome = evaluate(found, [exception], "2026-12-27");
      expect(outcome.failures).toHaveLength(1);
      expect(outcome.unused).toEqual([exception]);
    },
  );

  it("calls an exception unused when the gap is gone", () => {
    const outcome = evaluate(
      collectIssues(CLEAN_REPORT),
      [EXCEPTION],
      "2026-12-27",
    );
    expect(outcome.failures).toEqual([]);
    expect(outcome.unused).toEqual([EXCEPTION]);
  });

  it("never covers a missing peer", () => {
    const missing = {
      issues: [{ ...found.issues[0], kind: "missing", foundVersion: null }],
      conflicts: [],
    };
    const outcome = evaluate(missing, [EXCEPTION], "2026-12-27");
    expect(outcome.failures).toHaveLength(1);
  });

  it("keeps conflicts", () => {
    const outcome = evaluate(
      { issues: [], conflicts: [{ peer: "example-host" }] },
      [],
      "2026-12-27",
    );
    expect(outcome.conflicts).toHaveLength(1);
  });

  it("flags an exception past its review date, on the day after only", () => {
    expect(evaluate(found, [EXCEPTION], "2027-03-27").expired).toEqual([]);
    expect(evaluate(found, [EXCEPTION], "2027-03-28").expired).toEqual([
      EXCEPTION,
    ]);
  });

  it("does not call an unused exception expired too", () => {
    const outcome = evaluate(
      collectIssues(CLEAN_REPORT),
      [EXCEPTION],
      "2030-01-01",
    );
    expect(outcome.expired).toEqual([]);
  });
});

describe("formatReport", () => {
  it("says nothing when there is nothing to say", () => {
    expect(
      formatReport({ failures: [], conflicts: [], unused: [], expired: [] }),
    ).toBe("");
  });

  it("names the package, the bound, the installed version and what to do", () => {
    const text = formatReport({
      ...evaluate(collectIssues(OUT_OF_RANGE_REPORT), [], "2026-12-27"),
    });
    expect(text).toContain(
      'example-plugin@1.0.0 supports "example-host" ^1.0.0, and the lockfile installs 2.0.0.',
    );
    expect(text).toContain("What to do:");
    expect(text).toContain("scripts/peer-exceptions.json");
    expect(text).toContain("docs/dependencies.md");
  });

  it("says a required peer is missing, and lists conflicts", () => {
    const text = formatReport({
      failures: [
        {
          kind: "missing",
          dependent: "example-plugin",
          dependentVersion: "1.0.0",
          peer: "example-host",
          wantedRange: "^1.0.0",
          foundVersion: null,
        },
      ],
      conflicts: [{ peer: "example-host" }],
      unused: [],
      expired: [],
    });
    expect(text).toContain(
      'example-plugin@1.0.0 needs "example-host" ^1.0.0, and the lockfile installs none.',
    );
    expect(text).toContain('Conflict between peers: {"peer":"example-host"}');
  });

  it("asks to remove an exception that has no gap any more, with its reason", () => {
    const text = formatReport({
      failures: [],
      conflicts: [],
      unused: [EXCEPTION],
      expired: [],
    });
    expect(text).toContain("Remove these entries:");
    expect(text).toContain(
      `example-plugin / example-host 2.x (review by 2027-03-27): ${EXCEPTION.reason}`,
    );
    expect(text).not.toContain("What to do:");
  });

  it("warns about an exception past its review date", () => {
    const text = formatReport({
      failures: [],
      conflicts: [],
      unused: [],
      expired: [EXCEPTION],
    });
    expect(text).toMatch(/^Warning: .*past their review date/);
  });

  it("separates the parts", () => {
    const text = formatReport({
      ...evaluate(collectIssues(OUT_OF_RANGE_REPORT), [], "x"),
      unused: [EXCEPTION],
      expired: [EXCEPTION],
    });
    expect(text).toContain("\n\nWhat to do:");
    expect(text).toContain("\n\nscripts/peer-exceptions.json lists gaps");
    expect(text).toContain("\n\nWarning: these exceptions");
  });
});

describe("runPeersCheck, on a sample lockfile (the pnpm of the project)", () => {
  it("reports a version outside the declared range", () => {
    const outcome = collectIssues(
      runPeersCheck(projectWith(sampleLockfile("^1.0.0"))),
    );
    expect(outcome.issues).toEqual([
      expect.objectContaining({
        kind: "out-of-range",
        dependent: "example-plugin",
        peer: "example-host",
        wantedRange: "^1.0.0",
        foundVersion: "2.0.0",
      }),
    ]);
  });

  it("also reports an optional peer that is installed outside the range", () => {
    const outcome = collectIssues(
      runPeersCheck(projectWith(sampleLockfile("^1.0.0", { optional: true }))),
    );
    expect(outcome.issues).toHaveLength(1);
  });

  it("finds nothing when the version is inside the range", () => {
    expect(
      collectIssues(
        runPeersCheck(projectWith(sampleLockfile("^1.0.0 || ^2.0.0"))),
      ).issues,
    ).toEqual([]);
  });

  it("reports a required peer that is missing", () => {
    const outcome = collectIssues(runPeersCheck(projectWith(MISSING_LOCKFILE)));
    expect(outcome.issues).toEqual([
      expect.objectContaining({
        kind: "missing",
        peer: "example-host",
        foundVersion: null,
      }),
    ]);
  });

  it("is an error, not a pass, when pnpm cannot be started", () => {
    expect(() =>
      runPeersCheck("somewhere", () => ({
        error: new Error("spawn pnpm ENOENT"),
      })),
    ).toThrow(/Could not run pnpm: spawn pnpm ENOENT/);
  });

  it("is an error, not a pass, when pnpm gives no JSON", () => {
    expect(() =>
      runPeersCheck(join(tmpdir(), "peers-test-no-such-directory")),
    ).toThrow(/gave no JSON/);
  });
});

describe("runOnLockfile", () => {
  it("gives the lockfile to the check in a directory of its own, and removes it afterwards", () => {
    let seen;
    const report = runOnLockfile("lockfileVersion: '9.0'\n", (directory) => {
      seen = {
        directory,
        lockfile: readFileSync(join(directory, "pnpm-lock.yaml"), "utf8"),
        hasPackageJson: existsSync(join(directory, "package.json")),
      };
      return CLEAN_REPORT;
    });
    expect(report).toBe(CLEAN_REPORT);
    expect(seen).toMatchObject({
      lockfile: "lockfileVersion: '9.0'\n",
      hasPackageJson: true,
    });
    expect(existsSync(seen.directory)).toBe(false);
  });

  it("removes the directory when the check fails", () => {
    let directory;
    expect(() =>
      runOnLockfile("", (given) => {
        directory = given;
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(existsSync(directory)).toBe(false);
  });
});

describe("main", () => {
  function run(args, deps) {
    const logs = [];
    const errors = [];
    const code = main(args, {
      today: "2026-12-27",
      readExceptions: () => JSON.stringify([EXCEPTION]),
      log: (text) => logs.push(text),
      error: (text) => errors.push(text),
      ...deps,
    });
    return { code, logs: logs.join("\n"), errors: errors.join("\n") };
  }

  it("passes when every gap is accepted, and says how many are", () => {
    const { code, logs, errors } = run([], { run: () => OUT_OF_RANGE_REPORT });
    expect(code).toBe(0);
    expect(logs).toBe("Peer dependencies: no unexpected gap (1 accepted).");
    expect(errors).toBe("");
  });

  it("fails on a gap that is not accepted, with the message", () => {
    const { code, errors } = run([], {
      run: () => OUT_OF_RANGE_REPORT,
      readExceptions: () => "[]",
    });
    expect(code).toBe(1);
    expect(errors).toContain(
      'example-plugin@1.0.0 supports "example-host" ^1.0.0',
    );
  });

  it("fails on an exception that has no gap any more", () => {
    const { code, errors } = run([], { run: () => CLEAN_REPORT });
    expect(code).toBe(1);
    expect(errors).toContain("Remove these entries");
  });

  it("only warns about an exception past its review date", () => {
    const { code, logs } = run([], {
      run: () => OUT_OF_RANGE_REPORT,
      today: "2027-06-01",
    });
    expect(code).toBe(0);
    expect(logs).toContain("past their review date");
  });

  it("exits 2, not 0, when pnpm cannot run", () => {
    const { code, errors } = run([], {
      run: () => {
        throw new Error("Could not run pnpm: nope");
      },
    });
    expect(code).toBe(2);
    expect(errors).toContain(
      "the check could not run. Could not run pnpm: nope",
    );
  });

  it("exits 2 when the exceptions file is wrong", () => {
    const { code, errors } = run([], {
      run: () => CLEAN_REPORT,
      readExceptions: () => "[{}]",
    });
    expect(code).toBe(2);
    expect(errors).toContain('"dependent"');
  });

  it("reads the lockfile from the standard input with --stdin", () => {
    const { code, errors } = run(["--stdin"], {
      readStdin: () => sampleLockfile("^1.0.0"),
      readExceptions: () => "[]",
    });
    expect(code).toBe(1);
    expect(errors).toContain(
      'example-plugin@1.0.0 supports "example-host" ^1.0.0',
    );
  });

  it("refuses any argument but --stdin", () => {
    for (const args of [["some/path"], ["--stdin", "more"]]) {
      const { code, errors } = run(args, { run: () => CLEAN_REPORT });
      expect(code).toBe(2);
      expect(errors).toContain("Usage:");
    }
  });

  it("accepts the lockfile of the repository as it is now", () => {
    const { code, logs, errors } = run([], {
      readExceptions: undefined,
      run: undefined,
    });
    expect(errors).toBe("");
    expect(logs).toMatch(/no unexpected gap/);
    expect(code).toBe(0);
  });
});

describe("the command line", () => {
  const script = fileURLToPath(new URL("./check-peers.mjs", import.meta.url));

  function cli(args, input) {
    return spawnSync(process.execPath, [script, ...args], {
      encoding: "utf8",
      input,
    });
  }

  it("passes on the lockfile of the repository", () => {
    const result = cli([]);
    expect(result.stderr).toBe("");
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/no unexpected gap/);
  });

  it("fails on a lockfile given on the standard input that has an unaccepted gap", () => {
    const result = cli(["--stdin"], sampleLockfile("^1.0.0"));
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(
      'example-plugin@1.0.0 supports "example-host" ^1.0.0',
    );
  });

  it("refuses a path as an argument", () => {
    const result = cli(["pnpm-lock.yaml"]);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("Usage:");
  });
});
