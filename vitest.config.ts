import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@budget-app/shared": path.resolve(__dirname, "packages/shared/src/index.ts"),
    },
  },
  test: {
    environment: "node",
    include: [
      "packages/**/*.test.ts",
      "tests/**/*.test.ts",
      "apps/mobile/src/**/*.test.ts",
    ],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      include: [
        "packages/shared/src/**/*.ts",
        "supabase/functions/_shared/**/*.ts",
        "apps/mobile/src/lib/**/*.ts",
      ],
      exclude: [
        "**/*.test.ts",
        "**/__tests__/**",
        "**/types.ts",
        "**/index.ts",
      ],
      thresholds: {
        lines: 80,
        functions: 80,
        branches: 75,
        statements: 80,
      },
    },
  },
});
