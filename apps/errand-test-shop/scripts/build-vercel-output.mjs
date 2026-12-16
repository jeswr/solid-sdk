// AUTHORED-BY Claude Opus 5.5 (Errand real deploy)
// Writes a Vercel Build Output API v3 directory for the test shop, so CI can run
// `vercel deploy --prebuilt` without `vercel build` resolving the monorepo. The shop handler is
// bundled with esbuild into one Node function behind a catch-all route. Runtime configuration
// (origin, payee, signing key, RPC) comes from the Vercel project's environment, never from here.
//
// Usage: node apps/errand-test-shop/scripts/build-vercel-output.mjs <out-dir>
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const app = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(process.argv[2] ?? join(app, ".vercel-deploy"));
const output = join(out, ".vercel", "output");
const func = join(output, "functions", "api", "shop.func");

rmSync(output, { recursive: true, force: true });
mkdirSync(func, { recursive: true });

// Node (req, res) launcher around the shop's Web-standard handler.
const entry = `
import { GET as handle } from ${JSON.stringify(join(app, "api", "shop.ts"))};
export default async function shopFunction(req, res) {
  const proto = String(req.headers["x-forwarded-proto"] ?? "https").split(",")[0];
  const url = new URL(req.url ?? "/", proto + "://" + req.headers.host);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value === undefined) continue;
    headers.set(key, Array.isArray(value) ? value.join(", ") : value);
  }
  let body;
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 65536) { res.statusCode = 413; res.end(); return; }
      chunks.push(chunk);
    }
    if (size > 0) body = Buffer.concat(chunks);
  }
  const response = await handle(new Request(url, { method: req.method, headers, body }));
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
}
`;

await build({
  stdin: { contents: entry, resolveDir: app, sourcefile: "vercel-entry.mjs", loader: "js" },
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node24",
  // @jeswr/agent-reference reads its vocabulary files relative to its own module
  // (new URL("../../", import.meta.url)), so the bundle sits two levels below the function root
  // and the vocab directory is copied to that root.
  outfile: join(func, "bundle", "server", "index.mjs"),
  // Some bundled CommonJS dependencies call require(); give the ESM bundle one.
  banner: {
    js: "import { createRequire as __errandRequire } from 'node:module'; const require = __errandRequire(import.meta.url);",
  },
  logLevel: "warning",
});

cpSync(join(app, "..", "..", "packages", "agent-reference", "vocab"), join(func, "vocab"), {
  recursive: true,
});
writeFileSync(
  join(func, ".vc-config.json"),
  `${JSON.stringify({ runtime: "nodejs24.x", handler: "bundle/server/index.mjs", launcherType: "Nodejs", shouldAddHelpers: false, maxDuration: 60 }, null, 2)}\n`,
);
writeFileSync(
  join(output, "config.json"),
  `${JSON.stringify(
    {
      version: 3,
      routes: [
        { src: "^/(.*)$", headers: { "X-Robots-Tag": "noindex" }, continue: true },
        { src: "^/(.*)$", dest: "/api/shop?__errand_route=$1" },
      ],
    },
    null,
    2,
  )}\n`,
);
writeFileSync(
  join(output, "builds.json"),
  `${JSON.stringify({ target: "production", builds: [] })}\n`,
);
process.stdout.write(`${output}\n`);
