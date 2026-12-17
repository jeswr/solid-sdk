// AUTHORED-BY Codex GPT-6.2 Sol (Errand real erl-proxyapp)
// Build one self-contained Node function for `vercel deploy --prebuilt`.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(app, ".vercel-deploy"));
const output = join(out, ".vercel", "output");
const func = join(output, "functions", "api", "model.func");
const handler = "bundle/server/index.mjs";

rmSync(output, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

await build({
  entryPoints: [join(app, "scripts", "vercel-entry.ts")],
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  outfile: join(func, handler),
  logLevel: "warning",
});

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

writeJson(join(func, ".vc-config.json"), {
  runtime: "nodejs24.x",
  handler,
  launcherType: "Nodejs",
  shouldAddHelpers: false,
  supportsResponseStreaming: true,
  maxDuration: 60,
});
writeJson(join(output, "config.json"), {
  version: 3,
  routes: [
    { src: "^/.*$", headers: { "X-Robots-Tag": "noindex" }, continue: true },
    { src: "^/api/model$", dest: "/api/model" },
    { src: "^/.*$", status: 404 },
  ],
});
writeJson(join(output, "builds.json"), { target: "production", builds: [] });
process.stdout.write(`${output}\n`);
