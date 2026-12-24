// @vitest-environment node
import { createRequire } from "node:module";

import { describe, expect, it, vi } from "vitest";

import { withStrictSsl } from "./connection";

// Fake values only: example.test is reserved and never resolves.
const here = createRequire(import.meta.url);
const HOST = "ep-fake-123456-pooler.eu-central-1.example.test";
const BASE = `postgres://app:fake-password@${HOST}/courses`;

type Parsed = { ssl?: unknown; host?: string | null; database?: string };

/**
 * What `pg` understands of a connection string: the parser it uses, loaded
 * anew each time (its warning is given once per copy), with the warnings it
 * emits collected in `warnings`.
 */
function parseWithFreshParser(url: string, warnings: unknown[]): Parsed {
  const fromPg = createRequire(here.resolve("pg"));
  const path = fromPg.resolve("pg-connection-string");
  delete here.cache[path];
  const warn = vi
    .spyOn(process, "emitWarning")
    .mockImplementation((warning) => {
      warnings.push(warning);
    });
  try {
    const { parse } = fromPg(path) as { parse: (url: string) => Parsed };
    return parse(url);
  } finally {
    warn.mockRestore();
    delete here.cache[path];
  }
}

describe("withStrictSsl", () => {
  it.each(["require", "prefer", "verify-ca"])(
    "writes verify-full where the string says sslmode=%s",
    (mode) => {
      expect(withStrictSsl(`${BASE}?sslmode=${mode}`)).toBe(
        `${BASE}?sslmode=verify-full`,
      );
    },
  );

  it("leaves the rest of the string exactly as it was", () => {
    const url = `postgresql://app:p%40ss%3Fword%26x@${HOST}:5432/courses?channel_binding=require&sslmode=require&application_name=my%20app#frag`;

    expect(withStrictSsl(url)).toBe(
      `postgresql://app:p%40ss%3Fword%26x@${HOST}:5432/courses?channel_binding=require&sslmode=verify-full&application_name=my%20app#frag`,
    );
  });

  it("writes it wherever the parameter stands, and each time it stands", () => {
    expect(withStrictSsl(`${BASE}?sslmode=require&connect_timeout=5`)).toBe(
      `${BASE}?sslmode=verify-full&connect_timeout=5`,
    );
    expect(withStrictSsl(`${BASE}?a=1&sslmode=require`)).toBe(
      `${BASE}?a=1&sslmode=verify-full`,
    );
    expect(withStrictSsl(`${BASE}?sslmode=require&sslmode=prefer`)).toBe(
      `${BASE}?sslmode=verify-full&sslmode=verify-full`,
    );
  });

  it("leaves a string without sslmode, or with another mode, alone", () => {
    for (const url of [
      "postgres://postgres@localhost:5432/courses",
      "postgres://postgres@localhost:5432/courses?application_name=x",
      `${BASE}?sslmode=disable`,
      `${BASE}?sslmode=verify-full`,
      `${BASE}?sslmode=no-verify`,
      `${BASE}?sslmode=allow`,
      `${BASE}?sslmode=`,
      `${BASE}?sslmode`,
      `${BASE}?x_sslmode=require`,
      `${BASE}?sslmode=required`,
      `${BASE}?sslmode=REQUIRE`,
    ]) {
      expect(withStrictSsl(url)).toBe(url);
    }
  });

  it("leaves a string that asks for the way libpq reads the modes", () => {
    const url = `${BASE}?uselibpqcompat=true&sslmode=require`;

    expect(withStrictSsl(url)).toBe(url);
  });

  it("leaves a string where a name or a mode is written with a percent", () => {
    for (const url of [
      `${BASE}?%75selibpqcompat=true&sslmode=require`,
      `${BASE}?%73slmode=require`,
      `${BASE}?sslmode=requ%69re`,
      "/var/run/postgresql mydb?sslmode=require",
    ]) {
      expect(withStrictSsl(url)).toBe(url);
    }
  });

  it("gives back anything that is not a connection URL, and never throws", () => {
    for (const text of [
      "",
      "not a url",
      "host=localhost dbname=courses",
      "?",
    ]) {
      expect(withStrictSsl(text)).toBe(text);
    }
  });

  it("is idempotent", () => {
    const once = withStrictSsl(`${BASE}?sslmode=require`);

    expect(withStrictSsl(once)).toBe(once);
  });

  it("gives the connection that `pg` 8 gave, and no longer warns", () => {
    // `pg` warns once per process. A fresh copy of its parser for each
    // string makes the check independent of the order of the tests, and the
    // parser only reads the string: nothing is opened.
    const given = `${BASE}?sslmode=require&channel_binding=require`;
    const strictWarnings: unknown[] = [];
    const givenWarnings: unknown[] = [];

    const strict = parseWithFreshParser(withStrictSsl(given), strictWarnings);
    const asGiven = parseWithFreshParser(given, givenWarnings);

    expect(givenWarnings).toHaveLength(1);
    expect(strictWarnings).toHaveLength(0);
    expect(strict.ssl).toEqual(asGiven.ssl);
    expect(strict.ssl).toEqual({});
    expect(strict.host).toBe(HOST);
    expect(strict.database).toBe("courses");
  });

  it("does not put a local or disabled connection under TLS", () => {
    const local = parseWithFreshParser(
      withStrictSsl("postgres://postgres@localhost/courses"),
      [],
    );
    const disabled = parseWithFreshParser(
      withStrictSsl(`${BASE}?sslmode=disable`),
      [],
    );

    expect(local.ssl).toBeUndefined();
    expect(disabled.ssl).toBe(false);
  });
});
