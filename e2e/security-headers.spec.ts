import { expect, test } from "./fixtures";
import { onlyOn } from "./one-browser";

// The headers every response carries (ticket #218). A screen, a route of the
// API and the service worker are served by three different parts of the
// build: each one is read.
const expected = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "same-origin",
  "x-frame-options": "DENY",
  "content-security-policy": "frame-ancestors 'none'",
  "cross-origin-opener-policy": "same-origin",
};

test.describe("security headers", () => {
  test(
    "a screen, a route of the API and the service worker carry them",
    onlyOn("chromium", "an answer of the server"),
    async ({ request }) => {
      const responses = {
        "a screen": await request.get("/plats"),
        "a route of the API": await request.post("/api/sync/pull", {
          data: {},
        }),
        "the service worker": await request.get("/sw.js"),
      };

      for (const [name, response] of Object.entries(responses)) {
        const headers = response.headers();
        for (const [header, value] of Object.entries(expected)) {
          expect(headers[header], `${name}: ${header}`).toBe(value);
        }
        const permissions = headers["permissions-policy"] ?? "";
        for (const feature of ["camera", "microphone", "geolocation"]) {
          expect(permissions, `${name}: permissions-policy`).toContain(
            `${feature}=()`,
          );
        }
        expect(
          headers["x-powered-by"],
          `${name}: x-powered-by`,
        ).toBeUndefined();
        // The policy of ticket #218, in report-only mode: without a project
        // address (the CI has none), no Sentry origin and no report address.
        const policy = headers["content-security-policy-report-only"] ?? "";
        expect(policy, `${name}: report-only policy`).toContain(
          "default-src 'self'",
        );
        expect(policy, `${name}: report-only policy`).toContain(
          "connect-src 'self';",
        );
        expect(policy, `${name}: report-only policy`).not.toContain(
          "report-uri",
        );
      }
    },
  );
});
