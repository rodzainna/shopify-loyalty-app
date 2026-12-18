import { configDefaults, defineConfig } from "vitest/config";

// Separate from vite.config.ts: the React Router plugin there is for building routes.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    // Function tests need the Shopify CLI and run from their own package.
    // Database tests need Postgres and run with pnpm run test:db.
    exclude: [...configDefaults.exclude, "extensions/**", "**/*.db.test.ts"],
  },
});
