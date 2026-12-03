// AUTHORED-BY Claude Fable 5.2
import { chmod, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { forCid } from "@jeswr/pod-auth/node";
import { createPodClient } from "@jeswr/storage-client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { sparqLwsTarget } from "./sparq-lws.js";

// The fake binary is not an LWS server, so sign-in and discovery are replaced here; the
// launcher, the CID document host and the lifecycle are real.
vi.mock("@jeswr/pod-auth/node", () => ({ forCid: vi.fn() }));
vi.mock("@jeswr/storage-client", async (original) => ({
  ...(await original<typeof import("@jeswr/storage-client")>()),
  createPodClient: vi.fn(),
}));

const FAKE = `#!${process.execPath}
const { appendFileSync } = require("node:fs");
appendFileSync(require("node:path").join(process.env.SOLID_SERVER_DATA_DIR, "launches"), "x");
require("node:http").createServer((_, response) => response.end("ok"))
  .listen(Number(process.env.PORT), "127.0.0.1");
`;

let directory: string;
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), "sparq-lws-start-"));
  const bin = join(directory, "fake-sparq-lws");
  await writeFile(bin, FAKE);
  await chmod(bin, 0o755);
  vi.stubEnv("SPARQ_LWS_BIN", bin);
  vi.stubEnv("TMPDIR", directory);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.resetAllMocks();
  await rm(directory, { recursive: true, force: true });
});

test("start signs in with a served CID document, restarts over the same data and cleans up", async () => {
  const authFetch = vi.fn<typeof fetch>();
  const storage = { protocol: "lws" };
  vi.mocked(forCid).mockResolvedValue({ fetch: authFetch } as never);
  vi.mocked(createPodClient).mockResolvedValue({ storage } as never);
  const running = await sparqLwsTarget.start();
  const options = vi.mocked(forCid).mock.calls[0]?.[0];
  expect(options).toMatchObject({ boundary: [running.root], allowInsecureLoopback: true });
  expect(options?.keyId).toBe(`${options?.documentUrl}#key-1`);
  expect(options?.privateKey.extractable).toBe(false);
  // The subject document is really served, with the matching public key and no private part.
  const served = await fetch(options?.documentUrl as string);
  expect(served.headers.get("content-type")).toBe("application/cid");
  const document = await served.json();
  expect(document).toMatchObject({
    id: options?.documentUrl,
    authentication: [options?.keyId],
    verificationMethod: [{ id: options?.keyId, controller: options?.documentUrl }],
  });
  expect(document.verificationMethod[0].publicKeyJwk).toMatchObject({ kty: "EC", crv: "P-256" });
  expect(document.verificationMethod[0].publicKeyJwk).not.toHaveProperty("d");
  expect((await fetch(new URL("/other", options?.documentUrl))).status).toBe(404);
  expect(running).toMatchObject({
    webId: options?.documentUrl,
    storage,
    fetch: authFetch,
    claims: { protocol: "lws" },
    allowInsecureLoopback: true,
    serviceEndpoints: { trash: `${running.root}.trash/` },
  });
  expect(running.root).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/$/);
  expect(vi.mocked(createPodClient).mock.calls[0]?.[0]).toMatchObject({
    fetch: authFetch,
    storage: running.root,
  });
  expect(await running.authFetchFor(running.webId)).toBe(authFetch);
  await expect(running.authFetchFor("https://identity.example/bob#me")).rejects.toThrow(
    "one self-issued identity",
  );
  const [data] = (await readdir(directory)).filter((name) => name.startsWith("storage-conf"));
  expect(await readFile(join(directory, data as string, "launches"), "utf8")).toBe("x");
  await running.restart?.();
  expect(await readFile(join(directory, data as string, "launches"), "utf8")).toBe("xx");
  expect((await fetch(new URL("/readyz", running.root))).status).toBe(200);
  await running.stop();
  await expect(fetch(new URL("/readyz", running.root))).rejects.toThrow();
  await expect(fetch(options?.documentUrl as string)).rejects.toThrow();
  expect((await readdir(directory)).filter((name) => name.startsWith("storage-conf"))).toEqual([]);
});

test("a configured storage root is resolved against the server", async () => {
  vi.stubEnv("SPARQ_LWS_ROOT", "pods/alice/");
  vi.mocked(forCid).mockResolvedValue({ fetch: vi.fn() } as never);
  vi.mocked(createPodClient).mockResolvedValue({ storage: {} } as never);
  const running = await sparqLwsTarget.start();
  expect(running.root).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/pods\/alice\/$/);
  await running.stop();
});
