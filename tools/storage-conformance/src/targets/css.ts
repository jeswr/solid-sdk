// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Claude Opus 5.6
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  forClientCredentials,
  type KvStore,
  type PodAuth,
  restoreClientCredentials,
} from "@jeswr/pod-auth/node";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient, StorageError } from "@jeswr/storage-client";
import type { AppRunnerInput } from "@solid/community-server";
import { recordingSession } from "../recording.js";
import type { ConformanceTarget } from "../types.js";

// The pinned dependency graph is process-wide; accounts, credentials and data are per start.
let moduleStatePromise: ReturnType<typeof moduleState> | undefined;

/** Components.js otherwise scans ancestor node_modules and mixes CSS 7/8 in this workspace. */
async function moduleState(): Promise<
  NonNullable<NonNullable<AppRunnerInput["loaderProperties"]>["moduleState"]>
> {
  const require = createRequire(import.meta.url);
  const cssPackage = require.resolve("@solid/community-server/package.json");
  const cssPath = dirname(cssPackage);
  // Use the pinned server's own loader and dependency graph, with no ancestor traversal.
  const { ModuleStateBuilder } = createRequire(cssPackage)("componentsjs");
  const builder = new ModuleStateBuilder();
  const roots = new Set<string>([cssPath]);
  const paths = new Set<string>();
  let pending = [cssPath];
  const enqueueVirtualRoot = (path: string) => {
    const virtual = /^(.*\/node_modules\/\.pnpm\/[^/]+)\/node_modules\//.exec(path);
    if (virtual?.[1] && !roots.has(virtual[1])) {
      roots.add(virtual[1]);
      pending.push(virtual[1]);
    }
  };
  enqueueVirtualRoot(cssPath);
  while (pending.length > 0) {
    // Scan only newly discovered roots, retaining the complete pinned dependency closure.
    const found: string[] = await builder.buildNodeModulePaths(pending);
    pending = [];
    for (const path of found) {
      paths.add(path);
      roots.add(path);
      enqueueVirtualRoot(path);
    }
  }
  const nodeModulePaths = [...paths];
  const nodeModuleImportPaths = [...roots];
  const packageJsons = await builder.buildPackageJsons(nodeModulePaths);
  await builder.preprocessPackageJsons(packageJsons);
  return {
    mainModulePath: cssPath,
    nodeModuleImportPaths,
    nodeModulePaths,
    packageJsons,
    componentModules: await builder.buildComponentModules(packageJsons),
    contexts: await builder.buildComponentContexts(packageJsons),
    importPaths: await builder.buildComponentImportPaths(packageJsons),
  };
}

export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  assert(address && typeof address !== "string");
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
}

