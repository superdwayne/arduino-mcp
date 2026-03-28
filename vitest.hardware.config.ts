import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/hardware/**/*.test.ts"],
    exclude: ["node_modules", "dist"],
    environment: "node",
    globals: true,
    testTimeout: 120_000,
    hookTimeout: 60_000,
  },
});
