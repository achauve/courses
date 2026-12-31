// @vitest-environment node
import { describe, expect, it } from "vitest";

import { DatabaseUrlError } from "./connection";
import { formatSeedFailure } from "./failure";
import {
  formatImportFailure,
  formatUnreadableFile,
} from "./import-menus-failure";
import { formatMigrationFailure } from "./migration-failure";

/** A database error as `pg` raises it: the message and the detail hold values. */
function databaseError(): Error {
  return Object.assign(
    new Error(
      'duplicate key value violates unique constraint "dishes_name_key"',
    ),
    {
      name: "error",
      code: "23505",
      table: "dishes",
      constraint: "dishes_name_key",
      detail: "Key (name)=(Soupe de la famille) already exists.",
      hint: "Rename Soupe de la famille.",
    },
  );
}

describe("formatSeedFailure", () => {
  it("names the error, its code and the objects concerned", () => {
    const text = formatSeedFailure(databaseError());
    expect(text).toContain("Seeding the demo data failed.");
    expect(text).toContain("error: error");
    expect(text).toContain("code: 23505");
    expect(text).toContain("table: dishes");
    expect(text).toContain("constraint: dishes_name_key");
  });

  it("never prints the message, the detail or the hint of the database", () => {
    const text = formatSeedFailure(databaseError());
    expect(text).not.toContain("Soupe de la famille");
    expect(text).not.toContain("already exists");
    expect(text).not.toContain("violates");
  });

  it("does not print the host of a failed connection", () => {
    const text = formatSeedFailure(
      Object.assign(
        new Error("getaddrinfo ENOTFOUND db.internal.example.test"),
        {
          code: "ENOTFOUND",
        },
      ),
    );
    expect(text).toContain("code: ENOTFOUND");
    expect(text).not.toContain("db.internal.example.test");
  });
});

describe("an address the code refused", () => {
  it("is explained by the commands that use it", () => {
    const refusal = new DatabaseUrlError("DATABASE_URL is refused.");
    for (const text of [
      formatMigrationFailure(refusal),
      formatImportFailure(refusal),
    ]) {
      expect(text).toMatch(/failed\.\n  DATABASE_URL is refused\.$/);
    }
  });
});

describe("formatUnreadableFile", () => {
  function jsonError(text: string): unknown {
    try {
      JSON.parse(text);
    } catch (error) {
      return error;
    }
    throw new Error("the text was valid JSON");
  }

  it("gives the line and the column of a JSON error, and nothing of the file", () => {
    const text = formatUnreadableFile(
      "menus.json",
      jsonError('{"meals": [{"dish": "Gratin de la famille"} x]}'),
    );
    expect(text).toMatch(
      /^Cannot read menus\.json as JSON: SyntaxError, (line \d+, column \d+|position \d+|position unknown)\.$/,
    );
    expect(text).not.toContain("Gratin");
    expect(text).not.toContain("famille");
  });

  it("never quotes the file when Node quotes it in the message", () => {
    // Node words some errors as: Unexpected token 's', ..."b": secret}" is not valid JSON
    const quoting = new SyntaxError(
      'Unexpected token \'s\', ..."b": secret-dish\n}" is not valid JSON',
    );
    const text = formatUnreadableFile("menus.json", quoting);
    expect(text).toBe(
      "Cannot read menus.json as JSON: SyntaxError, position unknown.",
    );
  });

  it("reads the place from the words of Node", () => {
    expect(
      formatUnreadableFile(
        "menus.json",
        new SyntaxError(
          "Expected ',' in JSON at position 19 (line 4 column 7)",
        ),
      ),
    ).toBe("Cannot read menus.json as JSON: SyntaxError, line 4, column 7.");
    expect(
      formatUnreadableFile(
        "menus.json",
        new SyntaxError("Bad token in JSON at position 41"),
      ),
    ).toBe("Cannot read menus.json as JSON: SyntaxError, position 41.");
  });

  it("gives the code of a file that cannot be opened", () => {
    const text = formatUnreadableFile(
      "menus.json",
      Object.assign(
        new Error(
          "ENOENT: no such file or directory, open '/home/camille/menus.json'",
        ),
        {
          code: "ENOENT",
        },
      ),
    );
    expect(text).toContain("Cannot read menus.json.");
    expect(text).toContain("code: ENOENT");
    expect(text).not.toContain("/home/camille");
  });
});

describe("formatImportFailure", () => {
  it("gives the facts of a database error and nothing of its values", () => {
    const text = formatImportFailure(databaseError());
    expect(text).toContain("Importing the menus failed.");
    expect(text).toContain("code: 23505");
    expect(text).toContain("constraint: dishes_name_key");
    expect(text).not.toContain("Soupe de la famille");
  });
});
