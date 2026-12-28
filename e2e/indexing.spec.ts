import { expect, test } from "./fixtures";
import { onlyOn } from "./one-browser";

// A private application: it must not be listed by search engines.
test.describe("search engines", () => {
  test(
    "robots.txt disallows every page",
    onlyOn("chromium", "an answer of the server"),
    async ({ request }) => {
      const response = await request.get("/robots.txt");

      expect(response.ok()).toBe(true);
      const lines = (await response.text())
        .split("\n")
        .map((line) => line.trim());
      expect(lines).toContain("User-Agent: *");
      expect(lines).toContain("Disallow: /");
    },
  );

  test(
    "every response asks not to be indexed",
    onlyOn("chromium", "an answer of the server"),
    async ({ request }) => {
      for (const path of [
        "/",
        "/connexion",
        "/plats",
        "/manifest.webmanifest",
      ]) {
        const response = await request.get(path);
        expect(response.headers()["x-robots-tag"], path).toContain("noindex");
      }
    },
  );
});
