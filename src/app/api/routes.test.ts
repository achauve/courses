// @vitest-environment node
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

const routes = readdirSync(__dirname, { recursive: true, encoding: "utf8" })
  .filter((file) => path.basename(file) === "route.ts")
  .sort();

describe("the routes of the API", () => {
  it("are all here", () => {
    expect(routes.length).toBeGreaterThanOrEqual(7);
  });

  // Read by Next.js in the source: it must be written there as a number.
  it.each(routes)("%s states how long it may run", (file) => {
    const source = readFileSync(path.join(__dirname, file), "utf8");
    expect(source).toMatch(/^export const maxDuration = 60;$/m);
  });
});
