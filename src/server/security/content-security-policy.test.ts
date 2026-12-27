// @vitest-environment node
import { describe, expect, it } from "vitest";

import {
  contentSecurityPolicy,
  sentryEndpoints,
} from "./content-security-policy";

// A made-up project address: nothing of a real project is written here.
const DSN = "https://0123456789abcdef@o1.ingest.example.test/42";

describe("sentryEndpoints", () => {
  it("reads the origin and the report address of a project address", () => {
    expect(sentryEndpoints(DSN)).toEqual({
      origin: "https://o1.ingest.example.test",
      reportUri:
        "https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef",
    });
  });

  it("keeps the path before the project number, and a port", () => {
    expect(
      sentryEndpoints("https://abc@sentry.example.test:8443/errors/7"),
    ).toEqual({
      origin: "https://sentry.example.test:8443",
      reportUri:
        "https://sentry.example.test:8443/errors/api/7/security/?sentry_key=abc",
    });
  });

  it("adds the environment and the release, when they are readable", () => {
    expect(
      sentryEndpoints(DSN, {
        environment: "production",
        release: "0123456789abcdef0123456789abcdef01234567",
      })?.reportUri,
    ).toBe(
      "https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef&sentry_environment=production&sentry_release=0123456789abcdef0123456789abcdef01234567",
    );
  });

  it("leaves out a missing label, and one that is refused", () => {
    expect(sentryEndpoints(DSN, { release: undefined })?.reportUri).toBe(
      "https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef",
    );
    for (const bad of [
      "",
      "a b",
      "a&b=c",
      "a;b",
      "a\nb",
      "é",
      "x".repeat(65),
    ]) {
      expect(
        sentryEndpoints(DSN, { environment: bad, release: bad })?.reportUri,
        JSON.stringify(bad),
      ).toBe(
        "https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef",
      );
    }
    expect(
      sentryEndpoints(DSN, { environment: "a b", release: "abc1" })?.reportUri,
    ).toBe(
      "https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef&sentry_release=abc1",
    );
  });

  it.each([
    ["nothing", undefined],
    ["an empty string", ""],
    ["text that is not an address", "not an address"],
    ["a plain http address", "http://abc@o1.ingest.example.test/42"],
    ["an address without a key", "https://o1.ingest.example.test/42"],
    ["an address without a project", "https://abc@o1.ingest.example.test/"],
    ["a project that is not a number", "https://abc@o1.ingest.example.test/x"],
    [
      "a key with a character that is not a letter or a digit",
      "https://a%3Bb@o1.ingest.example.test/42",
    ],
    ["a path with a space", "https://abc@o1.ingest.example.test/a%20b/42"],
  ])("gives nothing for %s", (_name, dsn) => {
    expect(sentryEndpoints(dsn)).toBeUndefined();
  });
});

describe("contentSecurityPolicy", () => {
  it("allows the origin of Sentry to connect to, and reports violations to it", () => {
    const policy = contentSecurityPolicy(DSN);

    expect(policy).toContain(
      "connect-src 'self' https://o1.ingest.example.test;",
    );
    expect(
      policy.endsWith(
        "report-uri https://o1.ingest.example.test/api/42/security/?sentry_key=0123456789abcdef",
      ),
    ).toBe(true);
  });

  it("has neither the origin nor a report address without a project address", () => {
    const policy = contentSecurityPolicy(undefined);

    expect(policy).toContain("connect-src 'self';");
    expect(policy).not.toContain("report-uri");
    expect(policy).not.toContain("sentry");
    expect(policy).not.toContain("https:");
  });

  it("is the same policy, without Sentry, for an address that cannot be read", () => {
    expect(contentSecurityPolicy("https://nope")).toBe(
      contentSecurityPolicy(undefined),
    );
    expect(contentSecurityPolicy("http://abc@o1.ingest.example.test/42")).toBe(
      contentSecurityPolicy(undefined),
    );
  });

  it("never lets a report carry a sample of a script", () => {
    expect(contentSecurityPolicy(DSN)).not.toContain("report-sample");
  });

  it("closes what the application does not use", () => {
    const policy = contentSecurityPolicy(DSN);

    for (const directive of [
      "default-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "worker-src 'self'",
      "manifest-src 'self'",
      "font-src 'self'",
    ]) {
      expect(policy.split("; ")).toContain(directive);
    }
    expect(policy).not.toContain("'unsafe-eval'");
  });

  it("is a single line made of directives that each hold only the allowed characters", () => {
    for (const dsn of [DSN, undefined]) {
      const policy = contentSecurityPolicy(dsn);
      expect(policy).not.toMatch(/[\r\n,]/);
      for (const directive of policy.split("; ")) {
        expect(directive).toMatch(/^[a-z-]+ [^;\s]+( [^;\s]+)*$/);
      }
    }
  });
});
