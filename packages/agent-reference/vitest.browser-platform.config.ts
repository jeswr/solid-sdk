// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09-c)
// AUTHORED-BY Claude Opus 5.5
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { dirname, resolve } from "path";
// biome-ignore lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
import { fileURLToPath } from "url";
import { defineConfig } from "vitest/config";
import manifest from "./package.json" with { type: "json" };
import { SUITES } from "./scripts/test-shards.mjs";
import { DurationSequencer } from "./vitest.sequencer.js";

const sourceOf = (built: string) =>
  fileURLToPath(
    new URL(built.replace("./dist/", "./src/").replace(/\.js$/, ".ts"), import.meta.url),
  );
const browserMap = new Map(
  Object.entries(manifest.browser).map(([from, to]) => [sourceOf(from), sourceOf(to)]),
);

export default defineConfig({
  plugins: [
    {
      // Resolve source files as a browser bundler resolves the built ones.
      name: "package-browser-map",
      enforce: "pre",
      resolveId: (id, importer) =>
        importer && id.startsWith(".")
          ? browserMap.get(resolve(dirname(importer), id).replace(/\.js$/, ".ts"))
          : undefined,
    },
  ],
  test: {
    include: SUITES.browser.include,
    sequence: { sequencer: DurationSequencer },
    globalSetup: ["./vitest.shard-setup.ts"],
    environment: "node",
    testTimeout: 60_000,
  },
});
