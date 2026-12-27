import { describe, expect, it } from "vitest";

import {
  describeRuntimeAccess,
  runtimeAccessIsReduced,
  runtimeUserOf,
  userOfUrl,
} from "./runtime-access";

describe("userOfUrl", () => {
  it("reads the user of a connection string, decoded", () => {
    expect(userOfUrl("postgres://app:pw@host.example.test/db")).toBe("app");
    expect(userOfUrl("postgres://my%20user:pw@host.example.test/db")).toBe(
      "my user",
    );
  });

  it.each([
    undefined,
    "",
    "postgres://host.example.test/db",
    "not an address",
    "/var/run/postgresql courses",
  ])("gives nothing for %s", (url) => {
    expect(userOfUrl(url)).toBeUndefined();
  });
});

describe("runtimeUserOf", () => {
  const owner = "postgres://owner:pw@host.example.test/db";
  const runtime = "postgres://runtime:pw@host-pooler.example.test/db";

  it("is the user of DATABASE_URL when it is not the one of the migrations", () => {
    expect(
      runtimeUserOf({ DATABASE_URL: runtime, DATABASE_URL_UNPOOLED: owner }),
    ).toBe("runtime");
  });

  it("is nothing when both are the same user, or when there is a single address", () => {
    expect(
      runtimeUserOf({ DATABASE_URL: owner, DATABASE_URL_UNPOOLED: owner }),
    ).toBeUndefined();
    expect(runtimeUserOf({ DATABASE_URL: owner })).toBeUndefined();
    expect(
      runtimeUserOf({ DATABASE_URL: owner, DATABASE_URL_UNPOOLED: "" }),
    ).toBeUndefined();
  });

  it("is nothing when an address has no user, or there is none", () => {
    expect(runtimeUserOf({})).toBeUndefined();
    expect(
      runtimeUserOf({
        DATABASE_URL: "postgres://host.example.test/db",
        DATABASE_URL_UNPOOLED: owner,
      }),
    ).toBeUndefined();
  });
});

describe("describeRuntimeAccess", () => {
  const reduced = {
    superuser: false,
    usage: true,
    canCreate: false,
    broad: false,
    owned: [],
    missing: [],
    excess: [],
  };

  it("says one thing when the rights are as intended", () => {
    expect(runtimeAccessIsReduced(reduced)).toBe(true);
    expect(describeRuntimeAccess(reduced)).toHaveLength(1);
  });

  it("names each thing that is not, with tables and rights and no user", () => {
    const report = {
      superuser: true,
      usage: false,
      canCreate: true,
      broad: true,
      owned: ["dishes"],
      missing: ["stores: UPDATE"],
      excess: ["dishes: DELETE"],
    };
    const text = describeRuntimeAccess(report).join("\n");

    expect(runtimeAccessIsReduced(report)).toBe(false);
    for (const part of [
      "superuser",
      "pg_write_all_data",
      "owner of 1 table(s) (dishes)",
      "create objects",
      "cannot use the schema",
      "stores: UPDATE",
      "dishes: DELETE",
    ]) {
      expect(text).toContain(part);
    }
  });
});
