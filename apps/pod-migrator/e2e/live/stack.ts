// AUTHORED-BY Claude Opus 5.6
// The built app and the servers of one journey, each on its own HTTPS hostname as on a deployment.
// The servers dereference the app's Client Identifier Document, and the browser runs real sign-in,
// DPoP and access control against them. By default they are two Community Solid Servers, the old
// one with Access Control Policies and the new one with Web Access Control.
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import {
  createServer as createPlainServer,
  request as httpRequest,
  type RequestListener,
} from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ORIGIN = "https://migrator.test";
export const OLD_ORIGIN = "https://old-pods.test";
export const NEW_ORIGIN = "https://new-pods.test";

/** One service of the journey: a Community Solid Server, or a small server of our own. */
export type Site = {
  origin: string;
  /** Every name below this one is the same service, as when each pod has its own hostname. */
  subdomains?: boolean;
  /** A larger request is refused before the service sees it, in words a page can't read. */
  maxBody?: number;
} & (
  | {
      /** A configuration file, or the text of one. */
      css: string | object;
      /** Files the server's process loads first, and its extra environment. */
      preload?: string[];
      env?: Record<string, string>;
    }
  | { listener: RequestListener }
);
const twoProviders: Site[] = [
  { origin: OLD_ORIGIN, css: "@css:config/file-acp.json" },
  { origin: NEW_ORIGIN, css: "@css:config/file.json" },
];

const root = fileURLToPath(new URL("../..", import.meta.url));
const types: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".jsonld": "application/ld+json",
};

async function freePort(): Promise<number> {
  const server = createPlainServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  await new Promise((done) => server.close(done));
  return port;
}

export interface Stack {
  /** Chromium's host rules for this run. No name of the journey ever reaches the network. */
  browserArgs: string[];
  /** Node's way to the same servers, for setting up and checking pods outside the browser. */
  fetch: typeof fetch;
  stop(): Promise<void>;
}

