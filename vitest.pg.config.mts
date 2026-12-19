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
  },
});
