// @vitest-environment node
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

// Which browsers each end-to-end test runs on (ticket #312): both, or the only
// one that `onlyOn` names (e2e/one-browser.ts). Playwright lists the tests here
// and runs none: no browser, no server.
const ROOT = fileURLToPath(new URL("..", import.meta.url));
const PLAYWRIGHT = createRequire(import.meta.url).resolve(
  "@playwright/test/cli",
);
const BROWSERS = ["chromium", "mobile-safari"];
const ONLY_ON = {
  "only-chromium": ["chromium"],
  "only-webkit": ["mobile-safari"],
};

/** The tests of a configuration: name → its tags and the browsers it runs on. */
function listTests(config) {
  const { stdout, stderr } = spawnSync(
    process.execPath,
    [PLAYWRIGHT, "test", "--list", "--reporter=json", `--config=${config}`],
    { cwd: ROOT, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (!stdout.startsWith("{")) throw new Error(stderr || stdout);
  const report = JSON.parse(stdout);
  expect(report.errors).toEqual([]);

  const tests = new Map();
  const visit = (suite, titles) => {
    for (const spec of suite.specs ?? []) {
      const name = [...titles, spec.title].join(" › ");
      const entry = tests.get(name) ?? { tags: spec.tags, browsers: [] };
      for (const { projectName } of spec.tests) {
        // `chromium`, `chromium-device` and `chromium-sign-in` are one browser.
        entry.browsers.push(projectName.replace(/-(device|sign-in)$/, ""));
      }
      tests.set(name, entry);
    }
    for (const child of suite.suites ?? []) {
      visit(child, [...titles, child.title]);
    }
  };
  for (const file of report.suites) visit(file, [file.title]);
  return tests;
}

describe("the browsers of the end-to-end tests", () => {
  let written;
  let run;

  beforeAll(() => {
    written = listTests("e2e/every-test.config.ts");
    run = listTests("playwright.config.ts");
  }, 60_000);

  it("loses no test: each one written runs somewhere", () => {
    expect(written.size).toBeGreaterThan(0);
    expect([...written.keys()].filter((name) => !run.has(name))).toEqual([]);
  });

  it("runs each test on both browsers, or on the only one it names", () => {
    const wrong = [];
    for (const [name, { tags }] of written) {
      const marks = tags.filter((tag) => tag.startsWith("only-"));
      const expected = marks.length === 0 ? BROWSERS : ONLY_ON[marks[0]];
      const actual = (run.get(name)?.browsers ?? []).toSorted();
      if (marks.length > 1 || String(actual) !== String(expected)) {
        wrong.push({ name, marks, runsOn: actual });
      }
    }
    expect(wrong).toEqual([]);
  });
});
