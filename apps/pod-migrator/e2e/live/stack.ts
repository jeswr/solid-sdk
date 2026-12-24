// AUTHORED-BY Claude Opus 5.6
// The built app and two real Community Solid Servers, the old one with Access Control Policies and
// the new one with Web Access Control, each on its own HTTPS hostname as on a
// deployment. The servers dereference the app's Client Identifier Document, and the browser runs
// real sign-in, DPoP and access control against them. Nothing is stubbed.
import { execFileSync, fork } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { createServer as createPlainServer, request as httpRequest } from "node:http";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";

export const APP_ORIGIN = "https://migrator.test";
export const OLD_ORIGIN = "https://old-pods.test";
export const NEW_ORIGIN = "https://new-pods.test";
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
  /** Where the TLS terminator listens, for the browser's host rules. */
  port: number;
  /** Node's way to the same servers, for setting up and checking pods outside the browser. */
  fetch: typeof fetch;
  stop(): Promise<void>;
}

export async function startStack(): Promise<Stack> {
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
    const names = [APP_ORIGIN, OLD_ORIGIN, NEW_ORIGIN].map((url) => `DNS:${new URL(url).host}`);
    execFileSync(
      "openssl",
      [
        ..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2".split(" "),
        ...["-subj", "/CN=migrator-live", "-addext", `subjectAltName=${names.join(",")}`],
        ...["-keyout", key, "-out", cert],
      ],
      { stdio: "ignore" },
    );

    const upstream = new Map<string, number>();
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
        const port = upstream.get(host);
        if (!port) return void response.writeHead(421).end();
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

    await Promise.all(
      [OLD_ORIGIN, NEW_ORIGIN].map(async (origin) => {
        const podPort = await freePort();
        const data = join(scratch, new URL(origin).host);
        mkdirSync(data);
        const child = fork(
          join(root, "test/css/server-process.mjs"),
          [
            `@css:config/${origin === OLD_ORIGIN ? "file-acp" : "file"}.json`,
            ...[`${podPort}`, data, `${origin}/`],
          ],
          {
            stdio: ["ignore", "inherit", "inherit", "ipc"],
            // Sends the server's own requests for .test names to the terminator above.
            execArgv: ["--require", join(root, "../suite/e2e/live/hosts.cjs")],
            env: {
              ...process.env,
              NODE_ENV: "production",
              NODE_EXTRA_CA_CERTS: cert,
              SUITE_LIVE_PORT: `${port}`,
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
        upstream.set(new URL(origin).host, podPort);
      }),
    );

    return {
      port,
      stop,
      fetch: async (input, init) => {
        const url = new URL(String(input));
        const podPort = upstream.get(url.host);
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
