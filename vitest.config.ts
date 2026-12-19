import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// In the monorepo the drivers run against the SDK sources (esbuild bundles them in the test); the
// public mirror uses the npm packages.
const root = fileURLToPath(new URL("..", import.meta.url));
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/**/*.test.ts"],
    testTimeout: 60_000,
    env: { BV_SDK_SRC: existsSync(`${root}js/src`) ? root : "" },
  },
});
