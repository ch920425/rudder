import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
      lexical: path.resolve(__dirname, "./node_modules/lexical/Lexical.mjs"),
    },
  },
  test: {
    environment: "node",
    // Several date-window and relative-timestamp tests hardcode expectations
    // that only hold east of UTC; pin the suite so results do not depend on
    // the developer machine's timezone.
    env: {
      TZ: "UTC",
    },
  },
});
