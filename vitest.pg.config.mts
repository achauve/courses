import { defineConfig } from "vitest/config";

// Tests that need a real Postgres (`pnpm test:db`, DATABASE_URL required).
// They are kept apart from the unit tests, which run without any service.
export default defineConfig({
  resolve: {
    // Resolve the `@/*` alias declared in tsconfig.json.
    tsconfigPaths: true,
  },
  test: {
    environment: "node",
    include: ["src/**/*.pgtest.ts"],
    // Each file works in its own schema, but migrations take a global lock.
    fileParallelism: false,
    // Measured only when asked (`pnpm test:db:coverage`, the SonarCloud job of
    // the CI): `vitest run` alone measures nothing and stays as fast. The
    // LCOV file is what SonarCloud reads (`sonar-project.properties`). What
    // is left out cannot be measured by this runner, or is not code to test:
    // the tests themselves, their helpers, the service worker (it runs in
    // its own thread and is tested end to end) and the migrations (SQL).
    coverage: {
      provider: "v8",
      reporter: ["lcov", "text-summary"],
      reportsDirectory: "./coverage/db",
      include: ["src/**/*.{ts,tsx}", "scripts/**/*.{ts,mjs}"],
      exclude: [
        "**/*.d.ts",
        "**/*.test.{ts,tsx,mjs}",
        "**/*.pgtest.ts",
        "**/testing.ts",
        "src/test/**",
        "src/service-worker/sw.ts",
      ],
    },
  },
});
