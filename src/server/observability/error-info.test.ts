import { describe, expect, it } from "vitest";

import { describeError } from "./error-info";

/** An error of the database, as `pg` builds it: the value is in the text. */
function databaseError(): Error {
  const error = new Error(
    'duplicate key value violates unique constraint "members_email_key"',
  );
  Object.assign(error, {
    name: "error",
    code: "23505",
    severity: "ERROR",
    detail: "Key (email)=(camille@example.test) already exists.",
    hint: "Try another address: camille@example.test",
    where: 'SQL statement "insert into members values (camille@example.test)"',
    table: "members",
    column: "email",
    constraint: "members_email_key",
    routine: "_bt_check_unique",
  });
  return error;
}

describe("describeError", () => {
  it("keeps what places a database error, and nothing it says", () => {
    const info = describeError(databaseError());

    expect(info).toMatchObject({
      error: "error",
      code: "23505",
      table: "members",
      column: "email",
      constraint: "members_email_key",
      routine: "_bt_check_unique",
    });
    const text = JSON.stringify(info);
    expect(text).not.toContain("camille");
    expect(text).not.toContain("example.test");
    expect(text).not.toContain("duplicate key value");
    expect(text).not.toContain("Try another");
    expect(info).not.toHaveProperty("message");
    expect(info).not.toHaveProperty("detail");
    expect(info).not.toHaveProperty("hint");
    expect(info).not.toHaveProperty("where");
  });

  it("gives the files, lines and columns of the stack, not its message", () => {
    const error = new Error("first line\n    at fake (secret-value:1:1)");
    error.stack = [
      "Error: first line",
      "    at fake (secret-value:1:1)",
      "    at insertRow (/srv/app/src/server/sync/rows.ts:101:11)",
      "    at async processPush (file:///srv/app/src/server/sync/push.ts:870:7)",
      "    at node:internal/process/task_queues:95:5",
    ].join("\n");

    const info = describeError(error);

    expect(info.at).toEqual([
      "src/server/sync/rows.ts:101:11",
      "src/server/sync/push.ts:870:7",
      "node:internal/process/task_queues:95:5",
    ]);
    expect(JSON.stringify(info)).not.toContain("secret-value");
    expect(JSON.stringify(info)).not.toContain("first line");
  });

  it("drops a name that is not the name of an object, and a code that is not a code", () => {
    const error = new Error("boom");
    Object.assign(error, {
      name: "Camille <camille@example.test>",
      code: "camille@example.test",
      table: "a value with spaces",
      column: "x".repeat(100),
    });

    const info = describeError(error);

    expect(info.error).toBe("Error");
    expect(info).not.toHaveProperty("code");
    expect(info).not.toHaveProperty("table");
    expect(info).not.toHaveProperty("column");
    expect(JSON.stringify(info)).not.toContain("camille");
  });

  it("tells a thrown value that is not an error by its type only", () => {
    expect(describeError("camille@example.test")).toEqual({ error: "string" });
    expect(describeError(undefined)).toEqual({ error: "undefined" });
    expect(describeError(null)).toEqual({ error: "object" });
  });
});
