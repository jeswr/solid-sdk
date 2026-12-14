// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Standalone Playwright server. Keep the pinned CSS 7 dependency isolated from
// CSS 8 as in tools/storage-conformance/src/targets/css.ts.
import assert from "node:assert/strict";
import { once } from "node:events";
import { rmSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

const requireCss = createRequire(
  new URL("../../../../tools/storage-conformance/package.json", import.meta.url),
);
const cssPackage = requireCss.resolve("@solid/community-server/package.json");
const cssPath = dirname(cssPackage);
const { AppRunner } = requireCss("@solid/community-server");

async function moduleState() {
  const { ModuleStateBuilder } = createRequire(cssPackage)("componentsjs");
  const builder = new ModuleStateBuilder();
  const roots = new Set([cssPath]);
  const paths = new Set();
  const scan = (path) => {
    const virtual = /^(.*\/node_modules\/\.pnpm\/[^/]+)\/node_modules\//.exec(path);
    if (virtual) roots.add(virtual[1]);
  };
  scan(cssPath);
  // Set iteration also visits virtual roots discovered during traversal.
  for (const root of roots) {
    for (const path of await builder.buildNodeModulePaths([root])) {
      paths.add(path);
      scan(path);
    }
  }
  const nodeModulePaths = [...paths];
  const packageJsons = await builder.buildPackageJsons(nodeModulePaths);
  await builder.preprocessPackageJsons(packageJsons);
  return {
    mainModulePath: cssPath,
    nodeModuleImportPaths: [...new Set([...roots, ...paths])],
    nodeModulePaths,
    packageJsons,
    componentModules: await builder.buildComponentModules(packageJsons),
    contexts: await builder.buildComponentContexts(packageJsons),
    importPaths: await builder.buildComponentImportPaths(packageJsons),
  };
}

// CSS listens on all interfaces when given a TCP port. Use a private socket
// behind a loopback-only TCP listener. TLS, when requested, terminates at CSS.
export async function startCss(port, tls) {
  assert.equal(requireCss("@solid/community-server/package.json").version, "7.2.0");
  const directory = await mkdtemp(join(tmpdir(), "standalone-css-"));
  process.once("exit", () => rmSync(directory, { recursive: true, force: true }));
  const socket = join(directory, "css.sock");
  const connections = new Set();
  const server = createServer((browser) => {
    const css = connect(socket);
    for (const stream of [browser, css]) {
      connections.add(stream);
      stream.once("close", () => connections.delete(stream));
      stream.on("error", () => {
        browser.destroy();
        css.destroy();
      });
    }
    browser.pipe(css).pipe(browser);
  });
  let app;
  async function stop() {
    for (const stream of connections) stream.destroy();
    if (server.listening) await new Promise((resolve) => server.close(resolve));
    try {
      await app?.stop();
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
  try {
    let config = join(cssPath, "config/default.json");
    const baseUrl = tls ? `https://127.0.0.1:${port}/` : `http://localhost:${port}/`;
    if (tls) {
      const memory = JSON.parse(await readFile(config, "utf8"));
      memory.import = memory.import.map((file) =>
        file.replace("server-factory/http.json", "server-factory/https.json"),
      );
      config = join(directory, "https-memory.json");
      await writeFile(config, JSON.stringify(memory));
    }
    app = await new AppRunner().create({
      config,
      loaderProperties: { logLevel: "error", moduleState: await moduleState() },
      shorthand: { socket, port, baseUrl, loggingLevel: "error", ...tls },
    });
    await app.start();
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    return stop;
  } catch (error) {
    await stop();
    throw error;
  }
}

if (import.meta.main) {
  const stop = await startCss(Number(process.argv[2]));
  process.once("SIGTERM", stop);
  process.once("SIGINT", stop);
}
