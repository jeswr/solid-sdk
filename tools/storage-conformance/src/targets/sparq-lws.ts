// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:fs";
import { access, mkdtemp, rm, stat } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { forCid } from "@jeswr/pod-auth/node";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { TargetUnavailableError } from "../harness.js";
import type { ConformanceTarget } from "../types.js";

/** Validated launcher settings; see README "sparq-lws target". */
export interface SparqLwsConfig {
  bin: string;
  args: string[];
  readyPath: string;
  startTimeoutMs: number;
  /** Caller-supplied SOLID_SERVER_ and PSS_ variables, passed through to the server. */
  passthrough: Record<string, string>;
}

/** Fixed by the target: the lane exists to test LWS mode on the embedded backend. */
const FIXED = {
  SOLID_SERVER_PROTOCOL: "lws",
  PSS_SPARQ_BACKEND: "embedded",
  SOLID_SERVER_ALLOW_LOOPBACK: "1",
};

/** Parse the environment. An unset binary is "unavailable"; a wrong setting is an error. */
export function sparqLwsConfig(env: Record<string, string | undefined>): SparqLwsConfig {
  const bin = env.SPARQ_LWS_BIN;
  if (bin === undefined || bin === "") throw new TargetUnavailableError("SPARQ_LWS_BIN");
  if (!isAbsolute(bin)) throw new TypeError("SPARQ_LWS_BIN must be an absolute path");
  let args: unknown = [];
  if (env.SPARQ_LWS_ARGS !== undefined && env.SPARQ_LWS_ARGS !== "") {
    try {
      args = JSON.parse(env.SPARQ_LWS_ARGS);
    } catch {
      throw new TypeError("SPARQ_LWS_ARGS must be a JSON array of strings");
    }
  }
  if (!Array.isArray(args) || args.some((arg) => typeof arg !== "string"))
    throw new TypeError("SPARQ_LWS_ARGS must be a JSON array of strings");
  const readyPath = env.SPARQ_LWS_READY_PATH || "/readyz";
  if (!readyPath.startsWith("/") || readyPath.startsWith("//"))
    throw new TypeError("SPARQ_LWS_READY_PATH must be an absolute path");
  const startTimeoutMs = Number(env.SPARQ_LWS_START_TIMEOUT_MS || 30_000);
  if (!Number.isSafeInteger(startTimeoutMs) || startTimeoutMs <= 0)
    throw new TypeError("SPARQ_LWS_START_TIMEOUT_MS must be a positive integer");
  const passthrough: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (value !== undefined && /^(SOLID_SERVER|PSS)_/.test(name) && !(name in FIXED))
      passthrough[name] = value;
  }
  return { bin, args: args as string[], readyPath, startTimeoutMs, passthrough };
}

async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return address.port;
}

/** A started server process. `stop` sends SIGTERM and resolves once the process has gone. */
export interface SparqLwsProcess {
  base: string;
  stop(): Promise<void>;
}

/**
 * Start the binary on a loopback port over `dataDir` and wait for its readiness route.
 * The child gets only PATH/HOME/TMPDIR, the lane's fixed variables, the listening address and
 * the caller's SOLID_SERVER_/PSS_ variables: no credential in this process's environment leaks.
 */
