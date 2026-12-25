// @vitest-environment node
import { describe, expect, it } from "vitest";

import { MigrationError } from "./migrate";
import { formatMigrationFailure } from "./migration-failure";

/** A database error as `pg` raises it: the message and the detail hold values. */
function databaseError(): Error {
  return Object.assign(
    new Error(
      'duplicate key value violates unique constraint "members_email_key"',
    ),
    {
      name: "error",
      code: "23505",
      table: "members",
      column: "email",
      constraint: "members_email_key",
      routine: "_bt_check_unique",
      detail: "Key (email)=(camille@example.test) already exists.",
      hint: "Use another address, camille@example.test is taken.",
      where:
        "SQL statement \"insert into members values ('camille@example.test')\"",
    },
  );
}

describe("formatMigrationFailure", () => {
  it("names the migration, the error, its code and the objects concerned", () => {
    const text = formatMigrationFailure(
      new MigrationError("0042_add_members.sql", databaseError()),
    );
    expect(text).toContain("Migration 0042_add_members.sql failed.");
    expect(text).toContain("error: error");
    expect(text).toContain("code: 23505");
    expect(text).toContain("table: members");
    expect(text).toContain("column: email");
    expect(text).toContain("constraint: members_email_key");
    expect(text).toContain("routine: _bt_check_unique");
  });

  it("never prints the message, the detail, the hint or the SQL of the database", () => {
    const text = formatMigrationFailure(
      new MigrationError("0042_add_members.sql", databaseError()),
    );
    expect(text).not.toContain("camille@example.test");
    expect(text).not.toContain("already exists");
    expect(text).not.toContain("violates");
    expect(text).not.toContain("insert into");
    expect(text).not.toContain("Use another address");
  });

  it("prints the files of the stack, not the message at the top of it", () => {
    const failure = new MigrationError(
      "0042_add_members.sql",
      Object.assign(new Error("secret value: hunter2"), { code: "XX000" }),
    );
    const text = formatMigrationFailure(failure);
    expect(text).toMatch(/at: \S+\.ts:\d+:\d+/);
    expect(text).not.toContain("hunter2");
  });

  it("does not print the host of a failed connection", () => {
    const text = formatMigrationFailure(
      Object.assign(
        new Error("getaddrinfo ENOTFOUND db.internal.example.test"),
        {
          code: "ENOTFOUND",
          hostname: "db.internal.example.test",
        },
      ),
    );
    expect(text).toContain("Applying the migrations failed.");
    expect(text).toContain("code: ENOTFOUND");
    expect(text).not.toContain("db.internal.example.test");
  });

  it("copes with something that is not an error", () => {
    expect(formatMigrationFailure("password=hunter2")).toBe(
      "Applying the migrations failed.\n  error: string",
    );
  });

  it("keeps the name of the migration out of the cause", () => {
    const failure = new MigrationError("0042_add_members.sql", databaseError());
    expect(failure.message).toBe("Migration 0042_add_members.sql failed");
    expect(failure.cause).toBeInstanceOf(Error);
  });
});