/** Seed one isolated account per target start (one start per conformance test file). */
export async function seedCssAccount(base: string, transport: typeof fetch = fetch) {
  let cookie = "";
  const json = async (path: string, body?: unknown): Promise<Record<string, unknown>> => {
    const url = new URL(path, base);
    assert.equal(url.origin, new URL(base).origin, "Foreign account control");
    assert(!url.username && !url.password, "Credential-bearing account control");
    const response = await transport(url, {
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
    // Never include account API response bodies (credentials) in errors or reports.
    assert(response.ok, "CSS account operation failed");
    try {
      return (await response.json()) as Record<string, unknown>;
    } catch {
      throw new Error("Invalid CSS account response");
    }
  };
  const name = `conformance-${randomUUID()}`;
  const root = new URL(`${name}/`, base).href;
  const webId = `${root}profile/card#me`;
  await json(".account/account/", {});
  const { controls } = await json(".account/");
  const control = controls as {
    password: { create: string };
    account: { pod: string; clientCredentials: string };
  };
  const login = { email: `${name}@example.com`, password: randomUUID() };
  await json(control.password.create, login);
  await json(control.account.pod, { name });
  const credentials = await json(control.account.clientCredentials, { name: "conformance", webId });
  assert(
    typeof credentials.id === "string" && typeof credentials.secret === "string",
    "Missing client credentials",
  );
  return { root, webId, clientId: credentials.id, clientSecret: credentials.secret, ...login };
}

/**
 * File-backed CSS in this process, a free loopback port and disposable data directory.
 * `config` selects the server's access-control configuration; the default is WAC. The ACP
 * variant (`@css:config/file-acp.json`) keeps CSS's own owner-only ACP defaults and has no
 * WAC root ACL to seed. `rootAcr` is what the server's operator put in the access document of the
 * folder above every pod (Turtle, relative to the server's root); by default there is none.
 */
export function createCssTarget(
  name: string,
  config: string,
  options: { acp?: boolean; rootAcr?: string } = {},
): ConformanceTarget {
  return {
    name,
    async start() {
      // Keep the slow Components.js module graph out of memory-only runs.
      const { AppRunner } = await import("@solid/community-server");
      const directory = await mkdtemp(join(tmpdir(), "storage-conformance-css-"));
      let app: Awaited<ReturnType<InstanceType<typeof AppRunner>["create"]>> | undefined;
      let auth: PodAuth | undefined;
      // Sessions opened by the AUTH/ACCESS facilities; logout is idempotent.
      const extra = new Set<PodAuth>();
      let stopping: Promise<void> | undefined;
      const stop = () => {
        stopping ??= (async () => {
          try {
            for (const session of extra) await session.logout().catch(() => undefined);
            await auth?.logout();
          } finally {
            try {
              await app?.stop();
            } finally {
              await rm(directory, { recursive: true, force: true });
            }
          }
        })();
        return stopping;
      };
      try {
        if (options.rootAcr) await writeFile(join(directory, ".acr"), options.rootAcr);
        const port = await freePort();
        const base = `http://localhost:${port}/`;
        moduleStatePromise ??= moduleState();
        app = await new AppRunner().create({
          config,
          loaderProperties: {
            logLevel: "error",
            moduleState: await moduleStatePromise,
          },
          shorthand: { port, baseUrl: base, rootFilePath: directory, loggingLevel: "error" },
        });
        await app.start();
        const { root, webId, clientId, clientSecret } = await seedCssAccount(base);
        // The notification subscription service lives at the server root, outside the pod:
        // the session must be allowed to authenticate to it, and to nothing else there.
        const boundary = [root, `${base}.notifications/`];
        auth = await forClientCredentials({
          // Match CSS's configured issuer exactly; HTTP is confined to this local fixture.
          issuer: base,
          clientId,
          clientSecret,
          boundary,
          allowInsecureLoopback: true,
        });
        // CSS's default root is public. Seed an owner-only root ACL through the SDK;
        // the separately managed public profile remains available for WebID verification.
        const seed = await createPodClient({
          fetch: auth.fetch,
          storage: root,
          capabilities: createMemoryCache(),
        });
        if (!options.acp) {
          const acl = (await seed.storage.head(root)).links.get("acl")?.[0]?.target;
          assert(acl, "CSS root must advertise its ACL");
          const validator = (await seed.storage.head(acl)).etag;
          assert(validator, "Root ACL must have a validator");
          const rules = await parseRdf(
            "@prefix acl: <http://www.w3.org/ns/auth/acl#>. <#owner> a acl:Authorization; acl:agent <profile/card#me>; acl:accessTo <./>; acl:default <./>; acl:mode acl:Read, acl:Write, acl:Append, acl:Control.",
            "text/turtle",
            { baseIRI: root },
          );
          await seed.storage.writeRdf(acl, rules, { ifMatch: validator });
          const anonymous = await fetch(root, { redirect: "error" });
          await anonymous.body?.cancel();
          assert([401, 403].includes(anonymous.status), "CSS fixture root must be private");
        }
        // The owner's persisted session: written by `login`, read by `restore`.
        const stored = new Map<string, unknown>();
        const sessionStore = {
          getItem: async (key: string) => stored.get(key) ?? null,
          setItem: async (key: string, value: unknown) => {
            stored.set(key, value);
          },
          removeItem: async (key: string) => {
            stored.delete(key);
          },
        } as KvStore;
        const clientCredentials = async (
          credentials: { clientId: string; clientSecret: string },
          transport?: typeof fetch,
          persist = false,
        ) => {
          const opened = await forClientCredentials({
            issuer: base,
            ...credentials,
            boundary,
            allowInsecureLoopback: true,
            ...(transport ? { fetch: transport } : {}),
            ...(persist ? { sessionStore } : {}),
          });
          extra.add(opened);
          return opened;
        };
        const ownerSession = async (transport: typeof fetch) => {
          const opened = await clientCredentials({ clientId, clientSecret }, transport, true);
          const account = await opened.identity();
          assert(account, "A client-credentials login must establish an identity");
          return {
            // The account-bound handle expires on logout; plain `fetch` would sign in again.
            fetch: opened.fetchFor(account),
            async logout() {
              extra.delete(opened);
              await opened.logout();
            },
          };
        };
        // Never a second login: `restoreClientCredentials` makes no token request.
        const restoredSession = async (transport: typeof fetch) => {
          const opened = await restoreClientCredentials({
            issuer: base,
            clientId,
            clientSecret,
            boundary,
            allowInsecureLoopback: true,
            fetch: transport,
            sessionStore,
          });
          assert(opened, "The session persisted by login must restore");
          extra.add(opened);
          const account = await opened.identity();
          assert(account, "A restored session must establish an identity");
          return {
            fetch: opened.fetchFor(account),
            async logout() {
              extra.delete(opened);
              await opened.logout();
            },
          };
        };
        let friend: Promise<{ webId: string; fetch: typeof fetch }> | undefined;
        const session = recordingSession("css", auth.fetch);
        const { storage, description } = await createPodClient({
          fetch: session.fetch,
          storage: root,
          capabilities: createMemoryCache(),
        });
        return {
          root,
          webId,
          storage,
          description,
          ...session,
          claims: {
            protocol: "solid",
            // CSS OPTIONS omits Link; the probe's HEAD finds rel="acl" and classifies its
            // target (an ACR answers with acp:AccessControlResource, sst-2c9b).
            accessControl: {
              state: "available",
              evidence: "header:Link",
              detail: { model: options.acp ? "acp" : "wac" },
            },
            move: {
              state: "available",
              evidence: "emulated",
              detail: { native: false, containers: true, preservesIdentifier: false },
            },
            trash: { state: "unknown", evidence: "target", detail: {} },
            versioning: { state: "unknown", evidence: "target", detail: {} },
            typeIndex: { state: "available", evidence: "target", detail: { mode: "client" } },
          },
          serviceEndpoints: {
            trash: `${root}.trash/`,
            versioning: `${root}.versions/?resource={resource}`,
            notifications: `${base}.notifications/WebSocketChannel2023/`,
            realtimeCollab: `${root}.sync/tickets`,
          },
          anonymousFetch: (input, init) => fetch(input, init),
          auth: {
            anonymousFetch: (input, init) => fetch(input, init),
            login: ownerSession,
            restore: restoredSession,
            foreignUrl: base,
          },
          secondIdentity() {
            // A second real account on the same server; its own pod is never used.
            friend ??= (async () => {
              const seeded = await seedCssAccount(base);
              const opened = await clientCredentials({
                clientId: seeded.clientId,
                clientSecret: seeded.clientSecret,
              });
              return { webId: seeded.webId, fetch: opened.fetch };
            })();
            return friend;
          },
          async authFetchFor(identity) {
            if (identity === webId) return session.fetch;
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

/** The default WAC configuration. */
export const cssTarget: ConformanceTarget = createCssTarget("css", "@css:config/file.json");

/** CSS in its ACP configuration (opt-in integration use only). */
export const cssAcpTarget: ConformanceTarget = createCssTarget(
  "css-acp",
  "@css:config/file-acp.json",
  {
    acp: true,
  },
);
