import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Unit/component tests run in jsdom with a STUBBED fetch — no server (suite
// convention). E2E lives under e2e/ and runs via Playwright, not vitest.
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // `@jeswr/solid-offline/react` would otherwise load its own React 18 dev copy (Next
    // aliases React to its bundled copy in the build, so only tests need this).
    dedupe: ["react", "react-dom"],
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}"],
    exclude: ["e2e/**", "node_modules/**", ".next/**"],
  },
});
