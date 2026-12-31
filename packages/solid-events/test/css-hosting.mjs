// AUTHORED-BY GPT-6.3 Astra
// CSS 7 isolation and the local socket follow app-session/test/standalone/css.mjs.
// This process runs the server's test identity extractor, never a production credential.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { Agent as HttpsAgent, request } from "node:https";
import { createRequire } from "node:module";
import { connect, createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ownerPolicy, serialize, writeAcp, writeWac } from "@jeswr/pod-access";

const port = 4371;
export const root = `https://host.example:${port}/`;
export const owner = `${root}profile/card#me`;
export const first = "https://one.example/card#me";
export const second = "https://two.example/card#me";
export const guest = "https://guest.example/card#me";
export const stranger = "https://one.example/card#other";
const requireCss = createRequire(
  new URL("../../../tools/storage-conformance/package.json", import.meta.url),
);
const cssPackage = requireCss.resolve("@solid/community-server/package.json");
const cssPath = dirname(cssPackage);
const { AppRunner } = requireCss("@solid/community-server");
const rdf = createRequire(new URL("../../pod-access/package.json", import.meta.url));
const { Agent } = rdf("@solid/object");
const { DataFactory, Store } = rdf("n3");

let graph;
async function moduleState() {
  const { ModuleStateBuilder } = createRequire(cssPackage)("componentsjs");
  const builder = new ModuleStateBuilder();
  const roots = new Set([cssPath]);
  const paths = new Set();
  function visit(path) {
    const virtual = /^(.*\/node_modules\/\.pnpm\/[^/]+)\/node_modules\//.exec(path);
    if (virtual) roots.add(virtual[1]);
  }
  visit(cssPath);
  for (const dir of roots) {
    for (const path of await builder.buildNodeModulePaths([dir])) {
      paths.add(path);
      visit(path);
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

function session(httpsAgent, webId) {
  return async (input, init = {}) => {
    const url = new URL(String(input));
    assert.equal(`${url.origin}/`, root);
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    headers.set("host", url.host);
    headers.set("accept", headers.get("accept") ?? "text/turtle");
    if (webId) headers.set("authorization", `WebID ${webId}`);
    return new Promise((resolve, reject) => {
      const req = request(
        {
          hostname: "127.0.0.1",
          port,
          servername: url.hostname,
          agent: httpsAgent,
          method,
          path: url.pathname + url.search,
          headers: Object.fromEntries(headers),
          signal: init.signal ?? undefined,
        },
        async (res) => {
          try {
            const chunks = [];
            for await (const chunk of res) chunks.push(chunk);
            const status = res.statusCode;
            const body =
              method === "HEAD" || [204, 205, 304].includes(status) ? null : Buffer.concat(chunks);
            const response = new Response(body, { status, headers: res.headers });
            Object.defineProperty(response, "url", { value: url.href });
            resolve(response);
          } catch (error) {
            reject(error);
          }
        },
      );
      req.on("error", reject);
      req.end(init.body ?? undefined);
    });
  };
}

export async function ok(response) {
  assert.ok(
    response.ok,
    `${response.status} ${response.url} ${response.ok ? "" : await response.text()}`,
  );
  return response;
}

// Temporary server-side permissions for the inheritance tests. Restore the
// original bytes conditionally so the following journeys use the original rules.
export async function withExtraAccess(model, fetch, url, webId, mode, scope, task) {
  const control = url + (model === "wac" ? ".acl" : ".acr");
  const write = model === "wac" ? writeWac : writeAcp;
  const policy = ownerPolicy(owner, url.endsWith("/"));
  policy.grants.push({
    ...policy.grants[0],
    who: [[webId ? { kind: "agent", webId } : { kind: "public" }]],
    modes: new Set([mode]),
    appliesTo: scope,
  });
  const replace = async (body, etag) =>
    ok(
      await fetch(control, {
        method: "PUT",
        body,
        headers: { "content-type": "text/turtle", "if-match": etag },
      }),
    );
  const before = await ok(await fetch(control));
  await replace(await write(policy, url, control), before.headers.get("etag"));
  try {
    await task();
  } finally {
    const now = await ok(await fetch(control, { method: "HEAD" }));
    await replace(await before.text(), now.headers.get("etag"));
  }
}

async function seed(model, fetch) {
  const suffix = model === "wac" ? ".acl" : ".acr";
  const write = model === "wac" ? writeWac : writeAcp;
  const policy = ownerPolicy(owner, true);
  policy.grants.push({
    ...policy.grants[0],
    who: [[{ kind: "public" }]],
    modes: new Set(["read"]),
    appliesTo: "resource",
  });
  const put = async (url, body) =>
    ok(await fetch(url, { method: "PUT", body, headers: { "content-type": "text/turtle" } }));
  await put(root + suffix, await write(policy, root, root + suffix));
  const profile = `${root}profile/card`;
  const store = new Store();
  new Agent(owner, store, DataFactory).pimStorage.add(root);
  await put(profile, await serialize(store));
  await put(profile + suffix, await write(policy, profile, profile + suffix));
  return suffix;
}

export async function withCss(model, task) {
  assert.equal(requireCss("@solid/community-server/package.json").version, "7.2.0");
  const dir = await mkdtemp(join(tmpdir(), "events-hosting-css-"));
  const socket = join(dir, "css.sock");
  const streams = new Set();
  const bridge = createServer((browser) => {
    const css = connect(socket);
    for (const conn of [browser, css]) {
      streams.add(conn);
      conn.once("close", () => streams.delete(conn));
      conn.on("error", () => {
        browser.destroy();
        css.destroy();
      });
    }
    browser.pipe(css).pipe(browser);
  });
  let app;
  let agent;
  try {
    const config = join(dir, "test.json");
    const httpsKey = join(dir, "key.pem");
    const httpsCert = join(dir, "cert.pem");
    execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "rsa:2048",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=host.example",
        "-addext",
        "subjectAltName=DNS:host.example",
        "-keyout",
        httpsKey,
        "-out",
        httpsCert,
      ],
      { stdio: "ignore" },
    );
    agent = new HttpsAgent({ ca: await readFile(httpsCert), keepAlive: true, maxSockets: 8 });
    const setup = JSON.parse(await readFile(join(cssPath, "config/file-root.json"), "utf8"));
    setup.import = setup.import.map((entry) => {
      const common = entry
        .replace("http/server-factory/http.json", "http/server-factory/https.json")
        .replace(
          "ldp/authentication/dpop-bearer.json",
          "ldp/authentication/debug-auth-header.json",
        );
      return model === "wac"
        ? common
        : common
            .replace("ldp/authorization/webacl.json", "ldp/authorization/acp.json")
            .replace("util/auxiliary/acl.json", "util/auxiliary/acr.json");
    });
    await writeFile(config, JSON.stringify(setup));
    graph ??= moduleState();
    app = await new AppRunner().create({
      config,
      loaderProperties: { logLevel: "error", moduleState: await graph },
      shorthand: {
        socket,
        port,
        baseUrl: root,
        rootFilePath: join(dir, "files"),
        loggingLevel: "error",
        httpsKey,
        httpsCert,
      },
    });
    await app.start();
    bridge.listen(port, "127.0.0.1");
    await once(bridge, "listening");
    const as = (webId) => session(agent, webId);
    const fetch = as(owner);
    const suffix = await seed(model, fetch);
    await task({
      fetch,
      as,
      suffix,
      options: { owner, storageRoot: root, fetch, acpDialect: "css" },
    });
  } finally {
    agent?.destroy();
    for (const stream of streams) stream.destroy();
    if (bridge.listening) await new Promise((resolve) => bridge.close(resolve));
    try {
      await app?.stop();
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
}
