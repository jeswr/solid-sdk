// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const port = 5192;
export const productionOrigin = `http://localhost:${port}`;
export const productionPaths = {
  pages: "/solid-sdk/agent-chat/",
  artifact: "/app/",
};
export const cspWorkerPath = "/__errand-smoke__/csp-worker.js";
const artifactDir = new URL("../dist-artifact/", import.meta.url);
const pagesDir = new URL("../dist/", import.meta.url);
const pagesAssetsDir = new URL("assets/", pagesDir);
const fixturesDir = new URL("fixtures/", import.meta.url);
const policyMeta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/;

async function requireDirectory(directory: URL) {
  const path = resolve(fileURLToPath(directory));
  if (!(await lstat(path)).isDirectory()) throw new Error(`Expected a directory at ${path}`);
}

async function readRegularFile(file: URL) {
  if (!(await lstat(file)).isFile()) throw new Error(`Expected a regular file at ${file.pathname}`);
  return readFile(file);
}

export async function startProductionServer() {
  const cwd = fileURLToPath(new URL("../", import.meta.url));
  execFileSync("pnpm", ["run", "build:pages"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, CLIENT_BASE_PATH: "" },
  });
  execFileSync("pnpm", ["run", "build:artifact"], {
    cwd,
    stdio: "inherit",
    env: { ...process.env, EXPLORER_ORIGIN: productionOrigin },
  });
  await requireDirectory(artifactDir);
  const files = await readdir(artifactDir);
  if (files.length !== 1 || files[0] !== "index.html") {
    throw new Error("Expected a single standalone artifact");
  }
  const artifact = (await readRegularFile(new URL("index.html", artifactDir))).toString("utf8");
  const policy = artifact.match(policyMeta)?.[1];
  if (!policy) throw new Error("The artifact has no generated CSP");
  // Use the artifact policy (hashes and blob worker), with the Vercel header's framing rule.
  const artifactCsp = `${policy}; frame-ancestors 'none'`;
  await requireDirectory(fixturesDir);
  const cspWorker = await readRegularFile(new URL("csp-worker.js", fixturesDir));

  await requireDirectory(pagesDir);
  await requireDirectory(pagesAssetsDir);
  const pagesFiles = new Map([
    [productionPaths.pages, { directory: pagesDir, file: "index.html", type: "text/html" }],
  ]);
  for (const file of await readdir(pagesAssetsDir)) {
    const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "";
    if (type)
      pagesFiles.set(`${productionPaths.pages}assets/${file}`, {
        directory: pagesAssetsDir,
        file,
        type,
      });
  }

  const server = createServer(async (request, response) => {
    const { pathname } = new URL(request.url ?? "/", productionOrigin);
    if (pathname === productionPaths.artifact) {
      response.writeHead(200, {
        "Content-Type": "text/html",
        "Content-Security-Policy": artifactCsp,
      });
      response.end(artifact);
      return;
    }
    if (pathname === cspWorkerPath) {
      // A network-loaded worker takes its CSP from its own response.
      response
        .writeHead(200, {
          "Content-Type": "text/javascript",
          "Content-Security-Policy": "script-src 'self'",
        })
        .end(cspWorker);
      return;
    }
    if (pathname === "/") {
      // The trace handover lands at the Explorer's root on the same origin.
      response.writeHead(200, { "Content-Type": "text/html" });
      response.end("<!doctype html><title>Trace handover</title>");
      return;
    }
    const asset = pagesFiles.get(pathname);
    if (!asset) {
      response.writeHead(404).end();
      return;
    }
    try {
      await requireDirectory(pagesDir);
      if (asset.directory === pagesAssetsDir) await requireDirectory(pagesAssetsDir);
      const body = await readRegularFile(new URL(encodeURIComponent(asset.file), asset.directory));
      response.writeHead(200, { "Content-Type": asset.type }).end(body);
    } catch {
      response.writeHead(500).end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return server;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await startProductionServer();
}
