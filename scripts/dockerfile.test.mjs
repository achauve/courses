// @vitest-environment node
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The Dockerfile at the root is built by hand, and by nobody in the CI: these
// tests keep what must stay true of it when Dependabot moves its base image
// (ticket #324, docs/self-hosting.md).
const read = (file) =>
  readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const dockerfile = read("Dockerfile");
const instructions = dockerfile
  .split("\n")
  .filter((line) => /^[A-Z]+ /.test(line));
const froms = instructions.filter((line) => line.startsWith("FROM "));

describe("Dockerfile", () => {
  it("starts from a Node.js image pinned by digest", () => {
    const [first] = froms;
    expect(first).toMatch(
      /^FROM node:\d+\.\d+\.\d+-[a-z0-9-]+@sha256:[0-9a-f]{64} AS base$/,
    );
  });

  it("stays on the major version of .nvmrc", () => {
    const wanted = read(".nvmrc").trim().split(".")[0];
    const image = /^FROM node:(\d+)\./.exec(froms[0])?.[1];
    expect(image).toBe(wanted);
  });

  it("builds every other stage from the first one", () => {
    expect(
      froms.slice(1).every((line) => /^FROM base AS \w+$/.test(line)),
    ).toBe(true);
  });

  it("runs as a user without privileges", () => {
    const users = instructions.filter((line) => line.startsWith("USER "));
    expect(users.at(-1)).toBe("USER node");
    // After the last stage starts, and before the command.
    const last = instructions.lastIndexOf(froms.at(-1));
    expect(instructions.indexOf("USER node", last)).toBeGreaterThan(last);
  });

  it("holds no value of an environment", () => {
    const envs = instructions.filter((line) => line.startsWith("ENV "));
    expect(envs.join("\n")).not.toMatch(
      /DATABASE_URL|AUTH_|RESEND_|SENTRY|APP_URL/,
    );
  });
});

describe(".dockerignore", () => {
  it("refuses everything first, so that no file of the machine goes in by accident", () => {
    const lines = read(".dockerignore")
      .split("\n")
      .filter((line) => line !== "" && !line.startsWith("#"));
    expect(lines[0]).toBe("*");
    expect(lines.join("\n")).not.toMatch(/^!\.env/m);
  });
});
