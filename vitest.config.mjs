import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/*.test.mjs"],
    // Retired with scripts/follow.mjs, to delete: remove this line then.
    exclude: ["tests/follow.test.mjs"],
    environment: "happy-dom",
    setupFiles: ["tests/helpers/foundry.mjs"],
    restoreMocks: true
  }
});
