import { configDefaults, defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin there is for building routes.
export default defineConfig({
  test: {
    environment: "node",
    // Function tests need the Shopify CLI and run from their own package
    exclude: [...configDefaults.exclude, "extensions/**"],
  },
});
