// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { constants } from "node:fs";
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

/** Server environment for one disposable LWS instance on loopback (ADR-009 D2). */
export function sparqLwsEnvironment(
  base: string,
  port: number,
  dataDir: string,
  inherited: NodeJS.ProcessEnv,
): NodeJS.ProcessEnv {
  return {
    // Only what a native binary needs to run; never the caller's credentials.
    ...(inherited.PATH === undefined ? {} : { PATH: inherited.PATH }),
    ...(inherited.RUST_LOG === undefined ? {} : { RUST_LOG: inherited.RUST_LOG }),
    SOLID_SERVER_PROTOCOL: "lws",
    PSS_SPARQ_BACKEND: "embedded",
    SOLID_SERVER_ALLOW_LOOPBACK: "1",
    SOLID_SERVER_BASE_URL: base,
    SOLID_SERVER_PORT: String(port),
    PORT: String(port),
    SOLID_SERVER_DATA_DIR: dataDir,
    SOLID_SERVER_SEED_CONFORMANCE: "1",
  };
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
 * `SPARQ_LWS_ROOT` (a path relative to the base URL) selects the storage root, default `/`.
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
      const port = await freePort();
      const base = `http://127.0.0.1:${port}/`;
      const root = new URL(env.SPARQ_LWS_ROOT ?? "/", base).href;
      const dataDir = await mkdtemp(join(tmpdir(), "storage-conformance-sparq-lws-"));
      const serverEnv = sparqLwsEnvironment(base, port, dataDir, env);
      const sessions = new Set<PodAuth>();
      let child: ChildProcess | undefined;
      let host: Awaited<ReturnType<typeof cidHost>> | undefined;
      const launch = async () => {
        child = spawn(bin, [], { env: serverEnv, stdio: "ignore" });
        await waitReady(`${base}readyz`, child);
      };
      const stop = async () => {
        for (const session of sessions) await session.logout().catch(() => undefined);
        try {
          if (child) await terminate(child);
        } finally {
          await host?.close();
          await rm(dataDir, { recursive: true, force: true });
        }
      };
      try {
        await launch();
        host = await cidHost();
        const owner = await cidSubject(`${host.origin}/alice`);
        const friend = await cidSubject(`${host.origin}/bob`);
        host.serve("/alice", owner.document);
        host.serve("/bob", friend.document);
        const login = async (subject: typeof owner, transport?: typeof fetch) => {
          const auth = await forCid({
            documentUrl: subject.documentUrl,
            keyId: subject.keyId,
            privateKey: subject.privateKey,
            boundary: [root],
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
        const { storage } = await createPodClient({
          fetch: session.fetch,
          storage: root,
          capabilities: createMemoryCache(),
        });
        return {
          root,
          webId: owner.documentUrl,
          storage,
          ...session,
          serviceEndpoints: {
            trash: `${root}.trash/`,
            versioning: `${root}.versions/?resource={resource}`,
            notifications: `${root}.notifications/`,
            realtimeCollab: `${root}.sync/`,
            sparql: `${root}sparql`,
          },
          claims: { protocol: "lws" },
          auth: {
            anonymousFetch: (input, init) => fetch(input, init),
            login: handle,
            // A self-issued subject is restored from the persisted key, without interaction.
            restore: handle,
            foreignUrl: `${host.origin}/elsewhere`,
          },
          async secondIdentity() {
            const auth = await login(friend);
            return { webId: friend.documentUrl, fetch: auth.fetch };
          },
          async restart() {
            if (child) await terminate(child);
            await launch();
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
