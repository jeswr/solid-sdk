// AUTHORED-BY Claude Opus 5.5
import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forCid } from "@jeswr/pod-auth/node";
import { createPodClient } from "@jeswr/storage-client";
import { afterEach, expect, test, vi } from "vitest";
import { memoryTarget } from "./memory.js";
import { SPARQ_LWS_BIN, sparqLwsTarget } from "./sparq-lws.js";

vi.mock("@jeswr/pod-auth/node", () => ({ forCid: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));

const cleanup: string[] = [];
afterEach(async () => {
  vi.resetAllMocks();
  for (const path of cleanup.splice(0)) await rm(path, { recursive: true, force: true });
});

/** Counts its launches in `starts`, so restart() is observable. */
async function fakeBinary() {
  const directory = await mkdtemp(join(tmpdir(), "fake-sparq-lws-start-"));
  cleanup.push(directory);
  const bin = join(directory, "sparq-lws-core");
  const starts = join(directory, "starts");
  await writeFile(starts, "");
  await writeFile(
    bin,
    `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(starts)}, "x");
// The first launch dies as if its port had been taken, so the target must retry.
if (fs.readFileSync(${JSON.stringify(starts)}, "utf8") === "x") process.exit(1);
const [host, port] = process.env.SOLID_SERVER_BIND.split(":");
require("node:http").createServer((req, res) => { res.writeHead(req.url === "/readyz" ? 200 : 404); res.end(); })
  .listen(Number(port), host);
`,
  );
  await chmod(bin, 0o755);
  return { bin, starts };
}

test("CID sessions, a second identity, restart and stop on a ready binary", async () => {
  const { bin, starts } = await fakeBinary();
  const sessions: { documentUrl: string; logout: ReturnType<typeof vi.fn> }[] = [];
  const documents: unknown[] = [];
  vi.mocked(forCid).mockImplementation(async (options) => {
    // The server would dereference the CID document from the loopback host.
    documents.push(await (await fetch(options.documentUrl)).json());
    const session = {
      documentUrl: options.documentUrl,
      fetch: vi.fn<typeof fetch>(async () => new Response("plain")),
      logout: vi.fn(async () => undefined),
      identity: vi.fn(async () => ({ webId: options.documentUrl, issuer: "x" })),
      fetchFor: vi.fn(() => async () => new Response("account")),
    };
    sessions.push(session);
    return session as never;
  });
  const memory = await memoryTarget("lws").start();
  vi.mocked(createPodClient).mockResolvedValue({
    storage: memory.storage,
    features: memory.storage.features,
    description: {} as never,
  });
  const running = await sparqLwsTarget({
    [SPARQ_LWS_BIN]: bin,
    PATH: process.env.PATH,
    SPARQ_LWS_ROOT: "/alice/",
  }).start();
  try {
    expect(running.root).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/alice\/$/);
    expect(running.claims).toEqual({ protocol: "lws" });
    expect(documents[0]).toMatchObject({
      id: running.webId,
      authentication: [`${running.webId}#key`],
    });
    expect(forCid).toHaveBeenCalledWith(
      expect.objectContaining({
        boundary: [running.root, running.root.replace(/alice\/$/, ".lws/")],
        allowInsecureLoopback: true,
      }),
    );
    expect(await (await fetch(`${running.webId.replace(/alice$/, "nobody")}`)).status).toBe(404);
    const login = await running.auth?.login(fetch);
    expect(await (await login?.fetch(running.root))?.text()).toBe("account");
    await login?.logout();
    const bob = await running.secondIdentity?.();
    expect(bob?.webId).toMatch(/\/bob$/);
    expect(await running.authFetchFor(running.webId)).toBe(running.fetch);
    expect(typeof (await running.authFetchFor(bob?.webId as string))).toBe("function");
    await expect(running.authFetchFor("https://x.example/#me")).rejects.toMatchObject({
      code: "unsupported",
    });
    expect(running.auth?.foreignUrl).toMatch(/\/elsewhere$/);
    expect(await (await running.auth?.anonymousFetch(running.webId))?.status).toBe(200);
    expect(await (await running.anonymousFetch(running.webId)).status).toBe(200);
    // forCid keeps no persisted session, so restore is declared unsupported.
    expect(running.auth?.restore).toBeUndefined();
    expect(running.serviceEndpoints?.notifications).toMatch(/\/\.lws\/subscriptions\/$/);
    await running.restart?.();
    // One failed launch (port lost), the ready one, and the restart.
    expect(await readFile(starts, "utf8")).toBe("xxx");
  } finally {
    await running.stop();
  }
  expect(
    sessions.every((session, index) => index === 1 || session.logout.mock.calls.length > 0),
  ).toBe(true);
}, 60_000);

test("a CID login without an identity is refused", async () => {
  const { bin } = await fakeBinary();
  let call = 0;
  vi.mocked(forCid).mockImplementation(async () => {
    call++;
    return {
      fetch: async () => new Response(),
      logout: async () => undefined,
      identity: async () => (call === 1 ? { webId: "x", issuer: "y" } : null),
    } as never;
  });
  const memory = await memoryTarget("lws").start();
  vi.mocked(createPodClient).mockResolvedValue({
    storage: memory.storage,
    features: memory.storage.features,
    description: {} as never,
  });
  const running = await sparqLwsTarget({ [SPARQ_LWS_BIN]: bin, PATH: process.env.PATH }).start();
  try {
    await expect(running.auth?.login(fetch)).rejects.toThrow("identity");
  } finally {
    await running.stop();
  }
}, 60_000);
