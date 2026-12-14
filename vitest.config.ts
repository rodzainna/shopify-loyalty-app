import { defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin there is for building routes.
export default defineConfig({
  test: {
    environment: "node",
  },
});
