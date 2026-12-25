import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    // Resolve the `@/*` alias declared in tsconfig.json.
    tsconfigPaths: true,
  },
  test: {
    environment: "jsdom",
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "scripts/**/*.test.mjs"],
    // Measured only when asked (`pnpm test:coverage`, the SonarCloud job of
    // the CI): `vitest run` alone measures nothing and stays as fast. The
    // LCOV file is what SonarCloud reads (`sonar-project.properties`). What
    // is left out cannot be measured by this runner, or is not code to test:
    // the tests themselves, their helpers, the service worker (it runs in
    // its own thread and is tested end to end) and the migrations (SQL).
    coverage: {
      provider: "v8",
      reporter: ["lcov", "text-summary"],
      reportsDirectory: "./coverage/unit",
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
