// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { constants, rmSync } from "node:fs";
import { access, mkdtemp, rm } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";
import { forCid, type PodAuth } from "@jeswr/pod-auth/node";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import { recordingSession } from "../recording.js";
import type { AuthSessionHandle, ConformanceTarget } from "../types.js";
import { freePort } from "./css.js";

/** The environment variable naming a prebuilt `sparq-lws-core` binary (ADR-009 D2). */
export const SPARQ_LWS_BIN = "SPARQ_LWS_BIN";

/** Ports picked by `freePort()` can be taken before the server binds; try this many. */
const LAUNCH_ATTEMPTS = 3;

/**
 * Server environment for one disposable LWS instance on loopback (ADR-009 D2).
 *
 * Variable names follow the `solid-lws-server` skill shipped with `@sparq-org/sparq` 0.1.5.
 * Assumptions not yet checked against a real binary (no Rust toolchain here):
 * - `SOLID_SERVER_BIND=127.0.0.1:<port>` pins the listening interface to loopback, so the
 *   seeded pod and the loopback-fetching verifier are never reachable from the network.
 * - `SOLID_SERVER_TRUSTED_ISSUER` is required at boot (specs/platform/DESIGN.md: the LWS image
 *   is fail-closed). LWS mode authenticates CID subjects through its own authorization server,
 *   so the trusted issuer is the server's own origin; no external issuer is involved.
 * - `SOLID_SERVER_LWS_OWNER` names the owner's CID document, the only agent that may issue
 *   grants. `SOLID_SERVER_LWS_ALLOW_INSECURE_FETCH=1` lets the server read that document over
 *   loopback HTTP. Keys and the embedded graph live in `dataDir`, so tokens and RDF survive a
 *   restart (resource bodies may not: the native blob backend is in memory).
 */
export function sparqLwsEnvironment(
  base: string,
  port: number,
  dataDir: string,
  owner: string,
  inherited: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return {
    // Only what a native binary needs to run; never the caller's credentials.
    ...(inherited.PATH === undefined ? {} : { PATH: inherited.PATH }),
    ...(inherited.RUST_LOG === undefined ? {} : { RUST_LOG: inherited.RUST_LOG }),
    SOLID_SERVER_PROTOCOL: "lws",
    PSS_SPARQ_BACKEND: "embedded",
    SOLID_SERVER_BIND: `127.0.0.1:${port}`,
    SOLID_SERVER_BASE_URL: base,
    SOLID_SERVER_TRUSTED_ISSUER: new URL(base).origin,
    SOLID_SERVER_SPARQ_DIR: join(dataDir, "graph"),
    SOLID_SERVER_LWS_OWNER: owner,
    SOLID_SERVER_LWS_ALLOW_INSECURE_FETCH: "1",
    SOLID_SERVER_LWS_AS_KEY_FILE: join(dataDir, "as-key.json"),
    SOLID_SERVER_LWS_NOTIFY_KEY_FILE: join(dataDir, "notify-key.json"),
  };
}

/** `SPARQ_LWS_ROOT` must be a path on the spawned server, never another origin. */
export function storageRoot(base: string, configured: string | undefined): string {
  const value = configured ?? "/";
  assert(value.startsWith("/") && !value.startsWith("//"), "SPARQ_LWS_ROOT must be a path");
  const root = new URL(value, base);
  assert.equal(root.origin, new URL(base).origin, "SPARQ_LWS_ROOT must stay on the server");
  return root.href;
}

/**
 * Kill `child` if this process exits or is interrupted first, and remove `dataDir`.
 * Returns the function that removes the hooks once the target stops normally.
 */
