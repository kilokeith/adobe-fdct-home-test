import { defineConfig } from "vitest/config";

// Targeted unit tests for /core's pure functions only. No React/Next test
// environment needed: /core imports neither, so the default Node
// environment is correct and faster than jsdom.
export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
  },
});
