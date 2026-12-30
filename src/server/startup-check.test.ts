// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { E2E_ENV } from "../../e2e/auth-env";

import { stopUnlessComplete } from "./startup-check";

// Fake values only: example.test is reserved and never resolves.
const complete = {
  AUTH_MEMBERS: '{"camille@example.test":"Camille"}',
  AUTH_SECRET: "fake-secret-fake-secret-fake-secret-0123456789",
  RESEND_API_KEY: "re_fake_key",
  AUTH_MAIL_FROM: "Menus <connexion@example.test>",
  APP_URL: "https://courses.example.test",
  DATABASE_URL:
    "postgres://runtime:fake-password@db.example.test/courses?sslmode=verify-full",
  DATABASE_URL_UNPOOLED:
    "postgres://owner:fake-password@db.example.test/courses?sslmode=verify-full",
};

let output: string[];
const exit = vi.fn();

beforeEach(() => {
  output = [];
  for (const level of ["log", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((text: string) => {
      output.push(text);
    });
  }
  vi.spyOn(process, "exit").mockImplementation(exit as never);
});

afterEach(() => {
  vi.restoreAllMocks();
  exit.mockReset();
});

describe("stopUnlessComplete", () => {
  it("lets a complete production server start", () => {
    stopUnlessComplete(complete);

    expect(exit).not.toHaveBeenCalled();
    expect(output).toEqual(["Production environment: complete."]);
  });

  it("stops a server whose variables are missing or wrong, naming them and never a value", () => {
    stopUnlessComplete({
      ...complete,
      AUTH_SECRET: undefined,
      APP_URL: "http://courses.example.test",
      DATABASE_URL: "postgres://runtime:fake-password@db.example.test/courses",
    });

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
    const text = output.join("\n");
    for (const name of ["AUTH_SECRET", "APP_URL", "DATABASE_URL"]) {
      expect(text).toContain(`  - ${name} `);
    }
    expect(text).toContain("set APP_URL=http://localhost:3000");
    for (const value of ["fake-", "courses.example.test", "db.", "Camille"]) {
      expect(text).not.toContain(value);
    }
  });

  it("stops a server given nothing at all", () => {
    stopUnlessComplete({});

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  // The migrations are the only ones to use it: the rule of the build of
  // Vercel, kept as it is for a server.
  it("asks for DATABASE_URL_UNPOOLED too", () => {
    stopUnlessComplete({ ...complete, DATABASE_URL_UNPOOLED: undefined });

    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("lets the server of the end-to-end tests start, and says why it is not checked", () => {
    stopUnlessComplete({
      ...E2E_ENV,
      APP_URL: "http://localhost:3000",
      DATABASE_URL: "postgres://postgres@localhost:5432/courses",
    });

    expect(exit).not.toHaveBeenCalled();
    expect(output).toEqual([
      "Production environment: not checked, APP_URL is an http address of this machine.",
    ]);
  });
});
