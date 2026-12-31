// @vitest-environment node
import { describe, expect, it, vi } from "vitest";

import { DatabaseUrlError } from "./connection";
import { runPurge } from "./purge-journal";

/** A failure as the database may word it: with an address and a value. */
const FAILURE = new Error("owner@db.example.test: valeur fictive");

function deps() {
  const lines: string[] = [];
  const warnings: string[] = [];
  return {
    lines,
    warnings,
    log: (line: string) => void lines.push(line),
    warn: (line: string) => void warnings.push(line),
  };
}

const answering = (query: () => Promise<unknown>) => {
  const end = vi.fn(async () => {});
  return { client: { query: vi.fn(query), end } as never, end };
};

describe("the purge at deployment", () => {
  it("says how many refusals it deleted, and closes its connection", async () => {
    const said = deps();
    const { client, end } = answering(async () => ({ rowCount: 3 }));

    await runPurge({ ...said, open: async () => client });

    expect(said.lines).toEqual(["Journal: 3 old refused mutation(s) purged."]);
    expect(said.warnings).toEqual([]);
    expect(end).toHaveBeenCalledOnce();
  });

  it("only warns when it cannot, without a word of the failure", async () => {
    const { client, end } = answering(() => Promise.reject(FAILURE));
    for (const open of [
      () => Promise.reject(FAILURE),
      () => Promise.resolve(client),
    ]) {
      const said = deps();
      await expect(runPurge({ ...said, open })).resolves.toBeUndefined();
      expect(said.lines).toEqual([]);
      expect(said.warnings).toEqual([
        "Warning: the journal could not be purged. Nothing is lost, and the next deployment tries again.",
      ]);
    }
    expect(end).toHaveBeenCalledOnce();
  });

  it("says which variable holds an address the code refused", async () => {
    const said = deps();
    const refusal = new DatabaseUrlError("DATABASE_URL is refused.");

    await runPurge({ ...said, open: () => Promise.reject(refusal) });

    expect(said.warnings).toEqual([
      "Warning: the journal could not be purged. Nothing is lost, and the next deployment tries again. DATABASE_URL is refused.",
    ]);
  });
});
