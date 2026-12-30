// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
// The live harness: the suite's PRODUCTION build and a Community Solid Server, each on its own
// HTTPS hostname behind one TLS terminator, as they would be deployed. Nothing is stubbed: the
// server dereferences the suite's Client Identifier Document and the browser runs real OIDC,
// DPoP, WAC and notification sockets. playwright.live.config.ts runs the journeys against it.
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer as createHttpServer, request as httpRequest } from "node:http";
import { createServer } from "node:https";
import { connect, createServer as createNetServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { mashlibHost } from "./mashlib.mjs";
import {
  ID_ORIGIN,
  LIVE_PORT,
  POD_ORIGIN,
  PROXY_PORT,
  PUBLIC_ENV,
  podUrl,
  SOLIDOS_ORIGIN,
  SUITE_ORIGIN,
} from "./origins.ts";

const app = fileURLToPath(new URL("../..", import.meta.url));
const scratch = mkdtempSync(join(tmpdir(), "suite-live-"));
const solidOS = mashlibHost(scratch);

async function freePort() {
  const server = createNetServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

/** A throwaway self-signed certificate for the .test names; it never leaves this run. */
function certificate() {
  const key = join(scratch, "key.pem");
  const cert = join(scratch, "cert.pem");
  const names = [SUITE_ORIGIN, POD_ORIGIN, ID_ORIGIN, SOLIDOS_ORIGIN, podUrl("*")].map(
    (origin) => `DNS:${origin.split("/")[2]}`,
  );
  execFileSync(
    "openssl",
    [
      ..."req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 2".split(" "),
      ...["-subj", "/CN=suite-live", "-addext", `subjectAltName=${names.join(",")}`],
      ...["-keyout", key, "-out", cert],
    ],
    { stdio: "ignore" },
  );
  return { key, cert };
}

const [suitePort, podPort] = [await freePort(), await freePort()];
const tls = certificate();
const upstream = new Map([
  [new URL(SUITE_ORIGIN).host, suitePort],
  [new URL(POD_ORIGIN).host, podPort],
]);

/** `/ready` on the listening address: 200 once the suite serves and both seeded pods exist. */
async function ready(response) {
  const answers = await Promise.all(
    [
      [suitePort, SUITE_ORIGIN, "/signin"],
      [podPort, podUrl("bob"), "profile/card"],
    ].map(([port, origin, path]) =>
      fetch(`http://127.0.0.1:${port}${new URL(path, origin).pathname}`, {
        headers: { "x-forwarded-host": new URL(origin).host, "x-forwarded-proto": "https" },
        signal: AbortSignal.timeout(60_000),
      }).then(
        ({ ok }) => ok,
        () => false,
      ),
    ),
  );
  response.writeHead(answers.every(Boolean) ? 200 : 503).end();
}

function forward(request) {
  const { host = "" } = request.headers;
  const port =
    upstream.get(host) ?? (host.endsWith(`.${new URL(POD_ORIGIN).host}`) ? podPort : undefined);
  return (
    port && {
      host: "127.0.0.1",
      port,
      method: request.method,
      path: request.url,
      headers: {
        ...request.headers,
        "x-forwarded-proto": "https",
        "x-forwarded-host": request.headers.host,
      },
    }
  );
}

/** The web host for WebIDs: memory only, and open to every origin as a profile has to be. */
const profiles = new Map();
async function profileHost(request, response) {
  const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*" };
  if (request.method === "PUT") {
    let body = "";
    for await (const chunk of request) body += chunk;
    profiles.set(request.url, body);
  }
  const profile = profiles.get(request.url);
  const status = request.method === "OPTIONS" || profile !== undefined ? 200 : 404;
  response.writeHead(status, {
    ...cors,
    "access-control-allow-methods": "GET, HEAD, PUT",
    "content-type": "text/turtle",
  });
  response.end(request.method === "HEAD" ? undefined : profile);
}

const proxy = createServer(
  { key: readFileSync(tls.key), cert: readFileSync(tls.cert) },
  (request, response) => {
    if (request.url === "/ready" && request.headers.host === `127.0.0.1:${LIVE_PORT}`)
      return void ready(response);
    if (request.headers.host === new URL(ID_ORIGIN).host)
      return void profileHost(request, response);
    if (request.headers.host === new URL(SOLIDOS_ORIGIN).host)
      return void solidOS(request, response);
    const target = forward(request);
    if (!target) return response.writeHead(421).end();
    const out = httpRequest(target, (answer) => {
      response.writeHead(answer.statusCode, answer.rawHeaders);
      answer.pipe(response);
    });
    out.on("error", () =>
      response.headersSent ? response.destroy() : response.writeHead(502).end(),
    );
    response.on("close", () => out.destroy());
    request.pipe(out);
  },
);
// Notification sockets.
proxy.on("upgrade", (request, socket, head) => {
  const target = forward(request);
  if (!target) return socket.destroy();
  const out = httpRequest(target);
  out.on("upgrade", (answer, peer, first) => {
    const headers = [];
    for (let i = 0; i < answer.rawHeaders.length; i += 2)
      headers.push(`${answer.rawHeaders[i]}: ${answer.rawHeaders[i + 1]}`);
    socket.write(`HTTP/1.1 101 Switching Protocols\r\n${headers.join("\r\n")}\r\n\r\n`);
    if (first.length) socket.write(first);
    if (head.length) peer.write(head);
    peer.pipe(socket).pipe(peer);
    peer.on("error", () => socket.destroy());
    socket.on("error", () => peer.destroy());
  });
  out.on("response", () => socket.destroy());
  out.on("error", () => socket.destroy());
  out.end();
});

// The way in for browsers without Chromium's host rules: a tunnel to the terminator for the
// harness's own names, and to nowhere else, so a journey cannot reach the internet by accident.
const tunnel = createHttpServer((_request, response) => response.writeHead(403).end());
const tunnels = new Set();
tunnel.on("connect", (request, socket, head) => {
  socket.on("error", () => socket.destroy());
  if (!/^([a-z0-9-]+\.)+test:443$/.test(request.url))
    return socket.end("HTTP/1.1 403 Forbidden\r\n\r\n");
  tunnels.add(socket);
  const peer = connect(LIVE_PORT, "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) peer.write(head);
    peer.pipe(socket).pipe(peer);
  });
  peer.on("error", () => socket.destroy());
  peer.on("close", () => socket.destroy());
  socket.on("close", () => {
    tunnels.delete(socket);
    peer.destroy();
  });
});

const children = [];
let stopping = false;
function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill("SIGTERM");
  proxy.close();
  proxy.closeAllConnections();
  tunnel.close();
  for (const socket of tunnels) socket.destroy();
  rmSync(scratch, { recursive: true, force: true });
  setTimeout(() => process.exit(code), 500);
}
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => stop(0));

