// AUTHORED-BY Claude Fable 5.2
// CSS dependency isolation and account controls follow apps/mobile/e2e/real-suite-server.mjs.
//
// Requirements of this helper (the relay itself needs neither):
// - `openssl` on PATH, to mint the throwaway loopback certificate (`openssl req -x509 -addext`,
//   OpenSSL 1.1.1 or newer).
// - Node.js 24.5 or newer, for `tls.setDefaultCACertificates`, which lets this one test process
//   trust that certificate. `engines.node` (>=24) covers the relay, not this suite.
// - `@solid/community-server` 7.2.0, a devDependency of this app.
// `startPod` checks all three first and fails with a message naming what is missing.
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync } from "node:fs";
import { rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import * as nodeTls from "node:tls";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

/** The pinned CSS is this app's own devDependency, so installs and the Turbo graph see it. */
const requireCss = createRequire(import.meta.url);
const cssPackage = requireCss.resolve("@solid/community-server/package.json");
const cssPath = dirname(cssPackage);
const loopback = "127.0.0.1";
const deadline = () => AbortSignal.timeout(30_000);

/** Components.js cannot see through pnpm's virtual store unless every root is enumerated. */
async function moduleState() {
  const { ModuleStateBuilder } = createRequire(cssPackage)("componentsjs");
  const builder = new ModuleStateBuilder();
  const roots = new Set<string>([cssPath]);
  const paths = new Set<string>();
  let pending: string[] = [cssPath];
  const enqueueVirtualRoot = (path: string) => {
    const virtual = /^(.*\/node_modules\/\.pnpm\/[^/]+)\/node_modules\//u.exec(path);
    if (virtual?.[1] && !roots.has(virtual[1])) {
      roots.add(virtual[1]);
      pending.push(virtual[1]);
    }
  };
  enqueueVirtualRoot(cssPath);
  while (pending.length > 0) {
    const found: string[] = await builder.buildNodeModulePaths(pending);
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

/** Fails before anything is started, naming the missing tool instead of a spawn or type error. */
export function requirePrerequisites(
  probe: () => { error?: Error; status: number | null } = () =>
    spawnSync("openssl", ["version"], { stdio: "ignore" }),
  api: { setDefaultCACertificates?: unknown; getCACertificates?: unknown } = nodeTls,
) {
  const openssl = probe();
  if (openssl.error || openssl.status !== 0)
    throw new Error(
      "The push e2e suite needs the `openssl` command on PATH to create its loopback " +
        "certificate; install OpenSSL 1.1.1 or newer, or run only `pnpm run test:unit`.",
    );
  if (
    typeof api.setDefaultCACertificates !== "function" ||
    typeof api.getCACertificates !== "function"
  )
    throw new Error(
      `The push e2e suite needs Node.js 24.5 or newer (tls.setDefaultCACertificates); this is ${process.version}.`,
    );
}

class CookieJar {
  private readonly values = new Map<string, string>();
  get header() {
    return [...this.values].map(([key, value]) => `${key}=${value}`).join("; ");
  }
  absorb(response: Response) {
    for (const cookie of response.headers.getSetCookie()) {
      const pair = cookie.split(";")[0] ?? "";
      const index = pair.indexOf("=");
      this.values.set(pair.slice(0, index), pair.slice(index + 1));
    }
  }
}

async function listen(server: ReturnType<typeof createHttpsServer>): Promise<number> {
  server.listen(0, loopback);
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

async function close(server: ReturnType<typeof createHttpsServer>) {
  server.closeAllConnections();
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

export type Pod = Awaited<ReturnType<typeof startPod>>;
export type AppSession = Awaited<ReturnType<Pod["signIn"]>>;

/**
 * One in-memory Community Solid Server for the suite, on an ephemeral loopback port, plus the
 * HTTPS origin that serves the mobile Client ID Document. CSS itself listens on a private Unix
 * socket, so no wildcard TCP port is opened.
 */
export async function startPod() {
  const { version } = requireCss("@solid/community-server/package.json") as { version: string };
  if (version !== "7.2.0") throw new Error(`Unexpected CSS version ${version}`);
  requirePrerequisites();
  const { getCACertificates, setDefaultCACertificates } = nodeTls;
  const directory = mkdtempSync(join(tmpdir(), "relay-push-e2e-"));
  const keyPath = join(directory, "client.key");
  const certPath = join(directory, "client.crt");
  // The relay only accepts an https Client ID, and CSS dereferences it: a throwaway
  // loopback certificate, trusted by this test process alone.
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "ec",
      "-pkeyopt",
      "ec_paramgen_curve:prime256v1",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=relay-push-e2e",
      "-addext",
      `subjectAltName=IP:${loopback}`,
      "-keyout",
      keyPath,
      "-out",
      certPath,
    ],
    { stdio: "ignore" },
  );
  const cert = readFileSync(certPath, "utf8");
  const previousCAs = getCACertificates("default");
  setDefaultCACertificates([...previousCAs, cert]);

  let clientDocument: Record<string, unknown> = {};
  const tls = { key: readFileSync(keyPath), cert };
  const clientServer = createHttpsServer(tls, (request, response) => {
    if (request.url !== "/clientid.jsonld") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "content-type": "application/ld+json" });
    response.end(JSON.stringify(clientDocument));
  });
  const socket = join(directory, "css.sock");
  // CSS only authenticates a WebID on https (or http://localhost), so its origin is TLS too.
  const front = createHttpsServer(tls, (incoming, outgoing) => {
    const upstream = httpRequest(
      {
        socketPath: socket,
        path: incoming.url,
        method: incoming.method,
        headers: { ...incoming.headers, "x-forwarded-proto": "https" },
      },
      (response) => {
        response.on("error", () => outgoing.destroy());
        outgoing.writeHead(response.statusCode as number, response.headers);
        response.pipe(outgoing);
      },
    );
    upstream.on("error", () => {
      if (outgoing.headersSent) outgoing.destroy();
      else outgoing.writeHead(502).end();
    });
    incoming.on("error", () => upstream.destroy());
    incoming.pipe(upstream);
  });
  // CSS loads oidc-provider through Jest's module registry whenever it sees a Jest-style test
  // environment, which Vitest imitates. It runs here as an ordinary server, so hide both markers.
  const hidden = { worker: process.env.JEST_WORKER_ID, mode: process.env.NODE_ENV };
  delete process.env.JEST_WORKER_ID;
  if (hidden.mode === "test") process.env.NODE_ENV = "development";
  let app: { start(): Promise<void>; stop(): Promise<void> } | undefined;
  const stop = async () => {
    await close(front);
    await close(clientServer);
    await app?.stop();
    if (hidden.worker !== undefined) process.env.JEST_WORKER_ID = hidden.worker;
    if (hidden.mode !== undefined) process.env.NODE_ENV = hidden.mode;
    setDefaultCACertificates(previousCAs);
    await rm(directory, { force: true, recursive: true });
  };
  try {
    const clientOrigin = `https://${loopback}:${await listen(clientServer)}`;
    const clientId = `${clientOrigin}/clientid.jsonld`;
    const redirectUri = `${clientOrigin}/callback`;
    clientDocument = {
      "@context": ["https://www.w3.org/ns/solid/oidc-context.jsonld"],
      client_id: clientId,
      client_name: "Relay push e2e (mobile client stand-in)",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code"],
      response_types: ["code"],
      scope: "openid webid",
      token_endpoint_auth_method: "none",
    };
    const port = await listen(front);
    const origin = `https://${loopback}:${port}`;
    const { AppRunner } = requireCss("@solid/community-server");
    app = await new AppRunner().create({
      config: "@css:config/default.json",
      loaderProperties: { logLevel: "error", moduleState: await moduleState() },
      shorthand: { port, socket, baseUrl: `${origin}/`, loggingLevel: "error" },
    });
    await (app as NonNullable<typeof app>).start();

    /** A fresh account and pod; write tests never share one. */
    async function createAccount() {
      const name = `push-${randomUUID()}`;
      const jar = new CookieJar();
      const control = async (path: string, body?: unknown) => {
        const url = new URL(path, `${origin}/`);
        if (url.origin !== origin) throw new Error("Foreign account control");
        const response = await fetch(url, {
          method: body === undefined ? "GET" : "POST",
          redirect: "manual",
          signal: deadline(),
          headers: {
            accept: "application/json",
            cookie: jar.header,
            ...(body === undefined ? {} : { "content-type": "application/json" }),
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        jar.absorb(response);
        return response;
      };
      const json = async (path: string, body?: unknown) => {
        const response = await control(path, body);
        if (!response.ok) throw new Error(`CSS account operation failed: HTTP ${response.status}`);
        return (await response.json()) as {
          controls: { password: { create: string }; account: { pod: string } };
        };
      };
      await json("/.account/account/", {});
      // Probe the CSS account API itself, not merely any HTTP 200.
      const { controls } = await json("/.account/");
      await json(controls.password.create, {
        email: `${name}@example.com`,
        password: randomUUID(),
      });
      await json(controls.account.pod, { name, settings: { name: "Push E2E" } });
      return {
        webId: `${origin}/${name}/profile/card#me`,
        pod: `${origin}/${name}/`,
        control,
      };
    }

    /**
     * The real authorization-code flow (PKCE, DPoP) as the mobile Client ID Document, driven
     * through CSS's own account-selection and consent controls. Client credentials would not
     * do: their client_id is not the Client ID Document the relay's push policy requires.
     */
    async function signIn(account: Awaited<ReturnType<typeof createAccount>>) {
      const metadata = (await (
        await fetch(`${origin}/.well-known/openid-configuration`, { signal: deadline() })
      ).json()) as { authorization_endpoint: string; token_endpoint: string };
      const keys = await generateKeyPair("ES256");
      const jwk = await exportJWK(keys.publicKey);
      const proof = (method: string, url: string, token?: string) =>
        new SignJWT({
          htm: method,
          htu: url.split(/[?#]/u)[0],
          jti: randomUUID(),
          ...(token ? { ath: createHash("sha256").update(token).digest("base64url") } : {}),
        })
          .setProtectedHeader({ alg: "ES256", typ: "dpop+jwt", jwk })
          .setIssuedAt()
          .sign(keys.privateKey);
      const verifier = randomBytes(32).toString("base64url");
      const state = randomUUID();
      const authorize = new URL(metadata.authorization_endpoint);
      authorize.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: "openid webid",
        state,
        prompt: "consent",
        code_challenge: createHash("sha256").update(verifier).digest("base64url"),
        code_challenge_method: "S256",
      }).toString();
      let location: string | null = authorize.href;
      let callback: URL | undefined;
      for (let step = 0; step < 24 && !callback; step++) {
        if (location) {
          const url = new URL(location, `${origin}/`);
          if (url.href.startsWith(`${redirectUri}?`)) {
            callback = url;
            break;
          }
          const response = await account.control(url.href);
          await response.body?.cancel();
          location = response.headers.get("location");
          if (location) continue;
        }
        const prompt = (await (await account.control("/.account/oidc/prompt/")).json()) as {
          prompt: string;
          controls: { oidc: { webId: string; consent: string } };
        };
        const selecting = ["login", "select_account"].includes(prompt.prompt);
        if (!selecting && prompt.prompt !== "consent")
          throw new Error(`Unexpected CSS prompt ${prompt.prompt}`);
        const response = await account.control(
          selecting ? prompt.controls.oidc.webId : prompt.controls.oidc.consent,
          selecting ? { webId: account.webId, remember: true } : { remember: true },
        );
        if (!response.ok) throw new Error(`CSS prompt failed: HTTP ${response.status}`);
        location = ((await response.json()) as { location?: string }).location ?? null;
      }
      const code = callback?.searchParams.get("code");
      if (!code || callback?.searchParams.get("state") !== state)
        throw new Error("CSS login did not reach the client callback");
      const exchanged = await fetch(metadata.token_endpoint, {
        method: "POST",
        signal: deadline(),
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          dpop: await proof("POST", metadata.token_endpoint),
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
          client_id: clientId,
          code_verifier: verifier,
        }),
      });
      if (!exchanged.ok) throw new Error(`CSS token exchange failed: HTTP ${exchanged.status}`);
      const { access_token: token } = (await exchanged.json()) as { access_token: string };
      /** DPoP-bound request to the pod or the relay; extra headers pass through unchanged. */
      const credentials = async (method: string, url: string) => ({
        authorization: `DPoP ${token}`,
        dpop: await proof(method, url, token),
      });
      const authed = async (url: string, init: RequestInit = {}) => {
        const headers = new Headers(init.headers);
        for (const [name, value] of Object.entries(await credentials(init.method ?? "GET", url)))
          headers.set(name, value);
        return fetch(url, { ...init, headers, redirect: "manual", signal: deadline() });
      };
      return { ...account, fetch: authed, credentials };
    }

    return { origin, clientId, createAccount, signIn, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