export async function launchSparqLws(
  config: SparqLwsConfig,
  { dataDir, port }: { dataDir: string; port: number },
): Promise<SparqLwsProcess> {
  // A missing or non-executable binary is a configuration error, never a silent skip.
  await access(config.bin, constants.X_OK);
  assert((await stat(config.bin)).isFile(), "SPARQ_LWS_BIN must be a file");
  const base = `http://127.0.0.1:${port}/`;
  const inherited: Record<string, string> = {};
  for (const name of ["PATH", "HOME", "TMPDIR"]) {
    const value = process.env[name];
    if (value !== undefined) inherited[name] = value;
  }
  const child: ChildProcess = spawn(config.bin, config.args, {
    stdio: "ignore",
    env: {
      ...inherited,
      SOLID_SERVER_DATA_DIR: dataDir,
      SOLID_SERVER_BASE_URL: base,
      PORT: String(port),
      ...config.passthrough,
      ...FIXED,
    },
  });
  let exited = false;
  const gone = new Promise<void>((resolve) => {
    child.once("exit", () => {
      exited = true;
      resolve();
    });
    child.once("error", () => {
      exited = true;
      resolve();
    });
  });
  const stop = async () => {
    if (!exited) {
      child.kill("SIGTERM");
      const forced = setTimeout(() => child.kill("SIGKILL"), 10_000);
      await gone;
      clearTimeout(forced);
    }
  };
  const deadline = Date.now() + config.startTimeoutMs;
  while (true) {
    if (exited) throw new Error("sparq-lws exited before becoming ready");
    try {
      const response = await fetch(new URL(config.readyPath, base), {
        redirect: "error",
        signal: AbortSignal.timeout(1000),
      });
      await response.body?.cancel();
      if (response.ok) return { base, stop };
    } catch {
      /* Not listening yet. */
    }
    if (Date.now() >= deadline) {
      await stop();
      throw new Error("sparq-lws did not become ready");
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** Serve a CID document for a fresh ES256 key: the self-issued subject the LWS AS verifies. */
async function cidIdentity() {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  const port = await freePort();
  const documentUrl = `http://127.0.0.1:${port}/agent`;
  const keyId = `${documentUrl}#key-1`;
  const document = JSON.stringify({
    "@context": ["https://www.w3.org/ns/cid/v1"],
    id: documentUrl,
    verificationMethod: [{ id: keyId, type: "JsonWebKey", controller: documentUrl, publicKeyJwk }],
    authentication: [keyId],
  });
  const server = createHttpServer((request, response) => {
    request.resume();
    if (request.url !== "/agent") {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, { "Content-Type": "application/cid" }).end(document);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    documentUrl,
    keyId,
    privateKey: keys.privateKey,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

/**
 * Native sparq-lws-core in LWS mode (ADR-009 D2). It runs only when `$SPARQ_LWS_BIN` names a
 * prebuilt binary; otherwise the report says `target-unavailable:SPARQ_LWS_BIN`.
 */
export const sparqLwsTarget: ConformanceTarget = {
  name: "sparq-lws",
  async start() {
    const config = sparqLwsConfig(process.env);
    const dataDir = await mkdtemp(join(tmpdir(), "storage-conformance-sparq-lws-"));
    const port = await freePort();
    let server: SparqLwsProcess | undefined;
    let identity: Awaited<ReturnType<typeof cidIdentity>> | undefined;
    const stop = async () => {
      try {
        await server?.stop();
      } finally {
        try {
          await identity?.stop();
        } finally {
          await rm(dataDir, { recursive: true, force: true });
        }
      }
    };
    try {
      server = await launchSparqLws(config, { dataDir, port });
      identity = await cidIdentity();
      const root = process.env.SPARQ_LWS_ROOT
        ? new URL(process.env.SPARQ_LWS_ROOT, server.base).href
        : server.base;
      const auth = await forCid({
        documentUrl: identity.documentUrl,
        keyId: identity.keyId,
        privateKey: identity.privateKey,
        boundary: [root],
        allowInsecureLoopback: true,
      });
      const { storage } = await createPodClient({
        fetch: auth.fetch,
        storage: root,
        capabilities: createMemoryCache(),
      });
      return {
        root,
        webId: identity.documentUrl,
        fetch: auth.fetch,
        storage,
        allowInsecureLoopback: true,
        serviceEndpoints: {
          trash: `${root}.trash/`,
          versioning: `${root}.versions/?resource={resource}`,
        },
        claims: { protocol: "lws" },
        async authFetchFor(webId) {
          assert.equal(webId, identity?.documentUrl, "sparq-lws has one self-issued identity");
          return auth.fetch;
        },
        async restart() {
          await server?.stop();
          server = await launchSparqLws(config, { dataDir, port });
        },
        stop,
      };
    } catch (error) {
      await stop();
      throw error;
    }
  },
};