function start(args, env) {
  const child = spawn(process.execPath, args, {
    cwd: app,
    env: { ...process.env, ...env },
    stdio: "inherit",
  });
  children.push(child);
  child.on("exit", (code) => {
    if (!stopping) console.error(`Live harness process ended (${code}): ${args[0]}`);
    stop(code ?? 1);
  });
}

for (const [server, port] of [
  [proxy, LIVE_PORT],
  [tunnel, PROXY_PORT],
])
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
// SUITE_LIVE_DEV=1 serves the working tree instead of a build, for trying a change by hand.
const dev = process.env.SUITE_LIVE_DEV === "1";
start(
  [
    "node_modules/next/dist/bin/next",
    ...(dev ? ["dev", "--webpack"] : ["start"]),
    ...["--hostname", "127.0.0.1", "-p", `${suitePort}`],
  ],
  {
    NODE_ENV: dev ? "development" : "production",
    ...(dev ? { SUITE_E2E: "1", ...PUBLIC_ENV } : {}),
    NEXT_PUBLIC_SUITE_ORIGIN: SUITE_ORIGIN,
  },
);
start(["--require", "./e2e/live/hosts.cjs", "e2e/shell-css/server.mjs"], {
  SUITE_CSS_PORT: `${podPort}`,
  SUITE_CSS_ORIGIN: `${POD_ORIGIN}/`,
  NODE_EXTRA_CA_CERTS: tls.cert,
});
