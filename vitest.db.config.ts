import { configDefaults, defineConfig } from "vitest/config";

// Tests that talk to a real Postgres (DATABASE_URL, migrations applied). Files share
// one database, so they run one at a time; each test uses its own shop name.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: "node",
    include: ["**/*.db.test.ts"],
    exclude: [...configDefaults.exclude, "extensions/**"],
    fileParallelism: false,
  },
});