export async function startStack(sites = twoProviders): Promise<Stack> {
  const scratch = mkdtempSync(join(tmpdir(), "migrator-live-"));
  const dist = join(scratch, "dist");
  const stops: (() => Promise<unknown>)[] = [];
  const stop = async () => {
    for (const end of stops.splice(0).reverse()) await end();
    rmSync(scratch, { recursive: true, force: true });
  };
  try {
    execFileSync(
      process.execPath,
      ["node_modules/vite/bin/vite.js", "build", "--outDir", dist, "--logLevel", "error"],
      {
        cwd: root,
        env: { ...process.env, NODE_ENV: "production", APP_ORIGIN, APP_BASE_PATH: "/" },
        stdio: "inherit",
      },
    );
    // A throwaway certificate for the .test names; it never leaves this run.
    const key = join(scratch, "key.pem");
    const cert = join(scratch, "cert.pem");
    const hosts = [APP_ORIGIN, ...sites.map((site) => site.origin)].map((url) => new URL(url).host);
    const wildcards = sites
      .filter((site) => site.subdomains)
      .map((site) => `*.${new URL(site.origin).host}`);
    execFileSync(
      "openssl",
      [
        ..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2".split(" "),
        ...[
          "-subj",
          "/CN=migrator-live",
          "-addext",
          `subjectAltName=${[...hosts, ...wildcards].map((name) => `DNS:${name}`)}`,
        ],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );

    const upstream = new Map<string, number>();
    const limits = new Map<number, number>();
    const portOf = (host: string) =>
      upstream.get(host) ?? upstream.get(host.replace(/^[^.]+/, "*"));
    const serveApp = async (path: string, response: import("node:http").ServerResponse) => {
      const file = normalize(path.endsWith("/") ? `${path}index.html` : path);
      const body = await readFile(join(dist, file)).catch(() => undefined);
      response.writeHead(body ? 200 : 404, {
        "content-type": types[extname(file)] ?? "application/octet-stream",
        "access-control-allow-origin": "*",
      });
      response.end(body);
    };
    const proxy: Server = createServer(
      { key: readFileSync(key), cert: readFileSync(cert) },
      (request, response) => {
        const host = request.headers.host ?? "";
        if (host === new URL(APP_ORIGIN).host)
          return void serveApp(new URL(request.url ?? "/", APP_ORIGIN).pathname, response);
        const port = portOf(host);
        if (!port) return void response.writeHead(421).end();
        if (Number(request.headers["content-length"]) > (limits.get(port) ?? Infinity)) {
          request.resume();
          return void response.writeHead(413).end();
        }
        const out = httpRequest(
          {
            ...{ host: "127.0.0.1", port, method: request.method, path: request.url },
            headers: { ...request.headers, "x-forwarded-proto": "https", "x-forwarded-host": host },
          },
          (answer) => {
            response.writeHead(answer.statusCode ?? 502, answer.rawHeaders);
            answer.pipe(response);
          },
        );
        out.on("error", () =>
          response.headersSent ? response.destroy() : response.writeHead(502).end(),
        );
        response.on("close", () => out.destroy());
        request.pipe(out);
      },
    );
    proxy.listen(0, "127.0.0.1");
    await once(proxy, "listening");
    stops.push(async () => {
      proxy.closeAllConnections();
      await new Promise((done) => proxy.close(done));
    });
    const { port } = proxy.address() as AddressInfo;

    const listening = (site: Site, sitePort: number) => {
      const { host } = new URL(site.origin);
      upstream.set(host, sitePort);
      if (site.maxBody) limits.set(sitePort, site.maxBody);
      if (site.subdomains) upstream.set(`*.${host}`, sitePort);
    };
    await Promise.all(
      sites.map(async (site) => {
        const { origin } = site;
        if ("listener" in site) {
          const server = createPlainServer(site.listener).listen(0, "127.0.0.1");
          await once(server, "listening");
          stops.push(async () => {
            server.closeAllConnections();
            await new Promise((done) => server.close(done));
          });
          return listening(site, (server.address() as AddressInfo).port);
        }
        const podPort = await freePort();
        const data = join(scratch, new URL(origin).host);
        mkdirSync(data);
        let config = site.css;
        if (typeof config !== "string") {
          const file = `${data}.json`;
          writeFileSync(file, JSON.stringify(config));
          config = file;
        }
        const preload = [join(root, "e2e/live/hosts.cjs"), ...(site.preload ?? [])];
        const child = fork(
          join(root, "test/css/server-process.mjs"),
          [config, `${podPort}`, data, `${origin}/`],
          {
            stdio: ["ignore", "inherit", "inherit", "ipc"],
            execArgv: preload.flatMap((file) => ["--require", file]),
            env: {
              ...process.env,
              ...site.env,
              NODE_ENV: "production",
              NODE_EXTRA_CA_CERTS: cert,
              MIGRATOR_LIVE_HOSTS: hosts.join(","),
              MIGRATOR_LIVE_PORT: `${port}`,
            },
          },
        );
        stops.push(async () => {
          if (child.exitCode !== null) return;
          const exited = once(child, "exit");
          child.kill("SIGTERM");
          const force = setTimeout(() => child.kill("SIGKILL"), 5_000);
          await exited;
          clearTimeout(force);
        });
        await Promise.race([
          once(child, "message"),
          once(child, "exit").then(([code]) => {
            throw new Error(`${origin} stopped while starting (${code})`);
          }),
        ]);
        listening(site, podPort);
      }),
    );

    return {
      browserArgs: [
        `--host-resolver-rules=${[...hosts, ...wildcards].map((name) => `MAP ${name}:443 127.0.0.1:${port}`)},MAP * ~NOTFOUND , EXCLUDE 127.0.0.1`,
        "--no-proxy-server",
      ],
      stop,
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const podPort = portOf(url.host);
        if (!podPort) throw new Error(`${url.host} is not part of this run`);
        const headers = new Headers(init?.headers);
        headers.set("x-forwarded-proto", "https");
        headers.set("x-forwarded-host", url.host);
        const local = `http://127.0.0.1:${podPort}${url.pathname}${url.search}`;
        const response = await fetch(local, { ...init, headers, redirect: "manual" });
        // The caller's checks are about the public address, not this shortcut to it.
        return Object.defineProperty(response, "url", { value: url.href });
      },
    };
  } catch (error) {
    await stop();
    throw error;
  }
}
