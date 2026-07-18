import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    exclude: [
      ...configDefaults.exclude,
      // Bundled-skill tests are node:test format and also get copied into
      // packaged app bundles; keep vitest out of both staging dirs and any
      // previously built app under release/.
      ".packaged/**/resources/bundled-skills/**/tests/**/*.test.mjs",
      "release/**",
    ],
  },
});