export function cleanupOnExit(
  child: () => ChildProcess | undefined,
  dataDir: string,
  host: Pick<NodeJS.Process, "on" | "off" | "kill" | "pid"> = process,
): () => void {
  const cleanup = () => {
    const running = child();
    if (running && running.exitCode === null && running.signalCode === null)
      running.kill("SIGKILL");
    rmSync(dataDir, { recursive: true, force: true });
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  const onSignal = (signal: NodeJS.Signals) => {
    cleanup();
    remove();
    // Re-raise with the default action, so the interrupt still ends this process.
    host.kill(host.pid, signal);
  };
  const remove = () => {
    host.off("exit", cleanup);
    for (const signal of signals) host.off(signal, onSignal);
  };
  host.on("exit", cleanup);
  for (const signal of signals) host.on(signal, onSignal);
  return remove;
}

/** Poll the ungated readiness endpoint until 200, the process exits, or the deadline passes. */
export async function waitReady(
  url: string,
  child: Pick<ChildProcess, "exitCode" | "signalCode">,
  { timeoutMs = 30_000, intervalMs = 100, transport = fetch } = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error("sparq-lws exited before becoming ready");
    try {
      const response = await transport(url, { redirect: "manual" });
      await response.body?.cancel();
      if (response.status === 200) return;
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error("sparq-lws did not become ready");
}

/** Terminate the process and wait for its exit; escalate to SIGKILL after `graceMs`. */
export async function terminate(child: ChildProcess, graceMs = 5_000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  const timer = setTimeout(() => child.kill("SIGKILL"), graceMs);
  try {
    await exited;
  } finally {
    clearTimeout(timer);
  }
}

/** One self-issued CID subject: an ES256 key and its controller document. */
async function cidSubject(documentUrl: string) {
  const keys = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const keyId = `${documentUrl}#key`;
  const publicKeyJwk = await crypto.subtle.exportKey("jwk", keys.publicKey);
  return {
    documentUrl,
    keyId,
    privateKey: keys.privateKey,
    document: {
      "@context": ["https://www.w3.org/ns/cid/v1"],
      id: documentUrl,
      verificationMethod: [
        { id: keyId, type: "JsonWebKey", controller: documentUrl, publicKeyJwk },
      ],
      authentication: [keyId],
    },
  };
}

/** Serve CID documents on loopback, so the server can verify self-issued subject tokens. */
async function cidHost(): Promise<{
  origin: string;
  serve(path: string, doc: unknown): void;
  close(): Promise<void>;
}> {
  const documents = new Map<string, string>();
  const server: Server = createServer((request, response) => {
    const body = documents.get(request.url ?? "");
    response.writeHead(body ? 200 : 404, { "Content-Type": "application/cid+json" });
    response.end(body);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  return {
    origin: `http://127.0.0.1:${address.port}`,
    serve(path, doc) {
      documents.set(path, JSON.stringify(doc));
    },
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}

/**
 * The native sparq LWS server (`$SPARQ_LWS_BIN`, built with `cargo build -p sparq-lws-core`).
 * Without the variable the target is unavailable and reports a clean skip; nothing is built or
 * downloaded. Authentication is the server's built-in AS with CID self-issued subject tokens.
 * `SPARQ_LWS_ROOT` (an absolute path on the server, never a URL) selects the storage root,
 * default `/`.
 */
export function sparqLwsTarget(env: NodeJS.ProcessEnv = process.env): ConformanceTarget {
  return {
    name: "sparq-lws",
    unavailable() {
      return env[SPARQ_LWS_BIN] ? null : `target-unavailable:${SPARQ_LWS_BIN}`;
    },
    async start() {
      const bin = env[SPARQ_LWS_BIN];
      assert(bin && isAbsolute(bin), "SPARQ_LWS_BIN must be an absolute path");
      await access(bin, constants.X_OK);
      const dataDir = await mkdtemp(join(tmpdir(), "storage-conformance-sparq-lws-"));
      const sessions = new Set<PodAuth>();
      let child: ChildProcess | undefined;
      let host: Awaited<ReturnType<typeof cidHost>> | undefined;
      let port = 0;
      let base = "";
      let root = "";
      const removeHooks = cleanupOnExit(() => child, dataDir);
      const launch = async (owner: string) => {
        child = spawn(bin, [], {
          env: sparqLwsEnvironment(base, port, dataDir, owner, env),
          stdio: "ignore",
        });
        await waitReady(`${base}readyz`, child);
      };
      const stop = async () => {
        for (const session of sessions) await session.logout().catch(() => undefined);
        try {
          if (child) await terminate(child);
        } finally {
          try {
            await host?.close();
          } finally {
            removeHooks();
            await rm(dataDir, { recursive: true, force: true });
          }
        }
      };
      try {
        // The CID host comes first: the server is configured with the owner's document URL.
        host = await cidHost();
        const owner = await cidSubject(`${host.origin}/alice`);
        const friend = await cidSubject(`${host.origin}/bob`);
        host.serve("/alice", owner.document);
        host.serve("/bob", friend.document);
        // freePort() can lose its port before the server binds it: retry on a fresh one.
        for (let attempt = 1; ; attempt++) {
          port = await freePort();
          base = `http://127.0.0.1:${port}/`;
          try {
            await launch(owner.documentUrl);
            break;
          } catch (error) {
            if (child) await terminate(child);
            if (attempt >= LAUNCH_ATTEMPTS) throw error;
          }
        }
        root = storageRoot(base, env.SPARQ_LWS_ROOT);
        // Grants, access requests and subscriptions live under the server's `/.lws/` services.
        const boundary = [root, `${base}.lws/`];
        const login = async (subject: typeof owner, transport?: typeof fetch) => {
          const auth = await forCid({
            documentUrl: subject.documentUrl,
            keyId: subject.keyId,
            privateKey: subject.privateKey,
            boundary,
            allowInsecureLoopback: true,
            ...(transport ? { fetch: transport } : {}),
          });
          sessions.add(auth);
          return auth;
        };
        const handle = async (transport: typeof fetch): Promise<AuthSessionHandle> => {
          const auth = await login(owner, transport);
          const account = await auth.identity();
          assert(account, "A CID login must establish an identity");
          return {
            // The account-bound handle expires on logout; plain `fetch` would sign in again.
            fetch: auth.fetchFor(account),
            async logout() {
              sessions.delete(auth);
              await auth.logout();
            },
          };
        };
        const ownerAuth = await login(owner);
        const session = recordingSession("sparq-lws", ownerAuth.fetch);
        const { storage, description } = await createPodClient({
          fetch: session.fetch,
          storage: root,
          capabilities: createMemoryCache(),
        });
        return {
          root,
          webId: owner.documentUrl,
          storage,
          description,
          ...session,
          serviceEndpoints: {
            trash: `${root}.trash/`,
            versioning: `${root}.versions/?resource={resource}`,
            // LWS mode serves webhook subscriptions only (sparq-lws-core, `/.lws/subscriptions/`).
            notifications: `${base}.lws/subscriptions/`,
            realtimeCollab: `${root}.sync/tickets`,
            sparql: `${root}sparql`,
          },
          claims: { protocol: "lws" },
          anonymousFetch: (input, init) => fetch(input, init),
          auth: {
            anonymousFetch: (input, init) => fetch(input, init),
            login: handle,
            // No `restore`: forCid holds its access token in memory only, and signing a fresh
            // subject token is a new login, not a restored session (sdk-gap:session-restore).
            foreignUrl: `${host.origin}/elsewhere`,
          },
          async secondIdentity() {
            const auth = await login(friend);
            return { webId: friend.documentUrl, fetch: auth.fetch };
          },
          async restart() {
            // Same port, so `root` and every session's boundary stay valid.
            if (child) await terminate(child);
            await launch(owner.documentUrl);
          },
          async authFetchFor(identity) {
            if (identity === owner.documentUrl) return session.fetch;
            if (identity === friend.documentUrl) return (await login(friend)).fetch;
            throw new StorageError("unsupported", { method: "AUTH", url: root });
          },
          stop,
        };
      } catch (error) {
        await stop();
        throw error;
      }
    },
  };
}
