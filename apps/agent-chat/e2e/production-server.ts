// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-30)
import { execFileSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";

const port = 5192;
export const productionOrigin = `http://localhost:${port}`;
export const productionPaths = {
  pages: "/solid-sdk/agent-chat/",
  artifact: "/app/",
};
const artifactDir = new URL("../dist-artifact/", import.meta.url);
const pagesDir = new URL("../dist/", import.meta.url);
const policyMeta = /<meta http-equiv="Content-Security-Policy" content="([^"]+)" \/>/;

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
  const files = await readdir(artifactDir);
  if (files.length !== 1 || files[0] !== "index.html") {
    throw new Error("Expected a single standalone artifact");
  }
  const artifact = await readFile(new URL("index.html", artifactDir), "utf8");
  const policy = artifact.match(policyMeta)?.[1];
  if (!policy) throw new Error("The artifact has no generated CSP");
  // Use the artifact policy (hashes and blob worker), with the Vercel header's framing rule.
  const artifactCsp = `${policy}; frame-ancestors 'none'`;

  const pagesFiles = new Map([[productionPaths.pages, { file: "index.html", type: "text/html" }]]);
  for (const file of await readdir(new URL("assets/", pagesDir))) {
    const type = file.endsWith(".js") ? "text/javascript" : file.endsWith(".css") ? "text/css" : "";
    if (type)
      pagesFiles.set(`${productionPaths.pages}assets/${file}`, { file: `assets/${file}`, type });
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
      const body = await readFile(new URL(asset.file, pagesDir));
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
