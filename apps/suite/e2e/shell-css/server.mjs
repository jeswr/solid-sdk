// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.6
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Reuse storage-conformance's pinned CSS 7 dependency; do not add an app dependency or use npx.
// SUITE_CSS_VERSION=8 takes the version 8 preview that the MCP server is tested with.
const pinned =
  process.env.SUITE_CSS_VERSION === "8" ? "apps/mcp-server" : "tools/storage-conformance";
const requireCss = createRequire(new URL(`../../../../${pinned}/package.json`, import.meta.url));
const cssPackage = requireCss.resolve("@solid/community-server/package.json");
const cssPath = dirname(cssPackage);
const { AppRunner } = requireCss("@solid/community-server");

// Same dependency-closure isolation as tools/storage-conformance/src/targets/css.ts:
// Components.js must not mix CSS 7 with the workspace's other server dependency graphs.
async function moduleState() {
  const { ModuleStateBuilder } = createRequire(cssPackage)("componentsjs");
  const builder = new ModuleStateBuilder();
  const roots = new Set([cssPath]);
  const paths = new Set();
  let pending = [cssPath];
  const enqueueVirtualRoot = (path) => {
    const virtual = /^(.*\/node_modules\/\.pnpm\/[^/]+)\/node_modules\//.exec(path);
    if (virtual?.[1] && !roots.has(virtual[1])) {
      roots.add(virtual[1]);
      pending.push(virtual[1]);
    }
  };
  enqueueVirtualRoot(cssPath);
  while (pending.length > 0) {
    const found = await builder.buildNodeModulePaths(pending);
    pending = [];
    for (const path of found) {
      paths.add(path);
      roots.add(path);
      enqueueVirtualRoot(path);
    }
  }
  const nodeModulePaths = [...paths];
  const packageJsons = await builder.buildPackageJsons(nodeModulePaths);
  await builder.preprocessPackageJsons(packageJsons);
  return {
    mainModulePath: cssPath,
    nodeModuleImportPaths: [...roots],
    nodeModulePaths,
    packageJsons,
    componentModules: await builder.buildComponentModules(packageJsons),
    contexts: await builder.buildComponentContexts(packageJsons),
    importPaths: await builder.buildComponentImportPaths(packageJsons),
  };
}

const port = Number(process.env.SUITE_CSS_PORT);
assert(Number.isInteger(port) && port > 0 && port <= 65535, "Invalid SUITE_CSS_PORT");
// The live harness (e2e/live) publishes this server at an HTTPS address behind a TLS terminator.
const origin = process.env.SUITE_CSS_ORIGIN ?? `http://localhost:${port}/`;

/**
 * The server's own default configuration, with its access control changed to ACP
 * (SUITE_CSS_ACCESS=acp or acp-open) and each pod on its own hostname (SUITE_CSS_PODS=subdomain).
 */
const scratch = mkdtempSync(join(tmpdir(), "suite-css-"));
process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
function configuration() {
  const swaps = {
    ...(process.env.SUITE_CSS_ACCESS?.startsWith("acp") && {
      "css:config/ldp/authorization/webacl.json": "css:config/ldp/authorization/acp.json",
      "css:config/util/auxiliary/acl.json": "css:config/util/auxiliary/acr.json",
    }),
    ...(process.env.SUITE_CSS_PODS === "subdomain" && {
      "css:config/util/identifiers/suffix.json": "css:config/util/identifiers/subdomain.json",
    }),
  };
  if (Object.keys(swaps).length === 0) return "@css:config/default.json";
  const config = JSON.parse(readFileSync(join(cssPath, "config/default.json"), "utf8"));
  for (const from of Object.keys(swaps))
    assert(config.import.includes(from), `CSS default.json no longer imports ${from}`);
  config.import = config.import.map((path) => swaps[path] ?? path);
  const file = join(scratch, "config.json");
  writeFileSync(file, JSON.stringify(config));
  return file;
}

const app = await new AppRunner().create({
  config: configuration(),
  loaderProperties: { logLevel: "error", moduleState: await moduleState() },
  shorthand: { port, baseUrl: origin, loggingLevel: "error" },
});

let stopping;
const stop = () => {
  stopping ??= app.stop();
  return stopping;
};
for (const signal of ["SIGINT", "SIGTERM"])
  process.once(signal, () => {
    void stop().then(() => process.exit(0));
  });

async function seedAccount(name) {
  // A separate cookie jar for each account prevents Bob from being linked to Alice.
  let cookie = "";
  const json = async (path, body) => {
    const url = new URL(path, origin);
    assert.equal(url.origin, new URL(origin).origin, "Foreign CSS account control");
    assert(!url.username && !url.password, "Credential-bearing CSS account control");
    const response = await fetch(url, {
      method: body === undefined ? "GET" : "POST",
      redirect: "error",
      headers: {
        Accept: "application/json",
        Cookie: cookie,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
    // Account responses can contain credentials: report only the operation and status.
    assert(response.ok, `CSS seed ${name}: ${url.pathname} returned ${response.status}`);
    return response.json();
  };
  await json(".account/account/", {});
  const { controls } = await json(".account/");
  await json(controls.password.create, {
    email: `${name}@example.com`,
    // Disposable local credentials; keep in sync with fixtures.ts.
    password: "shell-css-password-123!",
  });
  await json(controls.account.pod, {
    name,
    // Let CSS's own pod templates emit the name and storage link; no hand-built RDF.
    settings: { name: name === "alice" ? "Alice" : "Bob", linkStorage: true },
  });
}

/**
 * CSS's `default.json` creates a public root. Under ACP that gives everyone Read, Write and Control
 * over every pod below it, and the suite refuses to keep anything private there. Close it as an
 * operator has to: the root stays listed and passes nothing on. SUITE_CSS_ACCESS=acp-open leaves
 * it as it comes. (CSS's own `file-acp.json` creates no root, so its pods are closed.)
 */
async function closeAcpRoot() {
  const url = new URL(".acr", origin);
  const stock = await (await fetch(url)).text();
  const closed = stock
    .replace(/;\s*acp:memberAccessControl <#publicReadAccess>/, "")
    .replace("acl:Read, acl:Write, acl:Control", "acl:Read");
  assert(!/member|Write|Control;/.test(closed.replace(/^#.*$|acp:\w+Control\w*/gm, "")));
  const response = await fetch(url, {
    method: "PUT",
    headers: { "Content-Type": "text/turtle" },
    body: closed,
  });
  assert(response.ok, `Closing the ACP root returned ${response.status}`);
}

try {
  await app.start();
  if (process.env.SUITE_CSS_ACCESS === "acp") await closeAcpRoot();
  await seedAccount("alice");
  await seedAccount("bob");
  console.log("CSS ready: alice and bob have password logins and pods.");
} catch (error) {
  await stop();
  throw error;
}
