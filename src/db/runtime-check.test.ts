import type { Client } from "pg";
import { describe, expect, it } from "vitest";

import type { RuntimeAccessReport } from "./runtime-access";
import { runRuntimeCheck, type RuntimeCheckDeps } from "./runtime-check";

// Fake addresses: example.test never resolves.
const OWNER = "postgres://owner:fake-password@db.example.test/courses";
const RUNTIME = "postgres://runtime:fake-password@pool.example.test/courses";

const DIFFERENT = { DATABASE_URL: RUNTIME, DATABASE_URL_UNPOOLED: OWNER };
const SAME = { DATABASE_URL: OWNER, DATABASE_URL_UNPOOLED: OWNER };

const REDUCED: RuntimeAccessReport = {
  superuser: false,
  usage: true,
  canCreate: false,
  broad: false,
  owned: [],
  missing: [],
  excess: [],
};

function run(
  env: Record<string, string | undefined>,
  parts: Partial<RuntimeCheckDeps> = {},
) {
  const lines = {
    log: [] as string[],
    warn: [] as string[],
    error: [] as string[],
  };
  const opened: string[] = [];
  const ended: number[] = [];
  const client = { end: async () => void ended.push(1) } as unknown as Client;
  const deps: RuntimeCheckDeps = {
    env,
    open: async (url) => {
      opened.push(url);
      return client;
    },
    read: async () => REDUCED,
    pause: async () => {},
    log: (line) => lines.log.push(line),
    warn: (line) => lines.warn.push(line),
    error: (line) => lines.error.push(line),
    ...parts,
  };
  return runRuntimeCheck(deps).then((code) => ({
    code,
    ...lines,
    opened,
    ended,
  }));
}

/** Nothing printed holds an address, a password or a user name. */
function expectNoSecret(result: {
  log: string[];
  warn: string[];
  error: string[];
}) {
  const text = [...result.log, ...result.warn, ...result.error].join("\n");
  for (const secret of [
    "fake-password",
    "example.test",
    "owner",
    "runtime",
    "postgres://",
  ]) {
    expect(text).not.toContain(secret);
  }
}

describe("runRuntimeCheck, with two different users", () => {
  it("passes when the rights are as intended, and says so", async () => {
    const result = await run(DIFFERENT);

    expect(result.code).toBe(0);
    expect(result.opened).toEqual([RUNTIME]);
    expect(result.log).toEqual([
      expect.stringContaining("cannot change the schema"),
    ]);
    expect(result.warn).toEqual([]);
    expect(result.ended).toHaveLength(1);
  });

  it("fails when the application cannot connect, after three tries", async () => {
    let tries = 0;
    const result = await run(DIFFERENT, {
      open: async () => {
        tries++;
        throw new Error("password authentication failed for fake-password");
      },
    });

    expect(tries).toBe(3);
    expect(result.code).toBe(1);
    expect(result.error).toEqual([
      expect.stringMatching(
        /cannot connect.*The previous version stays online\.$/,
      ),
    ]);
    expectNoSecret(result);
  });

  it("connects at the second try when the database was asleep", async () => {
    let tries = 0;
    const result = await run(DIFFERENT, {
      open: async () => {
        if (++tries === 1) throw new Error("timeout");
        return { end: async () => {} } as unknown as Client;
      },
    });

    expect(result.code).toBe(0);
    expect(tries).toBe(2);
  });

  it("fails when a right the application needs is missing", async () => {
    const result = await run(DIFFERENT, {
      read: async () => ({ ...REDUCED, missing: ["dishes: UPDATE"] }),
    });

    expect(result.code).toBe(1);
    expect(result.error.join("\n")).toContain("dishes: UPDATE");
    expect(result.error.join("\n")).toContain(
      "The previous version stays online.",
    );
  });

  it("fails when the application cannot use the schema", async () => {
    const result = await run(DIFFERENT, {
      read: async () => ({ ...REDUCED, usage: false }),
    });

    expect(result.code).toBe(1);
    expect(result.error.join("\n")).toContain("cannot use the schema");
  });

  it("fails when the rights cannot be read: it is not known whether the application works", async () => {
    const result = await run(DIFFERENT, {
      read: async () => {
        throw new Error("permission denied for fake-password");
      },
    });

    expect(result.code).toBe(1);
    expect(result.error).toEqual([
      expect.stringMatching(
        /could not be read.*The previous version stays online\.$/,
      ),
    ]);
    expect(result.ended).toHaveLength(1);
    expectNoSecret(result);
  });

  it("only warns about a right that is too wide", async () => {
    const result = await run(DIFFERENT, {
      read: async () => ({
        ...REDUCED,
        canCreate: true,
        excess: ["dishes: DELETE"],
      }),
    });

    expect(result.code).toBe(0);
    expect(result.error).toEqual([]);
    expect(result.warn.every((line) => line.startsWith("Warning: "))).toBe(
      true,
    );
    expect(result.warn.join("\n")).toContain("dishes: DELETE");
    expectNoSecret(result);
  });
});

describe("runRuntimeCheck, with a single user", () => {
  it("never stops the build, whatever it finds", async () => {
    const cannotConnect = await run(SAME, {
      open: async () => {
        throw new Error("down");
      },
    });
    const missing = await run(SAME, {
      read: async () => ({
        ...REDUCED,
        usage: false,
        missing: ["dishes: SELECT"],
      }),
    });
    const unreadable = await run(SAME, {
      read: async () => {
        throw new Error("down");
      },
    });

    for (const result of [cannotConnect, missing, unreadable]) {
      expect(result.code).toBe(0);
      expect(result.error).toEqual([]);
      expect(result.warn.length).toBeGreaterThan(0);
      expect(result.warn.every((line) => line.startsWith("Warning: "))).toBe(
        true,
      );
    }
  });

  it("warns, without stopping, when DATABASE_URL is not set", async () => {
    const result = await run({});

    expect(result.code).toBe(0);
    expect(result.opened).toEqual([]);
    expect(result.warn).toEqual([
      expect.stringContaining("DATABASE_URL is not set"),
    ]);
  });
});
