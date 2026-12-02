// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { createHash } from "node:crypto";
import * as fsPromises from "node:fs/promises";
import { mkdtemp, rm, truncate, writeFile } from "node:fs/promises";
import { get } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stderr as nodeStderr, stdout as nodeStdout } from "node:process";
import { ownerPolicy, writeWac } from "@jeswr/pod-access";
import * as podAuth from "@jeswr/pod-auth/node";
import { HEALTH } from "@jeswr/solid-health";
import { AclResource, Agent } from "@solid/object";
import { strToU8, zipSync } from "fflate";
import { DataFactory } from "n3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HSBC, MONZO } from "../bank-statements/fixtures.js";
import { PrivateDestinationError } from "../core/errors.js";
import * as importRunner from "../core/import-runner.js";
import { TOKEN_REQUEST_TIMEOUT_MS } from "../core/oauth.js";
import { createFetchPodWriter } from "../core/pod-writer.js";
import {
  createMemoryPod,
  fixtureFetch,
  TEST_POD_ROOT,
  TEST_PROFILE_DOC,
  TEST_WEBID,
} from "../core/testing.js";
import type { ConnectorState } from "../core/types.js";
import { googleTakeoutFileAdapter } from "../google-takeout/file-adapter.js";
import { writeResource } from "../pod/resource.js";
import { ProfileTypeIndexAnchor, TypeIndexDataset } from "../pod/type-index.js";
import * as registryModule from "../registry.js";
import { spotifyAdapter } from "../spotify/adapter.js";
import { ConnectorTokenVault, importVaultKey } from "../vault.js";
import { createWhoopAdapter, whoopAdapter } from "../whoop/adapter.js";
import { createWhoopFileAdapter, whoopFileAdapter } from "../whoop/file-adapter.js";
import { CYCLE } from "../whoop/fixtures.js";
import { type CliOptions, EXIT_CODES, importFile, parseImportArgs, runCli } from "./cli.js";
import type { NodeConfig } from "./config.js";
import * as loopback from "./loopback.js";
import { createClientCredentialsFetch } from "./pod-auth.js";
import { connectorState, createStateStore } from "./state.js";
import { FileVaultStore } from "./vault-store.js";

const config: NodeConfig = {
  podRoot: TEST_POD_ROOT,
  webId: TEST_WEBID,
  profileDocumentUrl: TEST_PROFILE_DOC,
  oidcIssuer: "https://issuer.test/",
  clientId: "synthetic-client",
  clientSecret: "synthetic-secret",
  connectors: {},
};
const state: ConnectorState = {
  connectedAt: "2026-10-25T00:00:00.000Z",
  lastSync: "2026-10-25T01:00:00.000Z",
  cursor: "synthetic-cursor",
  lastOutcome: "success",
  counts: { documents: 1, items: 2, skipped: 0 },
};
const tokenUrl = "https://issuer.test/token";
vi.mock("node:fs/promises", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:fs/promises")>()),
}));
const dirs: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function configPath() {
  const dir = await mkdtemp(join(tmpdir(), "con03-cli-"));
  dirs.push(dir);
  const path = join(dir, "config.json");
  await writeFile(path, JSON.stringify(config), { mode: 0o600 });
  return path;
}
function fixturePod() {
  const pod = createMemoryPod();
  const requests: { url: string; method: string; headers: Headers; body: unknown }[] = [];
  const raw: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const method = init?.method ?? "GET";
    requests.push({ url, method, headers: new Headers(init?.headers), body: init?.body });
    const response = await pod.fetch(input, {
      ...init,
      body: init?.body instanceof Uint8Array ? new TextDecoder().decode(init.body) : init?.body,
    });
    if (method === "HEAD" && url.endsWith("/state.json"))
      response.headers.set("link", `<${url}.acl>; rel="acl"`);
    return response;
  };
  const transport: typeof fetch = async (input, init) => {
    const url = String(input);
    expect(init?.redirect).toBe("manual");
    if (url.endsWith("/.well-known/openid-configuration"))
      return Response.json({ issuer: config.oidcIssuer, token_endpoint: tokenUrl });
    if (url === tokenUrl) {
      const headers = new Headers(init?.headers);
      const basic = Buffer.from(
        (headers.get("authorization") as string).slice(6),
        "base64",
      ).toString();
      expect(basic.split(":").map(decodeURIComponent)).toEqual([
        "synthetic-client",
        "synthetic-secret",
      ]);
      expect(new URLSearchParams(String(init?.body)).get("grant_type")).toBe("client_credentials");
      expect(
        JSON.parse(
          Buffer.from(
            (headers.get("dpop") as string).split(".")[1] as string,
            "base64url",
          ).toString(),
        ).ath,
      ).toBeUndefined();
      return Response.json({
        access_token: "synthetic-pod-token",
        token_type: "DPoP",
        expires_in: 300,
      });
    }
    expect(new Headers(init?.headers).get("authorization")).toBe("DPoP synthetic-pod-token");
    return raw(input, init);
  };
  return { pod, raw, transport, requests };
}
function store(fetch: typeof globalThis.fetch, id = "spotify") {
  return createStateStore({ ...config, adapterId: id, fetch });
}
const privateDestinationChecks = {
  verifyPrivateDestination: async () => true,
  confirmPrivateWrite: async () => true,
}; // The CLI tests use an isolated fixture Pod.

describe("owner-only checkpoint", () => {
  it("finds an ACL relation after other parameters and ignores unrelated or absent rels", async () => {
    const { raw } = fixturePod();
    const checkpoint = store(async (input, init) =>
      init?.method === "HEAD"
        ? new Response(null, {
            status: 404,
            headers: {
              link: `<other>; type="text/turtle", <type>; rel="describedby", <state.json.acl>; type="text/turtle"; rel=acl`,
            },
          })
        : raw(input, init),
    );
    expect(await checkpoint.read()).toBeUndefined();
    await checkpoint.write(state);
  });
  it("installs an owner ACL first, projects JSON fields, and conditionally creates/updates state", async () => {
    const { pod, raw, requests } = fixturePod();
    const checkpoint = store(raw);
    await expect(checkpoint.write(state)).rejects.toMatchObject({ kind: "import" });
    expect(await checkpoint.read()).toBeUndefined();
    await checkpoint.write({
      ...state,
      accessToken: "must-not-save",
      error: "must-not-save",
    } as ConnectorState);
    expect(requests.map((r) => r.method)).toEqual(["HEAD", "PUT", "GET", "PUT"]);
    expect(requests.at(-1)?.headers.get("if-none-match")).toBe("*");
    expect(pod.get(checkpoint.url)).not.toContain("must-not-save");
    const rules = [
      ...new AclResource(pod.dataset(`${checkpoint.url}.acl`), DataFactory).authorizations,
    ];
    expect(rules).toHaveLength(1);
    expect([...rules[0]!.agent]).toEqual([TEST_WEBID]);
    expect([...rules[0]!.agentClass]).toEqual([]);
    expect(rules[0]!.default).toBeUndefined();
    expect(rules[0]!.accessTo).toBe(checkpoint.url);
    expect(rules[0]!.canRead && rules[0]!.canWrite && rules[0]!.canReadWriteAcl).toBe(true);
    expect(await checkpoint.read()).toEqual(state);
    await checkpoint.write({ ...state, lastOutcome: "error" });
    expect(requests.at(-1)?.headers.get("if-match")).toBe('"v1"');
    await expect(checkpoint.write(state)).rejects.toMatchObject({ kind: "import" });
  });
  it("rejects concurrent create/update rather than advancing a stale checkpoint", async () => {
    const { raw } = fixturePod();
    const first = store(raw),
      second = store(raw);
    await first.read();
    await second.read();
    await first.write(state);
    await expect(second.write(state)).rejects.toMatchObject({ kind: "import" });
    await first.read();
    await second.read();
    await first.write({ ...state, cursor: "new" });
    await expect(second.write(state)).rejects.toMatchObject({ kind: "import" });
  });
  it.each([
    "declared",
    "streamed",
    "understated",
  ])("cancels an oversized checkpoint while reading (%s)", async (kind) => {
    const { raw } = fixturePod();
    const bytes = new TextEncoder().encode(
      JSON.stringify({ ...state, cursor: "é".repeat(600_000) }),
    );
    const chunks = [bytes.subarray(0, 1024 * 1024), bytes.subarray(1024 * 1024)];
    const cancel = vi.fn();
    const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
      const chunk = chunks.shift();
      if (chunk) controller.enqueue(chunk);
      // Stall after the oversized JSON; the reader must reject without reaching EOF.
    });
    const response = new Response(new ReadableStream({ pull, cancel }, { highWaterMark: 0 }), {
      headers: {
        etag: '"v2"',
        ...(kind === "declared"
          ? { "content-length": String(bytes.byteLength) }
          : kind === "understated"
            ? { "content-length": "1" }
            : {}),
      },
    });
    let oversized = false;
    const checkpoint = store((input, init) =>
      oversized && !init?.method ? Promise.resolve(response) : raw(input, init),
    );
    await checkpoint.read();
    await checkpoint.write(state);
    expect(await checkpoint.read()).toEqual(state);
    oversized = true;
    await expect(checkpoint.read()).rejects.toMatchObject({
      kind: "import",
      message: "Cannot read or protect connector state.",
    });
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(pull).toHaveBeenCalledTimes(kind === "declared" ? 0 : 2);
    await expect(checkpoint.write(state)).rejects.toMatchObject({ kind: "import" });
  }, 1000);
  it("accepts a chunked checkpoint at the byte limit", async () => {
    const { raw } = fixturePod();
    const expected = { ...state, cursor: "synthetic-é" };
    const json = new TextEncoder().encode(JSON.stringify(expected));
    const bytes = new Uint8Array(1024 * 1024).fill(32);
    bytes.set(json);
    const checkpoint = store((input, init) =>
      !init?.method
        ? Promise.resolve(
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(bytes.subarray(0, 100));
                  controller.enqueue(bytes.subarray(100));
                  controller.close();
                },
              }),
              { headers: { etag: '"v1"', "content-length": String(bytes.byteLength) } },
            ),
          )
        : raw(input, init),
    );
    expect(await checkpoint.read()).toEqual(expected);
  });
  it.each([
    "missing-link",
    "foreign-link",
    "root-link",
    "self-link",
    "fragment-link",
    "query-link",
    "duplicate-link",
    "head-error",
    "acl-denied",
    "get-error",
    "no-etag",
    "bad-json",
    "bad-state",
    "large-state",
  ])("fails closed for %s", async (kind) => {
    const { raw, pod } = fixturePod();
    const checkpoint = store(async (input, init) => {
      if (init?.method === "HEAD") {
        if (kind === "head-error") return new Response(null, { status: 403 });
        const target =
          kind === "foreign-link"
            ? "https://other.test/state.acl"
            : kind === "root-link"
              ? TEST_POD_ROOT
              : kind === "self-link"
                ? checkpoint.url
                : kind === "fragment-link"
                  ? `${checkpoint.url}.acl#bad`
                  : kind === "query-link"
                    ? `${checkpoint.url}.acl?bad`
                    : `${checkpoint.url}.acl`;
        return new Response(null, {
          status: 404,
          headers:
            kind === "missing-link"
              ? {}
              : {
                  link: `<${target}>; rel="acl"${kind === "duplicate-link" ? `, <${target}>; rel="acl"` : ""}`,
                },
        });
      }
      if (init?.method === "PUT" && kind === "acl-denied")
        return new Response(null, { status: 403 });
      if (!init?.method) {
        if (kind === "get-error") return new Response(null, { status: 500 });
        return new Response(
          kind === "bad-json"
            ? "invalid"
            : kind === "large-state"
              ? " ".repeat(1024 * 1024 + 1)
              : JSON.stringify(kind === "bad-state" ? {} : state),
          { headers: kind === "no-etag" ? {} : { etag: '"v1"' } },
        );
      }
      return raw(input, init);
    });
    await expect(checkpoint.read()).rejects.toMatchObject({ kind: "import" });
    expect(pod.get(checkpoint.url)).toBeUndefined();
  });
  it("refuses escaping IDs and malformed state fields", () => {
    expect(() => store(vi.fn(), "../escape")).toThrow();
    for (const invalid of [
      null,
      { ...state, connectedAt: "invalid" },
      { ...state, cursor: "" },
      { ...state, lastOutcome: "pending" },
      { ...state, counts: { documents: -1, items: 0, skipped: 0 } },
    ])
      expect(() => connectorState(invalid)).toThrow();
  });
});

describe("Pod client credentials", () => {
  it.each(["discovery", "token"])("caps streamed %s JSON at 1 MiB before parsing", async (kind) => {
    const cancel = vi.fn();
    let pulls = 0;
    const json =
      kind === "discovery"
        ? { issuer: config.oidcIssuer, token_endpoint: tokenUrl }
        : { access_token: "synthetic-token", token_type: "DPoP" };
    const response = new Response(
      new ReadableStream<Uint8Array>(
        {
          pull(controller) {
            if (pulls === 0) controller.enqueue(new TextEncoder().encode(JSON.stringify(json)));
            else if (pulls <= 32) controller.enqueue(new Uint8Array(64 * 1024).fill(32));
            else controller.close();
            pulls++;
          },
          cancel,
        },
        { highWaterMark: 0 },
      ),
      { headers: { "content-length": "1" } },
    );
    const transport = vi.fn(async (_input, init) =>
      kind === "discovery" && init?.method === "POST"
        ? Response.json({ access_token: "synthetic-token", token_type: "DPoP" })
        : response,
    );
    await expect(
      createClientCredentialsFetch(
        { ...config, ...(kind === "token" ? { tokenUrl } : {}) },
        transport,
      ),
    ).rejects.toMatchObject({ kind: "auth", message: "Pod client-credentials login failed." });
    expect(transport).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
    expect(pulls).toBeLessThan(33);
  });
  it("replays immutable binary bodies above the ordinary 16 MiB replay cap", async () => {
    const { transport, requests } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    const body = new Blob([new Uint8Array(16 * 1024 * 1024 + 1)]);
    await expect(
      authenticated(`${TEST_POD_ROOT}integrations/spotify/large.bin`, {
        method: "PUT",
        body,
        headers: { "content-type": "application/octet-stream", "if-none-match": "*" },
      }),
    ).resolves.toMatchObject({ status: 201 });
    const stored = requests.at(-1)?.body as Uint8Array;
    expect(stored.byteLength).toBe(body.size);
  });

  it("replaces caller-supplied credential headers with the configured Pod identity", async () => {
    const { transport, requests } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    await authenticated(`${TEST_POD_ROOT}missing`, {
      headers: { authorization: "Bearer source-secret", dpop: "caller-proof" },
    });
    expect(requests.at(-1)?.headers.get("authorization")).toBe("DPoP synthetic-pod-token");
    expect(requests.at(-1)?.headers.get("dpop")).not.toBe("caller-proof");
  });

  it("refuses the real target of a shadowed Request before Pod I/O", async () => {
    const { transport, requests } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    const request = new Request("https://outside.test/private");
    Object.defineProperty(request, "url", { value: `${TEST_POD_ROOT}allowed` });
    await expect(authenticated(request)).rejects.toThrow();
    expect(requests).toEqual([]);
  });

  it("captures stringifiable inputs once before credentialed Pod I/O", async () => {
    const { transport, requests } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    const target = `${TEST_POD_ROOT}missing`;
    const stringify = vi
      .fn()
      .mockReturnValueOnce(target)
      .mockReturnValue("https://outside.test/private");
    expect((await authenticated({ toString: stringify } as unknown as URL)).status).toBe(404);
    expect(stringify).toHaveBeenCalledOnce();
    expect(requests.map((request) => request.url)).toEqual([target]);
  });

  it.each([
    "https://second.test/alice/",
    "https://pod.test/second/",
  ])("allows only the validated index across storage roots when importing into %s", async (podRoot) => {
    const { pod, transport, requests } = fixturePod();
    const firstWriter = createFetchPodWriter({ ...config, adapterId: "spotify", fetch: pod.fetch });
    const { indexUrl } = await firstWriter.registerType([]);
    const profile = pod.dataset(TEST_PROFILE_DOC);
    new Agent(TEST_WEBID, profile, DataFactory).storageUrls.add(podRoot);
    await writeResource(TEST_PROFILE_DOC, profile, { fetchImpl: pod.fetch });
    const authenticated = await createClientCredentialsFetch({ ...config, podRoot }, transport);
    await expect(authenticated(indexUrl)).rejects.toThrow();
    const port = createFetchPodWriter({
      ...config,
      podRoot,
      adapterId: "spotify",
      fetch: authenticated,
    });
    const container = port.resolve("media/");
    expect(
      await port.registerType([{ forClass: "https://schema.org/MusicRecording", container }]),
    ).toMatchObject({ indexUrl, added: 1 });
    expect(
      new TypeIndexDataset(pod.dataset(indexUrl), DataFactory).locate(
        "https://schema.org/MusicRecording",
      ),
    ).toEqual([{ forClass: "https://schema.org/MusicRecording", instance: undefined, container }]);
    const indexRequests = requests.filter((request) => request.url === indexUrl);
    expect(indexRequests.map((request) => request.method)).toEqual(["GET", "PUT"]);
    expect(indexRequests[1]?.headers.get("if-match")).toBe('"v1"');
    for (const url of [
      TEST_POD_ROOT,
      `${indexUrl}.acl`,
      `${indexUrl}/child`,
      `${indexUrl}?other`,
      `${TEST_POD_ROOT}private.ttl`,
    ])
      await expect(authenticated(url)).rejects.toThrow();
    const path = await configPath();
    await writeFile(path, JSON.stringify({ ...config, podRoot }));
    expect(
      await runCli(["import", "spotify"], {
        configPath: path,
        podTransport: transport,
        sourceAuth: { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) },
        stdout: vi.fn(),
        stderr: vi.fn(),
        ...privateDestinationChecks,
      }),
    ).toBe(0);
    expect(pod.get(`${podRoot}integrations/spotify/state.json`)).toContain(
      '"lastOutcome":"success"',
    );
    const count = requests.length;
    const anchor = new ProfileTypeIndexAnchor(TEST_WEBID, profile, DataFactory);
    anchor.privateIndex = `${TEST_POD_ROOT}settings/replacement.ttl`;
    await writeResource(TEST_PROFILE_DOC, profile, { fetchImpl: pod.fetch });
    await authenticated(TEST_PROFILE_DOC);
    await expect(authenticated(indexUrl)).rejects.toThrow();
    expect(requests).toHaveLength(count + 1);
  });
  it.each([
    "http://pod.test/alice/",
    "http://127.0.0.1:3000/alice/",
    "http://localhost:3000/alice/",
  ])("never grants an HTTP index in advertised storage: %s", async (storageRoot) => {
    const { pod, transport, requests } = fixturePod();
    const indexUrl = `${storageRoot}settings/index.ttl`;
    const profile = pod.dataset(TEST_PROFILE_DOC);
    new Agent(TEST_WEBID, profile, DataFactory).pimStorage.add(storageRoot);
    new ProfileTypeIndexAnchor(TEST_WEBID, profile, DataFactory).privateIndex = indexUrl;
    await writeResource(TEST_PROFILE_DOC, profile, { fetchImpl: pod.fetch });
    const authenticated = await createClientCredentialsFetch(config, transport);
    await expect(authenticated(TEST_PROFILE_DOC)).rejects.toThrow();
    for (const method of ["GET", "PUT"])
      await expect(authenticated(indexUrl, { method })).rejects.toThrow();
    expect(requests.map((request) => request.url)).toEqual([TEST_PROFILE_DOC]);
  });
  it.each([
    "https://outside.test/index.ttl",
    "https://pod.test/alice-sibling/index.ttl",
  ])("never grants a profile-linked index outside advertised storage: %s", async (indexUrl) => {
    const { pod, transport, requests } = fixturePod();
    const profile = pod.dataset(TEST_PROFILE_DOC);
    new ProfileTypeIndexAnchor(TEST_WEBID, profile, DataFactory).privateIndex = indexUrl;
    await writeResource(TEST_PROFILE_DOC, profile, { fetchImpl: pod.fetch });
    const authenticated = await createClientCredentialsFetch(config, transport);
    await expect(authenticated(TEST_PROFILE_DOC)).rejects.toThrow();
    await expect(authenticated(indexUrl)).rejects.toThrow();
    expect(requests.map((request) => request.url)).toEqual([TEST_PROFILE_DOC]);
  });
  it("refuses redirects from a validated cross-storage index", async () => {
    const { pod, transport } = fixturePod();
    const podRoot = "https://second.test/alice/";
    const indexUrl = `${TEST_POD_ROOT}settings/index.ttl`;
    const profile = pod.dataset(TEST_PROFILE_DOC);
    new Agent(TEST_WEBID, profile, DataFactory).storageUrls.add(podRoot);
    new ProfileTypeIndexAnchor(TEST_WEBID, profile, DataFactory).privateIndex = indexUrl;
    await writeResource(TEST_PROFILE_DOC, profile, { fetchImpl: pod.fetch });
    const redirected = vi.fn<typeof fetch>(async (input, init) =>
      String(input) === indexUrl
        ? new Response(null, { status: 302, headers: { location: `${indexUrl}.other` } })
        : transport(input, init),
    );
    const authenticated = await createClientCredentialsFetch({ ...config, podRoot }, redirected);
    const port = createFetchPodWriter({
      ...config,
      podRoot,
      adapterId: "spotify",
      fetch: authenticated,
    });
    await expect(port.registerType([])).rejects.toThrow();
    expect(redirected.mock.calls.filter(([input]) => String(input) === indexUrl)).toHaveLength(1);
    expect(redirected.mock.calls.some(([input]) => String(input) === `${indexUrl}.other`)).toBe(
      false,
    );
  });
  it("refreshes expired tokens in memory through the guarded authorization transport", async () => {
    const { transport } = fixturePod();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetch = vi.fn(transport);
    const authenticated = await createClientCredentialsFetch(config, fetch);
    now += 301_000;
    expect((await authenticated(TEST_PROFILE_DOC)).ok).toBe(true);
    expect(fetch.mock.calls.filter(([input]) => String(input) === tokenUrl)).toHaveLength(2);
  });
  it.each([
    "init",
    "request",
    "override",
    "inherited",
    "hidden",
  ])("refuses an already-aborted PUT signal from %s before resource I/O or refresh", async (kind) => {
    const { transport } = fixturePod();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetch = vi.fn(transport);
    const authenticated = await createClientCredentialsFetch(config, fetch);
    fetch.mockClear();
    now += 301_000;
    const controller = new AbortController();
    const reason = new Error("synthetic-cancellation");
    controller.abort(reason);
    const url = `${TEST_POD_ROOT}integrations/spotify/item.ttl`;
    const input =
      kind === "init"
        ? url
        : new Request(url, {
            method: "PUT",
            body: "synthetic-body",
            ...(kind === "request" ? { signal: controller.signal } : {}),
          });
    await expect(
      authenticated(
        input,
        kind === "request"
          ? undefined
          : kind === "inherited"
            ? Object.create({ signal: controller.signal })
            : kind === "hidden"
              ? Object.defineProperty({}, "signal", { value: controller.signal })
              : {
                  method: "PUT",
                  body: "synthetic-body",
                  signal: controller.signal,
                },
      ),
    ).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("lets init.signal override an aborted Request signal", async () => {
    const { transport } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    const request = new Request(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
      method: "PUT",
      body: "synthetic-body",
      signal: AbortSignal.abort(),
    });
    await expect(
      authenticated(request, { signal: new AbortController().signal }),
    ).resolves.toMatchObject({ status: 201 });
  });
  it.each([
    "inherited",
    "hidden",
  ])("honours %s method, body and headers in client-credentials init", async (kind) => {
    const { transport, requests } = fixturePod();
    const authenticated = await createClientCredentialsFetch(config, transport);
    const url = `${TEST_POD_ROOT}integrations/spotify/item.ttl`;
    const values = { method: "PUT", body: "replacement", headers: { "x-option": "keep" } };
    const init =
      kind === "inherited"
        ? Object.create(values)
        : Object.defineProperties(
            {},
            Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { value }])),
          );
    await expect(authenticated(new Request(url), init)).resolves.toMatchObject({ status: 201 });
    expect(requests.at(-1)).toMatchObject({ url, method: "PUT" });
    expect(requests.at(-1)?.headers.get("x-option")).toBe("keep");
    expect(await new Response(requests.at(-1)?.body as BodyInit).text()).toBe("replacement");
  });
  it.each([
    "init",
    "request",
    "override",
  ])("cancels stalled PUT body buffering with the effective %s signal", async (kind) => {
    const { transport } = fixturePod();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const fetch = vi.fn(transport);
    const authenticated = await createClientCredentialsFetch(config, fetch);
    fetch.mockClear();
    now += 301_000;
    const controller = new AbortController();
    const reason = new Error("synthetic-cancellation");
    const cancel = vi.fn(() =>
      kind === "init"
        ? Promise.reject(new Error("synthetic-cancel-failure"))
        : new Promise<void>(() => {}),
    );
    let ready!: () => void;
    const stalled = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const body = new ReadableStream<Uint8Array>(
      {
        start(stream) {
          stream.enqueue(new TextEncoder().encode("synthetic-prefix"));
        },
        pull() {
          ready();
          return new Promise<void>(() => {});
        },
        cancel,
      },
      { highWaterMark: 0 },
    );
    const url = `${TEST_POD_ROOT}integrations/spotify/item.ttl`;
    const requestInit = {
      method: "PUT",
      body,
      duplex: "half",
      signal: kind === "override" ? AbortSignal.abort() : controller.signal,
    };
    const pending =
      kind === "init"
        ? authenticated(url, requestInit)
        : authenticated(
            new Request(url, requestInit),
            kind === "override" ? { signal: controller.signal } : undefined,
          );
    const rejected = expect(pending).rejects.toBe(reason);
    await stalled;
    controller.abort(reason);
    await rejected;
    expect(cancel).toHaveBeenCalledExactlyOnceWith(reason);
    expect(fetch).not.toHaveBeenCalled();
  }, 1000);
  it("replays a buffered multi-chunk PUT body on a nonce challenge", async () => {
    const { transport } = fixturePod();
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.enqueue(new TextEncoder().encode("synthetic-"));
        stream.enqueue(new TextEncoder().encode("body"));
        stream.close();
      },
      cancel,
    });
    let calls = 0;
    const authenticated = await createClientCredentialsFetch(config, async (input, init) => {
      if (String(input) === tokenUrl || String(input).endsWith("openid-configuration"))
        return transport(input, init);
      expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe("synthetic-body");
      calls++;
      return calls === 1
        ? new Response(null, { status: 401, headers: { "DPoP-Nonce": "synthetic-nonce" } })
        : new Response(null, { status: 201 });
    });
    await expect(
      authenticated(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
        method: "PUT",
        body,
        duplex: "half",
      } as RequestInit),
    ).resolves.toMatchObject({ status: 201 });
    expect(calls).toBe(2);
    expect(cancel).not.toHaveBeenCalled();
    expect(body.locked).toBe(false);
  });
  it("propagates request body read failures before resource I/O or refresh", async () => {
    const { transport } = fixturePod();
    const fetch = vi.fn(transport);
    const authenticated = await createClientCredentialsFetch(config, fetch);
    fetch.mockClear();
    const reason = new Error("synthetic-body-failure");
    const body = new ReadableStream<Uint8Array>({
      start(stream) {
        stream.error(reason);
      },
    });
    await expect(
      authenticated(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
        method: "PUT",
        body,
        duplex: "half",
      } as RequestInit),
    ).rejects.toBe(reason);
    expect(fetch).not.toHaveBeenCalled();
    expect(body.locked).toBe(false);
  });
  it.each([
    "resource",
    "resource-nonce",
    "refresh",
    "refresh-nonce",
  ])("cancels a pending %s request with the caller's signal", async (stage) => {
    const { transport } = fixturePod();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const controller = new AbortController();
    const reason = new Error("synthetic-cancellation");
    let ready!: (signal: AbortSignal | null | undefined) => void;
    const started = new Promise<AbortSignal | null | undefined>((resolve) => {
      ready = resolve;
    });
    let configured = false;
    let resourceCalls = 0,
      refreshCalls = 0;
    const signals: (AbortSignal | null | undefined)[] = [];
    const authenticated = await createClientCredentialsFetch(config, async (input, init) => {
      if (!configured) return transport(input, init);
      signals.push(init?.signal);
      if (String(input) === tokenUrl) {
        refreshCalls++;
        if (stage === "refresh-nonce" && refreshCalls === 1)
          return Response.json(
            { error: "use_dpop_nonce" },
            { status: 400, headers: { "DPoP-Nonce": "synthetic-as-nonce" } },
          );
      } else {
        resourceCalls++;
        expect(init?.method).toBe("PUT");
        expect(new TextDecoder().decode(init?.body as Uint8Array)).toBe("synthetic-body");
        if (stage === "resource-nonce" && resourceCalls === 1)
          return new Response(null, {
            status: 401,
            headers: { "DPoP-Nonce": "synthetic-resource-nonce" },
          });
      }
      ready(init?.signal);
      const signal = init?.signal ?? controller.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal.throwIfAborted();
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    });
    configured = true;
    if (stage.startsWith("refresh")) now += 301_000;
    const pending = authenticated(
      new Request(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
        method: "PUT",
        body: "synthetic-body",
        signal: controller.signal,
      }),
    );
    const rejected = expect(pending).rejects.toBe(reason);
    const signal = await started;
    controller.abort(reason);
    await rejected;
    expect(signal).toBeDefined();
    expect(signals.every((signal) => signal?.aborted && signal.reason === reason)).toBe(true);
    expect(resourceCalls).toBe(
      stage.startsWith("refresh") ? 0 : stage === "resource-nonce" ? 2 : 1,
    );
    expect(refreshCalls).toBe(stage === "refresh-nonce" ? 2 : stage === "refresh" ? 1 : 0);
  });
  it.each(["resource", "refresh"])("stops %s nonce retries after cancellation", async (stage) => {
    const { transport } = fixturePod();
    let now = Date.now();
    vi.spyOn(Date, "now").mockImplementation(() => now);
    const controller = new AbortController();
    const reason = new Error("synthetic-cancellation");
    let configured = false;
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (!configured) return transport(input, init);
      controller.abort(reason);
      return new Response(null, {
        status: stage === "refresh" ? 400 : 401,
        headers: { "DPoP-Nonce": "synthetic-nonce" },
      });
    });
    const authenticated = await createClientCredentialsFetch(config, fetch);
    fetch.mockClear();
    configured = true;
    if (stage === "refresh") now += 301_000;
    await expect(
      authenticated(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
        method: "PUT",
        body: "synthetic-body",
        signal: controller.signal,
      }),
    ).rejects.toBe(reason);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
  it.each([
    "caller",
    "internal",
  ])("composes %s cancellation with an internal transport signal", async (kind) => {
    const { transport } = fixturePod();
    const caller = new AbortController(),
      internal = new AbortController();
    const reason = new Error("synthetic-cancellation");
    let received!: AbortSignal;
    let ready!: () => void;
    const started = new Promise<void>((resolve) => {
      ready = resolve;
    });
    const original = podAuth.forClientCredentials;
    vi.spyOn(podAuth, "forClientCredentials").mockImplementation(async (options) => {
      const auth = await original(options);
      return {
        ...auth,
        fetch: (input, init) =>
          auth.fetch(input, {
            ...init,
            signal: AbortSignal.any([new Request(input, init).signal, internal.signal]),
          }),
      };
    });
    let configured = false;
    const authenticated = await createClientCredentialsFetch(config, async (input, init) => {
      if (!configured) return transport(input, init);
      if (!init?.signal) throw new Error("Missing request signal");
      received = init.signal;
      ready();
      return new Promise<Response>((_resolve, reject) => {
        received.addEventListener("abort", () => reject(received.reason), { once: true });
      });
    });
    configured = true;
    const rejected = expect(
      authenticated(`${TEST_POD_ROOT}integrations/spotify/item.ttl`, {
        signal: caller.signal,
      }),
    ).rejects.toBe(reason);
    await started;
    (kind === "caller" ? caller : internal).abort(reason);
    await rejected;
    expect(received.aborted).toBe(true);
    expect(caller.signal.aborted).toBe(kind === "caller");
    expect(internal.signal.aborted).toBe(kind === "internal");
  });
  it("rejects unsafe explicit endpoints and unexpected auth-library destinations", async () => {
    const fetch = vi.fn();
    await expect(
      createClientCredentialsFetch({ ...config, tokenUrl: "http://issuer.test/token" }, fetch),
    ).rejects.toMatchObject({ kind: "auth" });
    vi.spyOn(podAuth, "forClientCredentials").mockImplementation(async (options) => {
      await options.fetch?.("https://unexpected.test/token");
      throw new Error("unreachable");
    });
    await expect(createClientCredentialsFetch(config, fetch)).rejects.toMatchObject({
      kind: "auth",
    });
    expect(fetch).not.toHaveBeenCalled();
  });
  it("signs fresh ath-bound DPoP proofs, handles AS/resource nonces and keeps credentials in scope", async () => {
    const { raw } = fixturePod();
    const proofs: Record<string, unknown>[] = [];
    let tokenRequests = 0,
      resourceRequests = 0;
    const transport: typeof fetch = async (input, init) => {
      const url = String(input);
      expect(init?.redirect).toBe("manual");
      if (url.endsWith("/.well-known/openid-configuration"))
        return Response.json({ issuer: config.oidcIssuer, token_endpoint: tokenUrl });
      const proof = new Headers(init?.headers).get("dpop") as string;
      const [header, payload, signature] = proof.split(".");
      const jwk = JSON.parse(Buffer.from(header!, "base64url").toString()).jwk;
      const key = await crypto.subtle.importKey(
        "jwk",
        jwk,
        { name: "ECDSA", namedCurve: "P-256" },
        false,
        ["verify"],
      );
      expect(
        await crypto.subtle.verify(
          { name: "ECDSA", hash: "SHA-256" },
          key,
          Buffer.from(signature!, "base64url"),
          Buffer.from(`${header}.${payload}`),
        ),
      ).toBe(true);
      const claims = JSON.parse(Buffer.from(payload!, "base64url").toString());
      proofs.push(claims);
      expect(claims.htm).toBe(init?.method ?? "GET");
      if (url === tokenUrl) {
        tokenRequests++;
        expect(claims.ath).toBeUndefined();
        if (tokenRequests === 1)
          return Response.json(
            { error: "use_dpop_nonce" },
            { status: 400, headers: { "DPoP-Nonce": "as-nonce" } },
          );
        expect(claims.nonce).toBe("as-nonce");
        return Response.json({
          access_token: "synthetic-pod-token",
          token_type: "DPoP",
          expires_in: 300,
        });
      }
      expect(claims.htu).toBe(TEST_PROFILE_DOC);
      expect(claims.ath).toBe(
        createHash("sha256").update("synthetic-pod-token").digest("base64url"),
      );
      resourceRequests++;
      if (resourceRequests === 1)
        return new Response(null, { status: 401, headers: { "DPoP-Nonce": "resource-nonce" } });
      expect(claims.nonce).toBe("resource-nonce");
      return raw(input, init);
    };
    const authenticated = await createClientCredentialsFetch(config, transport);
    expect((await authenticated(TEST_PROFILE_DOC)).status).toBe(200);
    expect(new Set(proofs.map((p) => p.jti)).size).toBe(4);
    await expect(authenticated("https://elsewhere.test/private")).rejects.toThrow();
    await expect(authenticated(`${TEST_POD_ROOT}../other/private`)).rejects.toThrow();
  });
  it.each([
    "issuer-mismatch",
    "discovery-error",
    "http-token",
    "token-redirect",
    "token-error",
    "missing-token",
    "wrong-type",
    "bad-expiry",
  ])("refuses %s with a constant diagnostic", async (kind) => {
    const transport: typeof fetch = vi.fn(async (input) => {
      if (String(input).endsWith("/.well-known/openid-configuration")) {
        if (kind === "discovery-error") return new Response(null, { status: 500 });
        return Response.json({
          issuer: kind === "issuer-mismatch" ? "https://evil.test/" : config.oidcIssuer,
          token_endpoint: kind === "http-token" ? "http://issuer.test/token" : tokenUrl,
        });
      }
      if (kind === "token-redirect")
        return new Response(null, { status: 302, headers: { location: "https://evil.test/" } });
      if (kind === "token-error") return new Response("synthetic-private-error", { status: 401 });
      return Response.json({
        access_token: kind === "missing-token" ? undefined : "synthetic-token",
        token_type: kind === "wrong-type" ? "Bearer" : "DPoP",
        ...(kind === "bad-expiry" ? { expires_in: -1 } : {}),
      });
    });
    await expect(createClientCredentialsFetch(config, transport)).rejects.toMatchObject({
      kind: "auth",
      message: "Pod client-credentials login failed.",
    });
  });
  it("honors an explicit token URL without discovery and refuses resource redirects", async () => {
    const transport = vi.fn(async (input) =>
      String(input) === tokenUrl
        ? Response.json({ access_token: "synthetic-token", token_type: "DPoP" })
        : new Response(null, { status: 302, headers: { location: "https://evil.test/" } }),
    );
    const authenticated = await createClientCredentialsFetch({ ...config, tokenUrl }, transport);
    expect(transport).toHaveBeenCalledTimes(1);
    await expect(authenticated(TEST_PROFILE_DOC)).rejects.toThrow();
    expect(transport).toHaveBeenCalledTimes(2);
  });
});

describe("CLI import", () => {
  it("directs retired Fitbit connections to Google Health before Pod or source login", async () => {
    const transport = vi.fn<typeof fetch>();
    const stderr = vi.fn();
    const openAuthorizationUrl = vi.fn();
    expect(
      await runCli(["import", "fitbit"], {
        configPath: await configPath(),
        podTransport: transport,
        sourceTransport: transport,
        stderr,
        openAuthorizationUrl,
      }),
    ).toBe(EXIT_CODES.config);
    expect(stderr.mock.calls.flat().join(" ")).toContain("Google Health");
    expect(transport).not.toHaveBeenCalled();
    expect(openAuthorizationUrl).not.toHaveBeenCalled();
  });
  it("reports missing Twitch callbackPort as a configuration error before opening the browser", async () => {
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: {
          twitch: { clientId: "synthetic-source", clientSecret: "synthetic-source-secret" },
        },
      }),
    );
    const { transport } = fixturePod();
    const stderr = vi.fn(),
      openAuthorizationUrl = vi.fn(),
      sourceTransport = vi.fn();
    expect(
      await runCli(["import", "twitch"], {
        configPath: path,
        podTransport: transport,
        sourceTransport,
        stdout: vi.fn(),
        stderr,
        openAuthorizationUrl,
      }),
    ).toBe(2);
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining("callbackPort"));
    expect(openAuthorizationUrl).not.toHaveBeenCalled();
    expect(sourceTransport).not.toHaveBeenCalled();
  });
  it.each([
    "deadline",
    "host",
  ])("ends a pending source exchange only at its own timeout after a %s and closes the listener", async (kind) => {
    const { transport } = fixturePod();
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({ ...config, connectors: { spotify: { clientId: "synthetic-client" } } }),
    );
    const controller = new AbortController();
    let exchangeSignal: AbortSignal | undefined;
    let redirect: URL | undefined;
    let started: (() => void) | undefined;
    const exchanging = new Promise<void>((resolve) => {
      started = resolve;
    });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const result = runCli(["import", "spotify"], {
      configPath: path,
      podTransport: transport,
      signal: controller.signal,
      stdout: vi.fn(),
      stderr: vi.fn(),
      sourceTransport: async (_input, init) => {
        const signal = init?.signal;
        if (!signal) throw new Error("Missing exchange signal");
        exchangeSignal = signal;
        return new Promise<Response>((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), {
            once: true,
          });
          started?.();
        });
      },
      async openAuthorizationUrl(url) {
        const auth = new URL(url);
        const callbackUrl = new URL(auth.searchParams.get("redirect_uri") as string);
        redirect = callbackUrl;
        callbackUrl.searchParams.set("state", auth.searchParams.get("state") as string);
        callbackUrl.searchParams.set("code", "synthetic-code");
        await new Promise<void>((resolve, reject) => {
          get(callbackUrl, (response) => {
            response.resume();
            response.on("end", resolve);
          }).on("error", reject);
        });
      },
    });
    try {
      await Promise.race([
        exchanging,
        result.then(() => {
          throw new Error("CLI exited before token exchange");
        }),
      ]);
      if (!exchangeSignal || !redirect) throw new Error("Source exchange never started");
      expect(exchangeSignal.aborted).toBe(false);
      if (kind === "deadline") await vi.advanceTimersByTimeAsync(120_000);
      else {
        // A host abort never cuts off an exchange already sent; its own timeout ends it.
        controller.abort();
        await vi.advanceTimersByTimeAsync(TOKEN_REQUEST_TIMEOUT_MS - 1);
        expect(exchangeSignal.aborted).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
      }
      expect(exchangeSignal.aborted).toBe(true);
      expect(controller.signal.aborted).toBe(kind === "host");
      expect(await result).toBe(kind === "deadline" ? 3 : 130);
      await expect(
        new Promise((resolve, reject) => {
          get(redirect as URL, (response) => {
            response.resume();
            resolve(response.statusCode);
          }).on("error", reject);
        }),
      ).rejects.toThrow();
    } finally {
      controller.abort();
      await result;
    }
  });
  it("uses pristine default transports and displays the loopback authorization URL", async () => {
    const { transport } = fixturePod();
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: { spotify: { clientId: "synthetic-source-client" } },
      }),
    );
    const source = fixtureFetch("spotify", spotifyAdapter.fixtures());
    const controller = new AbortController();
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint)
        return Response.json({ access_token: "synthetic-source-token", token_type: "Bearer" });
      return String(input).startsWith("https://api.spotify.com/")
        ? source(input, init)
        : transport(input, init);
    });
    let opened: Promise<void> | undefined;
    expect(
      await runCli(["import", "spotify"], {
        configPath: path,
        signal: controller.signal,
        stdout: vi.fn(),
        stderr(message) {
          if (!message.startsWith("Open this URL")) return;
          const auth = new URL(message.trim().split("\n")[1] as string);
          const redirect = new URL(auth.searchParams.get("redirect_uri") as string);
          redirect.searchParams.set("state", auth.searchParams.get("state") as string);
          redirect.searchParams.set("code", "synthetic-code");
          opened = new Promise<void>((resolve, reject) => {
            get(redirect, (response) => {
              response.resume();
              response.on("end", resolve);
            }).on("error", reject);
          });
        },
      }),
    ).toBe(0);
    expect(opened).toBeDefined();
    await opened;
  });
  it("uses default output ports and handles unexpected failures without printing them", async () => {
    const output = vi.spyOn(nodeStdout, "write").mockReturnValue(true);
    const errorOutput = vi.spyOn(nodeStderr, "write").mockReturnValue(true);
    expect(await runCli(["--help"])).toBe(0);
    expect(await runCli([])).toBe(2);
    expect(output).toHaveBeenCalled();
    expect(errorOutput).toHaveBeenCalled();
    vi.spyOn(registryModule, "createRegistry").mockImplementation(() => {
      throw new Error("synthetic-private-error");
    });
    expect(await runCli(["import", "spotify"], { configPath: await configPath() })).toBe(1);
    expect(JSON.stringify(errorOutput.mock.calls)).not.toContain("synthetic-private-error");
  });
  it("rejects missing OAuth and missing runner state, including errors before a checkpoint", async () => {
    const actual = registryModule.createRegistry();
    vi.spyOn(registryModule, "createRegistry").mockReturnValue({
      ...actual,
      adapterById: () => ({ ...spotifyAdapter, oauth: undefined }),
    });
    const { transport } = fixturePod();
    const options = {
      configPath: await configPath(),
      podTransport: transport,
      stdout: vi.fn(),
      stderr: vi.fn(),
    };
    expect(await runCli(["import", "spotify"], options)).toBe(3);
    const runner = vi
      .spyOn(importRunner, "runImport")
      .mockRejectedValue(new Error("synthetic-private-error"));
    const sourceAuth = { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) };
    expect(await runCli(["import", "spotify"], { ...options, sourceAuth })).toBe(1);
    runner.mockResolvedValue({
      adapterId: "spotify",
      mode: "live",
      written: [],
      categories: [],
      indexUrl: "",
    });
    expect(await runCli(["import", "spotify"], { ...options, sourceAuth })).toBe(1);
  });
  it("rejects an export that grows after the size check", async () => {
    const path = await configPath();
    const actualOpen = fsPromises.open;
    vi.spyOn(fsPromises, "open").mockImplementation(async (file, ...args) => {
      if (file === "growing-export.csv")
        return {
          stat: async () => ({ isFile: () => true, size: 1 }),
          readFile: async () => ({ length: 64 * 1024 * 1024 + 1 }),
          close: async () => {},
        } as unknown as Awaited<ReturnType<typeof actualOpen>>;
      return actualOpen(file, ...args);
    });
    expect(
      await runCli(["import", "netflix", "--file", "growing-export.csv"], {
        configPath: path,
        stdout: vi.fn(),
        stderr: vi.fn(),
      }),
    ).toBe(2);
  });
  it("imports fixture source data into a memory Pod and writes its state", async () => {
    const { pod, transport } = fixturePod();
    const stdout = vi.fn(),
      stderr = vi.fn();
    const openAuthorizationUrl = vi.fn(),
      sourceTransport = vi.fn(),
      sourceFactory = vi.spyOn(spotifyAdapter, "createSourceAuth");
    const result = await runCli(["import", "spotify"], {
      configPath: await configPath(),
      podTransport: transport,
      sourceAuth: { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) },
      sourceTransport,
      openAuthorizationUrl,
      stdout,
      stderr,
    });
    expect(result).toBe(0);
    expect(openAuthorizationUrl).not.toHaveBeenCalled();
    expect(sourceTransport).not.toHaveBeenCalled();
    expect(sourceFactory).not.toHaveBeenCalled();
    expect(stderr).not.toHaveBeenCalled();
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining("Imported spotify:"));
    const saved = JSON.parse(pod.get(`${TEST_POD_ROOT}integrations/spotify/state.json`)!);
    expect(saved.lastOutcome).toBe("success");
    expect(saved.counts.documents).toBeGreaterThan(0);
    expect(pod.urls().some((url) => url.endsWith("_provenance.ttl"))).toBe(true);
    for (const url of pod.urls()) expect(pod.get(url)).not.toContain("synthetic-pod-token");
  });
  it("resumes only with --since, keeps connectedAt, and retains checkpoints on failure", async () => {
    const { pod, transport } = fixturePod();
    const actual = registryModule.createRegistry();
    const seen: (string | undefined)[] = [];
    const adapter = {
      ...spotifyAdapter,
      async import(ctx: Parameters<typeof spotifyAdapter.import>[0]) {
        seen.push(ctx.cursor);
        // This test is about the CLI's checkpoint handling, not Spotify's import. The full
        // fixture import wrote about 500 DPoP-signed Pod requests per run (four runs took
        // over 5 s under load). One source request keeps the failing-source path below real.
        await ctx.api("https://api.spotify.com/v1/me");
        return { cursor: "after:1700000000000" };
      },
    };
    vi.spyOn(registryModule, "createRegistry").mockReturnValue({
      ...actual,
      adapterById: () => adapter,
    });
    const options = {
      configPath: await configPath(),
      podTransport: transport,
      sourceAuth: { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) },
      stdout: vi.fn(),
      stderr: vi.fn(),
    };
    const url = `${TEST_POD_ROOT}integrations/spotify/state.json`;
    expect(await runCli(["import", "spotify"], options)).toBe(0);
    const first = JSON.parse(pod.get(url)!);
    expect(await runCli(["import", "spotify", "--since"], options)).toBe(0);
    expect(await runCli(["import", "spotify"], options)).toBe(0);
    expect(seen).toEqual([undefined, "after:1700000000000", undefined]);
    expect(JSON.parse(pod.get(url)!).connectedAt).toBe(first.connectedAt);
    const last = JSON.parse(pod.get(url)!);
    expect(
      await runCli(["import", "spotify"], {
        ...options,
        sourceAuth: {
          fetch: async () => {
            throw new Error("synthetic-private-error");
          },
        },
      }),
    ).toBe(1);
    expect(JSON.parse(pod.get(url)!)).toEqual({ ...last, lastOutcome: "error" });
    expect(JSON.stringify(options.stderr.mock.calls)).not.toContain("synthetic-private-error");
    // Several full CLI imports; shared CI runners have exceeded the 5 s default under load.
  }, 60_000);
  it("resumes partial WHOOP file batches and prints their warning on ordinary reruns", async () => {
    const bounded = createWhoopFileAdapter(2);
    vi.spyOn(whoopFileAdapter, "importFile").mockImplementation(bounded.importFile);
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "sleeps.csv");
    await writeFile(
      file,
      "Sleep onset,Wake onset,Asleep duration (min)\n" +
        [1, 2, 3]
          .map((day) => `2026-06-0${day}T22:00:00Z,2026-06-0${day + 1}T06:00:00Z,450`)
          .join("\n"),
    );
    const stderr = vi.fn();
    const opts = {
      configPath: path,
      podTransport: transport,
      stdout: vi.fn(),
      stderr,
      ...privateDestinationChecks,
    };
    expect(await runCli(["import", "whoop", "--file", file], opts)).toBe(0);
    expect(stderr).toHaveBeenCalledWith("WHOOP import partial, re-run to continue.\n");
    stderr.mockClear();
    expect(await runCli(["import", "whoop", "--file", file], opts)).toBe(0);
    expect(stderr).not.toHaveBeenCalled();
    const data = pod.dataset(`${TEST_POD_ROOT}integrations/whoop/health/observations/2026-06.ttl`);
    expect(
      data.getQuads(null, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", HEALTH.Sleep, null),
    ).toHaveLength(3);
  });
  it("resumes partial WHOOP API batches without requiring --since", async () => {
    const adapter = createWhoopAdapter({ maxItems: 1, maxRequests: 50 });
    vi.spyOn(whoopAdapter, "import").mockImplementation(adapter.import);
    const { pod, transport } = fixturePod();
    const stderr = vi.fn();
    const fixtures = fixtureFetch("whoop", whoopAdapter.fixtures());
    const opts = {
      configPath: await configPath(),
      podTransport: transport,
      ...privateDestinationChecks,
      stdout: vi.fn(),
      stderr,
      sourceAuth: {
        fetch: (async (input, init) =>
          String(input).endsWith("/cycle/101")
            ? Response.json(CYCLE)
            : fixtures(input, init)) as typeof fetch,
      },
    };
    for (let i = 0; i < 4; i++) expect(await runCli(["import", "whoop"], opts)).toBe(0);
    const saved = JSON.parse(pod.get(`${TEST_POD_ROOT}integrations/whoop/state.json`) ?? "null");
    expect(saved.cursor).toBe("2026-06-08T08:00:00.000Z");
    expect(stderr.mock.calls).toHaveLength(3);
    expect(pod.get(`${TEST_POD_ROOT}integrations/whoop/health/workouts/2026-06.ttl`)).toContain(
      "Running",
    );
  });
  // AUTHORED-BY Claude Opus 5.5
  describe("WHOOP file and API cursor slots", () => {
    const stateUrl = `${TEST_POD_ROOT}integrations/whoop/state.json`;
    const sleeps = (days: number[]) =>
      "Sleep onset,Wake onset,Asleep duration (min)\n" +
      days.map((day) => `2026-06-0${day}T22:00:00Z,2026-06-0${day + 1}T06:00:00Z,450`).join("\n");
    async function setup() {
      const { pod, transport } = fixturePod();
      const path = await configPath();
      const file = join(path, "..", "sleeps.csv");
      await writeFile(file, sleeps([1, 2, 3]));
      const requests: URL[] = [];
      const fixtures = fixtureFetch("whoop", whoopAdapter.fixtures());
      const opts = {
        configPath: path,
        podTransport: transport,
        ...privateDestinationChecks,
        stdout: vi.fn(),
        stderr: vi.fn(),
        sourceAuth: {
          fetch: (async (input, init) => {
            requests.push(new URL(String(input)));
            return String(input).endsWith("/cycle/101")
              ? Response.json(CYCLE)
              : fixtures(input, init);
          }) as typeof fetch,
        },
      };
      const saved = () => JSON.parse(pod.get(stateUrl) ?? "null");
      return { pod, file, opts, requests, saved };
    }

    it("resumes --since from the API high-water mark after a file import", async () => {
      const { file, opts, requests, saved } = await setup();
      expect(await runCli(["import", "whoop"], opts)).toBe(0);
      expect(saved().cursor).toBe("2026-06-08T08:00:00.000Z");
      expect(await runCli(["import", "whoop", "--file", file], opts)).toBe(0);
      expect(saved().cursor).toBe("2026-06-08T08:00:00.000Z");
      expect(saved().fileCursor).toMatch(/^\{"file":/);
      const fileCursor = saved().fileCursor;
      requests.length = 0;
      expect(await runCli(["import", "whoop", "--since"], opts)).toBe(0);
      expect(opts.stderr).not.toHaveBeenCalledWith("Import failed.\n");
      expect(requests.length).toBeGreaterThan(0);
      expect(
        requests
          .filter((url) => !/\/cycle\/\d+$/.test(url.pathname))
          .every((url) => url.searchParams.get("start") === "2026-06-01T08:00:00.000Z"),
      ).toBe(true);
      expect(saved().cursor).toBe("2026-06-08T08:00:00.000Z");
      expect(saved().fileCursor).toBe(fileCursor);
    });

    it("keeps each path's pending batch cursor when runs interleave", async () => {
      const { pod, file, opts, saved } = await setup();
      const api = createWhoopAdapter({ maxItems: 1, maxRequests: 50 });
      const files = createWhoopFileAdapter(2);
      const apiSeen: (string | undefined)[] = [];
      const fileSeen: (string | undefined)[] = [];
      vi.spyOn(whoopAdapter, "import").mockImplementation((ctx) => {
        apiSeen.push(ctx.cursor);
        return api.import(ctx);
      });
      vi.spyOn(whoopFileAdapter, "importFile").mockImplementation((input, ctx) => {
        fileSeen.push(ctx.cursor);
        return files.importFile(input, ctx);
      });
      expect(await runCli(["import", "whoop"], opts)).toBe(0);
      const pendingApi = saved().cursor;
      expect(pendingApi).toMatch(/^\{"v":1,/);
      expect(await runCli(["import", "whoop", "--file", file], opts)).toBe(0);
      const pendingFile = saved().fileCursor;
      expect(pendingFile).toMatch(/^\{"file":/);
      expect(JSON.parse(pendingFile).before).not.toBe("");
      expect(saved().cursor).toBe(pendingApi);
      expect(await runCli(["import", "whoop"], opts)).toBe(0);
      expect(saved().fileCursor).toBe(pendingFile);
      expect(await runCli(["import", "whoop", "--file", file], opts)).toBe(0);
      expect(JSON.parse(saved().fileCursor).before).toBe("");
      expect(apiSeen).toEqual([undefined, pendingApi]);
      expect(fileSeen).toEqual([undefined, pendingFile]);
      const data = pod.dataset(
        `${TEST_POD_ROOT}integrations/whoop/health/observations/2026-06.ttl`,
      );
      expect(
        data.getQuads(null, "http://www.w3.org/1999/02/22-rdf-syntax-ns#type", HEALTH.Sleep, null),
      ).toHaveLength(3);
    });

    it("strips control characters from adapter warnings before printing them", async () => {
      const { opts } = await setup();
      const real = whoopAdapter.import.bind(whoopAdapter);
      vi.spyOn(whoopAdapter, "import").mockImplementation(async (ctx) => ({
        ...(await real(ctx)),
        warnings: ["\u001b[2Jpartial\r\n\u0007batch"],
      }));
      expect(await runCli(["import", "whoop"], opts)).toBe(0);
      // Without ESC, the remaining "[2J" is inert text.
      expect(opts.stderr).toHaveBeenCalledWith("[2Jpartialbatch\n");
    });
    it("classifies a legacy single file cursor into the file slot", async () => {
      const { pod, opts, requests, saved } = await setup();
      const legacy = JSON.stringify({ file: "0".repeat(64), before: "" });
      await pod.fetch(stateUrl, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          connectedAt: "2026-06-01T00:00:00.000Z",
          cursor: legacy,
          lastOutcome: "success",
          counts: { documents: 1, items: 1, skipped: 0 },
        }),
      });
      expect(await runCli(["import", "whoop", "--since"], opts)).toBe(0);
      // No API cursor yet: a full traversal, not a failure on the file cursor.
      expect(requests.every((url) => !url.searchParams.has("start"))).toBe(true);
      expect(saved().cursor).toBe("2026-06-08T08:00:00.000Z");
      expect(saved().fileCursor).toBe(legacy);
    });
  });
  it("imports an export file through the same writer without source login", async () => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "viewing.csv");
    await writeFile(file, "Title,Date\nSynthetic Movie,1/2/2021");
    const openAuthorizationUrl = vi.fn();
    expect(
      await runCli(["import", "netflix", "--file", file], {
        configPath: path,
        podTransport: transport,
        openAuthorizationUrl,
        stdout: vi.fn(),
        stderr: vi.fn(),
      }),
    ).toBe(0);
    expect(openAuthorizationUrl).not.toHaveBeenCalled();
    expect(pod.get(`${TEST_POD_ROOT}integrations/netflix/media/viewing-history.ttl`)).toContain(
      "Synthetic Movie",
    );
  });
  it("composes source loopback login with isolated source and Pod transports", async () => {
    const { transport } = fixturePod();
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: { spotify: { clientId: "synthetic-source-client" } },
      }),
    );
    const sourceFixture = fixtureFetch("spotify", spotifyAdapter.fixtures());
    const sourceTransport: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("dpop")).toBeNull();
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint)
        return Response.json({ access_token: "synthetic-source-token", token_type: "Bearer" });
      expect(headers.get("authorization")).toBe("Bearer synthetic-source-token");
      return sourceFixture(input, init);
    };
    expect(
      await runCli(["import", "spotify"], {
        configPath: path,
        podTransport: transport,
        sourceTransport,
        stdout: vi.fn(),
        stderr: vi.fn(),
        async openAuthorizationUrl(url) {
          const auth = new URL(url);
          const redirect = new URL(auth.searchParams.get("redirect_uri") as string);
          redirect.searchParams.set("state", auth.searchParams.get("state") as string);
          redirect.searchParams.set("code", "synthetic-code");
          await new Promise<void>((resolve, reject) => {
            get(redirect, (response) => {
              response.resume();
              response.on("end", resolve);
            }).on("error", reject);
          });
        },
      }),
    ).toBe(0);
  });
  it("uses generic source auth when the adapter has no session factory", async () => {
    const { transport } = fixturePod();
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: { github: { clientId: "synthetic-source-client" } },
      }),
    );
    vi.spyOn(loopback, "authorizeLoopback").mockResolvedValue({
      accessToken: "synthetic-source-token",
      tokenType: "Bearer",
    });
    const source = fixtureFetch("github", [
      { url: "https://api.github.com/user", json: { login: "synthetic-user" } },
      { url: "https://api.github.com/user/repos", json: [] },
    ]);
    const sourceTransport = vi.fn<typeof fetch>(async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.get("authorization")).toBe("Bearer synthetic-source-token");
      expect(headers.get("accept")).toBe("application/vnd.github+json");
      expect(headers.has("dpop")).toBe(false);
      return source(input, init);
    });
    expect(
      await runCli(["import", "github"], {
        configPath: path,
        podTransport: transport,
        sourceTransport,
        stdout: vi.fn(),
        stderr: vi.fn(),
      }),
    ).toBe(0);
    expect(sourceTransport).toHaveBeenCalledTimes(2);
  });
  it.each([
    false,
    true,
  ])("refreshes Spotify after a mid-import 401 (cancel refresh: %s)", async (cancelRefresh) => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: { spotify: { clientId: "synthetic-source-client" } },
      }),
    );
    const api = "https://api.spotify.com/v1";
    const track = { id: "synthetic-track", name: "Synthetic Track" };
    const source = fixtureFetch("spotify", [
      { url: `${api}/me/tracks`, json: { items: [{ track }] } },
      { url: `${api}/me/top/tracks`, json: { items: [] } },
      { url: `${api}/me/top/artists`, json: { items: [] } },
      { url: `${api}/me/following`, json: { artists: { items: [] } } },
      { url: `${api}/me`, json: { id: "synthetic-user" } },
      { url: `${api}/me/playlists`, json: { items: [] } },
      {
        url: `${api}/me/player/recently-played`,
        json: { items: [{ track, played_at: "2026-10-25T12:00:00Z" }] },
      },
    ]);
    const controller = new AbortController();
    const credentials: (string | null)[] = [];
    let refreshes = 0;
    let expired = false;
    const login = vi.spyOn(loopback, "authorizeLoopback").mockResolvedValue({
      accessToken: "synthetic-source-old",
      refreshToken: "synthetic-source-refresh",
      tokenType: "Bearer",
    });
    const sourceTransport: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers);
      expect(headers.has("dpop")).toBe(false);
      expect(init?.redirect).toBe("manual");
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint) {
        const body = new URLSearchParams(String(init?.body));
        expect(headers.has("authorization")).toBe(false);
        expect(body.get("client_id")).toBe("synthetic-source-client");
        refreshes++;
        expect(Object.fromEntries(body)).toEqual({
          client_id: "synthetic-source-client",
          grant_type: "refresh_token",
          refresh_token: "synthetic-source-refresh",
        });
        // Spotify's refresh uses its own controller, without directly merging the host signal.
        expect(init?.signal).toBeInstanceOf(AbortSignal);
        expect(init?.signal?.aborted).toBe(controller.signal.aborted);
        expect(init?.signal).not.toBe(controller.signal);
        if (cancelRefresh) {
          controller.abort();
          expect(init?.signal?.aborted).toBe(false);
        }
        return Response.json({ access_token: "synthetic-source-new", expires_in: 3600 });
      }
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(init?.signal?.aborted).toBe(controller.signal.aborted);
      const bearer = headers.get("authorization");
      credentials.push(bearer);
      if (new URL(String(input)).pathname === "/v1/me/top/tracks" && !expired) {
        expired = true;
        return new Response(null, { status: 401 });
      }
      expect(bearer).toBe(`Bearer synthetic-source-${expired ? "new" : "old"}`);
      return source(input, init);
    };
    const stdout = vi.fn(),
      stderr = vi.fn();
    const result = await runCli(["import", "spotify"], {
      configPath: path,
      podTransport: transport,
      sourceTransport,
      signal: controller.signal,
      stdout,
      stderr,
      openAuthorizationUrl: vi.fn(),
    });
    expect(result).toBe(cancelRefresh ? 130 : 0);
    expect(login).toHaveBeenCalledExactlyOnceWith(
      "spotify",
      expect.objectContaining({ clientId: "synthetic-source-client" }),
      expect.any(Function),
      expect.objectContaining({ signal: controller.signal }),
    );
    expect(refreshes).toBe(1);
    expect(credentials.slice(0, 2)).toEqual(Array(2).fill("Bearer synthetic-source-old"));
    if (cancelRefresh) {
      expect(credentials).toHaveLength(2);
      expect(stdout).not.toHaveBeenCalled();
    } else {
      expect(credentials.length).toBeGreaterThan(2);
      expect(stderr).not.toHaveBeenCalled();
      const saved = JSON.parse(
        pod.get(`${TEST_POD_ROOT}integrations/spotify/state.json`) ?? "null",
      );
      expect(saved).toMatchObject({ lastOutcome: "success", cursor: "after:1792929600000" });
      expect(pod.get(`${TEST_POD_ROOT}integrations/spotify/music/recently-played.ttl`)).toContain(
        "Synthetic Track",
      );
    }
    for (const url of pod.urls()) expect(pod.get(url)).not.toContain("synthetic-source-");
  });
  it("refuses unreadable, non-regular and oversized export files before login", async () => {
    const path = await configPath();
    const file = join(path, "..", "large.csv");
    await writeFile(file, "");
    await truncate(file, 64 * 1024 * 1024 + 1);
    const podTransport = vi.fn();
    for (const filePath of [file, `${file}.missing`, join(path, "..")]) {
      expect(
        await runCli(["import", "netflix", "--file", filePath], {
          configPath: path,
          podTransport,
          stdout: vi.fn(),
          stderr: vi.fn(),
        }),
      ).toBe(2);
    }
    expect(podTransport).not.toHaveBeenCalled();
  });
  it("records a first failed import and returns source-auth errors separately", async () => {
    const { pod, transport } = fixturePod();
    const options = {
      configPath: await configPath(),
      podTransport: transport,
      stdout: vi.fn(),
      stderr: vi.fn(),
    };
    expect(await runCli(["import", "spotify"], options)).toBe(3);
    expect(
      await runCli(["import", "spotify"], {
        ...options,
        sourceAuth: {
          fetch: async () => {
            throw new Error("synthetic-private-error");
          },
        },
      }),
    ).toBe(1);
    const failed = JSON.parse(pod.get(`${TEST_POD_ROOT}integrations/spotify/state.json`) as string);
    expect(failed).toMatchObject({
      lastOutcome: "error",
      counts: { documents: 0, items: 0, skipped: 0 },
    });
    expect(failed.lastSync).toBeUndefined();
  });
  it("returns help/usage/config/auth/cancellation exit codes without exposing errors", async () => {
    const stdout = vi.fn(),
      stderr = vi.fn(),
      podTransport = vi.fn();
    expect(await runCli(["--help"], { stdout, stderr, podTransport })).toBe(0);
    expect(await runCli([], { stdout, stderr, podTransport })).toBe(2);
    expect(
      await runCli(["import", "spotify"], {
        configPath: "/missing/config.json",
        stdout,
        stderr,
        podTransport,
      }),
    ).toBe(2);
    const path = await configPath();
    for (const args of [
      ["import", "unknown"],
      ["import", "netflix"],
      ["import", "spotify", "--file", "missing"],
    ])
      expect(await runCli(args, { configPath: path, stdout, stderr, podTransport })).toBe(2);
    expect(podTransport).not.toHaveBeenCalled();
    expect(
      await runCli(["import", "spotify"], {
        configPath: path,
        stdout,
        stderr,
        podTransport: async () => {
          throw new Error("synthetic-private-error");
        },
      }),
    ).toBe(3);
    const controller = new AbortController();
    controller.abort();
    expect(await runCli(["import", "spotify"], { stdout, stderr, signal: controller.signal })).toBe(
      130,
    );
    expect(JSON.stringify(stderr.mock.calls)).not.toContain("synthetic-private-error");
  });
  it("returns state failure before reporting success", async () => {
    const { transport } = fixturePod();
    const stdout = vi.fn();
    expect(
      await runCli(["import", "spotify"], {
        configPath: await configPath(),
        stdout,
        stderr: vi.fn(),
        sourceAuth: { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) },
        podTransport: async (input, init) =>
          init?.method === "PUT" && String(input).endsWith("state.json")
            ? new Response(null, { status: 412 })
            : transport(input, init),
      }),
    ).toBe(1);
    expect(stdout).not.toHaveBeenCalled();
  });
  it.each(
    [
      [],
      ["other", "spotify"],
      ["import", "../escape"],
      ["import", "spotify", "--file"],
      ["import", "spotify", "--unknown"],
      ["import", "spotify", "--since", "date"],
      ["import", "spotify", "--since", "--since"],
      ["import", "spotify", "--file", "one", "--file", "two"],
      ["import", "spotify", "--file", "one", "--since"],
    ].map((args) => ({ args })),
  )("rejects malformed argv #%#", ({ args }) => {
    expect(() => parseImportArgs(args)).toThrow();
  });
});

describe("streaming CLI export files", () => {
  it("supplies stat size, bounded text, and byte ranges backed by temporary files", async () => {
    const path = await configPath();
    const exportPath = join(path, "..", "export.zip");
    const bytes = zipSync({ "Takeout/Drive/a.txt": strToU8("synthetic") });
    await writeFile(exportPath, bytes);
    const file = await importFile(exportPath, googleTakeoutFileAdapter);
    expect(file.size).toBe(bytes.length);
    expect(new Uint8Array(await new Response(file.slice!(2, 9).stream()).arrayBuffer())).toEqual(
      bytes.slice(2, 9),
    );
    expect(await new Response(file.slice!(0, 0).stream()).text()).toBe("");
    expect(await file.text()).toBe(Buffer.from(bytes).toString("utf8"));
    expect(() => file.slice!(-1, 0).stream()).toThrow(/range/);
    const { transport } = fixturePod();
    expect(
      await runCli(["import", "google-takeout", "--file", exportPath], {
        configPath: path,
        podTransport: transport,
        stdout: vi.fn(),
        stderr: vi.fn(),
      }),
    ).toBe(0);
    await truncate(exportPath, 65 * 1024 * 1024);
    const large = await importFile(exportPath, googleTakeoutFileAdapter);
    expect(large.size).toBe(65 * 1024 * 1024);
    await expect(large.text()).rejects.toThrow(/limit/);
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("CLI cancellation at the Pod write boundary", () => {
  const stateUrl = `${TEST_POD_ROOT}integrations/spotify/state.json`;
  const container = `${TEST_POD_ROOT}integrations/spotify/`;
  const writes = new Set(["PUT", "PATCH", "POST", "DELETE"]);
  it.each([
    ["the checkpoint read", (url: string, method: string) => method === "HEAD" && url === stateUrl],
    [
      "the import session's implicit document read",
      (url: string, method: string) =>
        method === "GET" &&
        url.startsWith(container) &&
        url !== stateUrl &&
        !url.endsWith("_provenance.ttl"),
    ],
    [
      "finalisation's provenance read",
      (url: string, method: string) => method === "GET" && url.endsWith("/_provenance.ttl"),
    ],
  ] as const)("sends no Pod write after a cancel during %s and exits cancelled", async (_name, paused) => {
    const { pod, transport, requests } = fixturePod();
    const options = {
      configPath: await configPath(),
      sourceAuth: { fetch: fixtureFetch("spotify", spotifyAdapter.fixtures()) },
      stdout: vi.fn(),
      stderr: vi.fn(),
    };
    // A previous successful checkpoint that a cancelled run must leave untouched.
    expect(await runCli(["import", "spotify"], { ...options, podTransport: transport })).toBe(0);
    const checkpoint = pod.get(stateUrl);
    const provenance = pod.get(`${container}_provenance.ttl`);
    const controller = new AbortController();
    let reached!: () => void;
    let release!: () => void;
    const started = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let pausedOnce = false;
    const podTransport: typeof fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!pausedOnce && paused(url, (init?.method ?? "GET").toUpperCase())) {
        pausedOnce = true;
        reached();
        await released;
      }
      return transport(input, init);
    };
    const result = runCli(["import", "spotify"], {
      ...options,
      podTransport,
      signal: controller.signal,
    });
    await started;
    const before = requests.length;
    controller.abort(new Error("synthetic-cancellation"));
    release();
    expect(await result).toBe(EXIT_CODES.cancelled);
    expect(requests.slice(before).filter((request) => writes.has(request.method))).toEqual([]);
    expect(pod.get(stateUrl)).toBe(checkpoint);
    expect(pod.get(`${container}_provenance.ttl`)).toBe(provenance);
    expect(options.stderr).toHaveBeenCalledWith("Import cancelled.\n");
  });
});

// AUTHORED-BY Codex GPT-6.1-Sol
describe("VeSync CLI", () => {
  it("imports with isolated account credentials and leaves no secrets in reports, logs, errors or the pod", async () => {
    const { hashVeSyncPassword } = await import("./vesync-auth.js");
    const { DEVICES, LOGIN, VESYNC_API } = await import("../vesync/api.js");
    const { devices, coreStatus } = await import("../vesync/fixtures.js");
    const sourceRequests: string[] = [];
    const secrets = [
      "private-email@example.invalid",
      "private-plaintext",
      "private-source-token",
      "private-account-id",
    ];
    const email = secrets[0] ?? "",
      password = secrets[1] ?? "",
      passwordHash = hashVeSyncPassword(password);
    const sourceTransport: typeof fetch = async (input, init) => {
      sourceRequests.push(String(init?.body));
      expect(String(init?.body)).not.toContain(password);
      expect(new Headers(init?.headers).get("authorization")).toBeNull();
      expect(new Headers(init?.headers).get("dpop")).toBeNull();
      if (String(input) === VESYNC_API + LOGIN)
        return Response.json({ code: 0, result: { token: secrets[2], accountID: secrets[3] } });
      if (String(input) === VESYNC_API + DEVICES)
        return Response.json({ code: 0, result: { list: [devices[0]] } });
      return Response.json(coreStatus);
    };
    const { pod, transport: podTransport, requests } = fixturePod();
    const stdout = vi.fn(),
      stderr = vi.fn(),
      run = vi.spyOn(importRunner, "runImport");
    const options = {
      configPath: await configPath(),
      sourceTransport,
      podTransport,
      stdout,
      stderr,
      vesyncCredentials: async () => ({ email, passwordHash }),
    };
    expect(await runCli(["import", "vesync", "--room", "Office"], options)).toBe(0);
    const report = await run.mock.results[0]?.value;
    const visible = JSON.stringify({
      report,
      stdout: stdout.mock.calls,
      stderr: stderr.mock.calls,
      pod: pod.urls().map((url) => pod.get(url)),
    });
    for (const secret of [...secrets, passwordHash]) {
      expect(visible).not.toContain(secret);
      expect(requests.map(({ body }) => String(body)).join("\n")).not.toContain(secret);
    }
    expect(sourceRequests).toHaveLength(3);
    expect(pod.urls().some((url) => url.includes("environment/vesync-"))).toBe(true);
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining("Imported vesync"));
    expect(
      await runCli(["import", "vesync"], {
        ...options,
        sourceTransport: async () => {
          throw new Error(secrets.join(" "));
        },
      }),
    ).toBe(1);
    // Only an explicit login rejection is an authentication failure (exit 3).
    expect(
      await runCli(["import", "vesync"], {
        ...options,
        sourceTransport: async () => Response.json({ code: -11201000, msg: secrets.join(" ") }),
      }),
    ).toBe(3);
    const errors = JSON.stringify(stderr.mock.calls);
    for (const secret of [...secrets, passwordHash]) expect(errors).not.toContain(secret);
  });
  it("checks the private destination before the failure checkpoint write", async () => {
    // int15 N5: the VeSync failure path wrote state.json without the destination gate.
    const { hashVeSyncPassword } = await import("./vesync-auth.js");
    const { transport: podTransport, requests } = fixturePod();
    let failed = false;
    const checkedAfterFailure: string[] = [];
    const stderr = vi.fn();
    const run = async (exposed: boolean) => {
      failed = false;
      checkedAfterFailure.length = 0;
      requests.length = 0;
      return runCli(["import", "vesync"], {
        configPath: await configPath(),
        podTransport,
        sourceTransport: async () => {
          failed = true;
          throw new Error("synthetic network fault");
        },
        vesyncCredentials: async () => ({
          email: "synthetic@example.invalid",
          passwordHash: hashVeSyncPassword("synthetic"),
        }),
        stdout: vi.fn(),
        stderr,
        verifyPrivateDestination: async ({ url }) => {
          if (!failed) return true;
          checkedAfterFailure.push(url);
          return !exposed;
        },
        confirmPrivateWrite: async () => true,
      });
    };
    const statePuts = () =>
      requests.filter(({ method, url }) => method === "PUT" && url.endsWith("/state.json")).length;
    // A private destination: the failure checkpoint is written after the gate passes.
    expect(await run(false)).toBe(1);
    expect(checkedAfterFailure.some((url) => url.endsWith("/state.json"))).toBe(true);
    expect(statePuts()).toBe(1);
    // An exposed destination: the checkpoint is refused and nothing is sent.
    expect(await run(true)).toBe(1);
    expect(checkedAfterFailure.some((url) => url.endsWith("/state.json"))).toBe(true);
    expect(statePuts()).toBe(0);
  });
  it("polls with protected checkpoint rereads and exits 130 on SIGINT's abort signal", async () => {
    const { VESYNC_FIXTURES } = await import("../vesync/fixtures.js");
    const source = vi.fn(fixtureFetch("vesync", VESYNC_FIXTURES));
    const { transport: podTransport } = fixturePod();
    const controller = new AbortController(),
      stdout = vi.fn(),
      stderr = vi.fn();
    // Deterministic watch delays: the second sleep stands in for SIGINT during a wait.
    const sleeps: number[] = [];
    const sleep = async (milliseconds: number, signal?: AbortSignal) => {
      sleeps.push(milliseconds);
      if (sleeps.length === 2) controller.abort();
      signal?.throwIfAborted();
    };
    const code = await runCli(["import", "vesync", "--watch"], {
      configPath: await configPath(),
      podTransport,
      sourceAuth: { fetch: source },
      stdout,
      stderr,
      signal: controller.signal,
      sleep,
    });
    expect(code).toBe(130);
    expect(sleeps).toEqual([10 * 60000, 10 * 60000]);
    expect(stdout).toHaveBeenCalledTimes(2);
    expect(source).toHaveBeenCalledTimes(4);
    expect(stderr).toHaveBeenCalledWith("Import cancelled.\n");
  });
});

// AUTHORED-BY Claude Opus 5.5
describe("VeSync watch failure classification", () => {
  const retrySuffix = " Retrying with backoff.\n";
  async function watch(
    options: {
      login?: () => Response | Promise<Response>;
      source?: (path: "devices" | "status") => Response | undefined;
      pod?: (
        url: string,
        init: RequestInit | undefined,
        next: () => Promise<Response>,
      ) => Promise<Response>;
      abortAfterSleeps?: number;
    } = {},
  ) {
    const { hashVeSyncPassword } = await import("./vesync-auth.js");
    const { DEVICES, LOGIN, VESYNC_API } = await import("../vesync/api.js");
    const { devices, coreStatus } = await import("../vesync/fixtures.js");
    let logins = 0;
    const sourceTransport: typeof fetch = async (input) => {
      if (String(input) === VESYNC_API + LOGIN) {
        logins++;
        return options.login
          ? options.login()
          : Response.json({ code: 0, result: { token: "t", accountID: "a" } });
      }
      const devicesRoute = String(input) === VESYNC_API + DEVICES;
      const override = options.source?.(devicesRoute ? "devices" : "status");
      if (override) return override;
      if (devicesRoute) return Response.json({ code: 0, result: { list: [devices[0]] } });
      return Response.json(coreStatus);
    };
    const { transport } = fixturePod();
    const podTransport: typeof fetch = (input, init) =>
      options.pod
        ? options.pod(String(input), init, () => transport(input, init))
        : transport(input, init);
    const controller = new AbortController(),
      stdout = vi.fn(),
      stderr = vi.fn();
    const sleeps: number[] = [];
    // Injected delays: no fake timers, so real Web Crypto and signals never race a clock.
    const sleep = async (milliseconds: number, signal?: AbortSignal) => {
      sleeps.push(milliseconds);
      if (sleeps.length >= (options.abortAfterSleeps ?? 2)) controller.abort();
      signal?.throwIfAborted();
    };
    const code = await runCli(["import", "vesync", "--watch", "5"], {
      configPath: await configPath(),
      podTransport,
      sourceTransport,
      vesyncCredentials: async () => ({
        email: "synthetic@example.invalid",
        passwordHash: hashVeSyncPassword("synthetic"),
      }),
      stdout,
      stderr,
      signal: controller.signal,
      sleep,
      random: () => 0.5,
      ...privateDestinationChecks,
    });
    const imported = stdout.mock.calls.filter(([text]) => String(text).startsWith("Imported"));
    return { code, stderr, sleeps, imported: imported.length, logins: () => logins };
  }
  const isDay = (url: string) => /\/environment\/vesync-[0-9a-f]{64}\/\d{4}\//.test(url);

  it("retries a VeSync login transport fault, then imports", async () => {
    let faults = 0;
    const result = await watch({
      login: () => {
        if (++faults === 1) throw new Error("synthetic network fault");
        return Response.json({ code: 0, result: { token: "t", accountID: "a" } });
      },
    });
    expect(result.code).toBe(130);
    expect(result.stderr).toHaveBeenCalledWith(
      `VeSync reading failed; the last successful checkpoint was retained.${retrySuffix}`,
    );
    expect(result.imported).toBe(1);
    expect(result.logins()).toBe(2);
    expect(result.sleeps).toEqual([5 * 60000, 5 * 60000]);
  });
  it("retries a transient state reread failure instead of stopping the watch", async () => {
    let heads = 0;
    const result = await watch({
      abortAfterSleeps: 3,
      pod: (url, init, next) =>
        init?.method === "HEAD" && url.endsWith("/state.json") && ++heads === 2
          ? Promise.resolve(new Response(null, { status: 503 }))
          : next(),
    });
    expect(result.code).toBe(130);
    expect(result.stderr).toHaveBeenCalledWith(
      `Cannot read or protect connector state.${retrySuffix}`,
    );
    expect(result.imported).toBe(2);
  });
  it("retries a 412 concurrent modification on a day document", async () => {
    let conflicts = 0;
    const result = await watch({
      pod: (url, init, next) =>
        init?.method === "PUT" && isDay(url) && ++conflicts === 1
          ? Promise.resolve(new Response(null, { status: 412 }))
          : next(),
    });
    expect(result.code).toBe(130);
    expect(result.stderr).toHaveBeenCalledWith(
      `Your pod answered HTTP 412; it may recover.${retrySuffix}`,
    );
    expect(result.imported).toBe(1);
  });
  it("retries a transient checkpoint write failure", async () => {
    let writes = 0;
    const result = await watch({
      pod: (url, init, next) =>
        init?.method === "PUT" && url.endsWith("/state.json") && ++writes === 1
          ? Promise.resolve(new Response(null, { status: 502 }))
          : next(),
    });
    expect(result.code).toBe(130);
    expect(result.stderr).toHaveBeenCalledWith(`Cannot save connector state.${retrySuffix}`);
    expect(result.imported).toBe(1);
  });
  it("stops on a permanent checkpoint write refusal without scheduling a retry", async () => {
    const result = await watch({
      abortAfterSleeps: 5,
      pod: (url, init, next) =>
        init?.method === "PUT" && url.endsWith("/state.json")
          ? Promise.resolve(new Response(null, { status: 400 }))
          : next(),
    });
    expect(result.code).toBe(1);
    expect(result.sleeps).toEqual([]);
    expect(result.stderr).toHaveBeenCalledWith("Cannot save connector state.\n");
  });
  it("logs in afresh on the next cycle after an unexpected VeSync session code", async () => {
    let lists = 0;
    const result = await watch({
      source: (path) =>
        path === "devices" && ++lists === 1
          ? Response.json({ code: -11012022, msg: "synthetic" })
          : undefined,
    });
    expect(result.code).toBe(130);
    expect(result.logins()).toBe(2);
    expect(result.imported).toBe(1);
    expect(result.stderr).toHaveBeenCalledWith(
      `VeSync reading failed; the last successful checkpoint was retained.${retrySuffix}`,
    );
  });
  it.each([401, 403])("stops on a Pod HTTP %i, naming the Pod", async (status) => {
    const result = await watch({
      abortAfterSleeps: 5,
      pod: (url, init, next) =>
        init?.method === "PUT" && url.includes("/environment/")
          ? Promise.resolve(new Response(null, { status }))
          : next(),
    });
    expect(result.code).toBe(3);
    expect(result.sleeps).toEqual([]);
    expect(result.stderr).toHaveBeenCalledWith(
      `Your pod refused access (HTTP ${status}); check the Pod client credentials and grants.\n`,
    );
  });
  it("stops when the Pod serves only weak ETags", async () => {
    const result = await watch({
      abortAfterSleeps: 5,
      pod: async (url, init, next) => {
        const response = await next();
        if ((init?.method ?? "GET") !== "GET" || !url.includes("/environment/")) return response;
        const headers = new Headers(response.headers);
        const etag = headers.get("etag");
        if (etag) headers.set("etag", `W/${etag}`);
        return new Response(response.body, { status: response.status, headers });
      },
    });
    expect(result.code).toBe(1);
    expect(result.imported).toBe(1);
    expect(result.sleeps).toHaveLength(1);
    expect(result.stderr).toHaveBeenCalledWith(
      "Your pod did not return a strong ETag, so readings cannot be updated safely.\n",
    );
  });
  it("stops on a VeSync login rejection with exit 3", async () => {
    const result = await watch({
      abortAfterSleeps: 5,
      login: () => Response.json({ code: -11201000, msg: "synthetic" }),
    });
    expect(result.code).toBe(3);
    expect(result.sleeps).toEqual([]);
    expect(result.stderr).toHaveBeenCalledWith(
      "VeSync login failed; check your account credentials.\n",
    );
  });
});

describe("CLI owner-only import destinations", () => {
  const parent = `${TEST_POD_ROOT}integrations/`;
  const bankContainer = `${parent}bank-statements/`;
  const statement = "Date,Description,Amount,Currency\n2026-06-01,Synthetic shop,-5.25,GBP";
  const statementSlug = "finance/bank-transactions.ttl";
  const statementUrl = `${bankContainer}${statementSlug}`;

  async function seedPublicRead(fetch: typeof globalThis.fetch, url: string, members: boolean) {
    const policy = ownerPolicy(TEST_WEBID, members);
    const [owner] = policy.grants;
    if (!owner) throw new Error("Expected an owner grant");
    policy.grants.push({ ...owner, modes: new Set(["read"]), who: [[{ kind: "public" }]] });
    await fetch(`${url}.acl`, {
      method: "PUT",
      body: await writeWac(policy, url, `${url}.acl`),
    });
  }

  it.each([
    ["bank-statements", "bank.csv", statement, statementSlug],
    [
      "garmin",
      "garmin.zip",
      zipSync({
        "account@example.test/DI_CONNECT/DI-Connect-Fitness/123_summarizedActivities_20260601.json":
          strToU8(
            JSON.stringify([
              {
                activityId: 123,
                activityType: "running",
                name: "Morning run",
                beginTimestamp: Date.parse("2026-06-01T06:30:00Z"),
                duration: 1_985_000,
              },
            ]),
          ),
      }),
      "health/activities.ttl",
    ],
    [
      "whoop",
      "sleeps.csv",
      "Sleep onset,Wake onset,Asleep duration (min)\n2026-06-01T22:00:00Z,2026-06-02T06:00:00Z,450",
      "health/observations/2026-06.ttl",
    ],
  ] as const)("imports %s with the default verifier", async (id, name, contents, slug) => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", name);
    await writeFile(file, contents);
    const stdout = vi.fn();
    const stderr = vi.fn();
    const container = `${parent}${id}/`;
    expect(
      await runCli(["import", id, "--file", file], {
        configPath: path,
        podTransport: transport,
        stdout,
        stderr,
      }),
    ).toBe(EXIT_CODES.success);
    const firstWrite = requests.findIndex(({ method }) => method === "PUT");
    expect(requests.slice(0, firstWrite)).toContainEqual(
      expect.objectContaining({ url: `${TEST_POD_ROOT}.acl`, method: "GET" }),
    );
    expect(requests[firstWrite]).toMatchObject({ url: parent, body: new Uint8Array() });
    expect(
      requests.filter(({ method, url }) => method === "PUT" && url === `${container}${slug}`),
    ).toHaveLength(1);
    expect(pod.dataset(`${container}${slug}`).size).toBeGreaterThan(0);
    expect(JSON.parse(pod.get(`${container}state.json`) ?? "null")).toMatchObject({
      lastOutcome: "success",
    });
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining(`Imported ${id}:`));
    expect(stderr).not.toHaveBeenCalled();
  });

  it.each([
    "public parent",
    "public resource",
    "unavailable root ACL",
    "untyped root",
    "no access model",
  ])("refuses a bank import with %s before sending any payload", async (problem) => {
    const { pod, transport, requests } = fixturePod();
    if (problem === "public parent") await seedPublicRead(pod.fetch, parent, true);
    if (problem === "public resource") {
      await pod.fetch(statementUrl, { method: "PUT", body: "" });
      await seedPublicRead(pod.fetch, statementUrl, false);
    }
    const path = await configPath();
    const file = join(path, "..", "bank.csv");
    await writeFile(file, statement);
    const stderr = vi.fn();
    const stdout = vi.fn();
    expect(
      await runCli(["import", "bank-statements", "--file", file], {
        configPath: path,
        podTransport: async (input, init) => {
          const response = await transport(input, init);
          if (String(input) === `${TEST_POD_ROOT}.acl` && problem === "unavailable root ACL")
            return new Response(null, { status: 403 });
          if (String(input) === TEST_POD_ROOT && problem === "untyped root")
            response.headers.set("link", `<${TEST_POD_ROOT}.acl>; rel="acl"`);
          if (String(input) === TEST_POD_ROOT && problem === "no access model")
            response.headers.delete("link");
          return response;
        },
        stdout,
        stderr,
      }),
    ).toBe(EXIT_CODES.import);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      `${new PrivateDestinationError("bank-statements").message}\n`,
    );
    expect(stdout).not.toHaveBeenCalled();
    const writes = requests.filter(({ method }) => method === "PUT");
    expect(writes.map(({ url }) => url)).toEqual(
      problem === "public resource" ? [`${bankContainer}state.json.acl`] : [],
    );
    if (problem === "public resource")
      expect(requests.at(-1)).toMatchObject({ url: `${statementUrl}.acl`, method: "GET" });
  });

  it.each([false, true])("fails a public checkpoint write (replacement: %s)", async (replacing) => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "bank.csv");
    await writeFile(file, statement);
    const checkpoint = `${bankContainer}state.json`;
    const stderr = vi.fn();
    const stdout = vi.fn();
    const args = ["import", "bank-statements", "--file", file];
    if (replacing) {
      expect(
        await runCli(args, { configPath: path, podTransport: transport, stdout, stderr }),
      ).toBe(0);
      stdout.mockClear();
      requests.length = 0;
    }
    const podTransport: typeof fetch = async (input, init) => {
      const response = await transport(input, init);
      if (String(input) === checkpoint && init?.method === "PUT")
        await seedPublicRead(pod.fetch, checkpoint, false);
      return response;
    };
    expect(
      await runCli(args, {
        configPath: path,
        podTransport,
        stdout,
        stderr,
      }),
    ).toBe(EXIT_CODES.import);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      `${new PrivateDestinationError("bank-statements", { url: checkpoint, removed: !replacing }).message} ${checkpoint}\n`,
    );
    expect(stdout).not.toHaveBeenCalled();
    const deletes = requests.filter(({ method }) => method === "DELETE");
    if (replacing) {
      expect(deletes).toEqual([]);
      expect(JSON.parse(pod.get(checkpoint) ?? "null")).toMatchObject({
        lastOutcome: "success",
        counts: { documents: 1 },
      });
    } else {
      expect(deletes).toHaveLength(1);
      expect(deletes[0]).toMatchObject({ url: checkpoint });
      expect(deletes[0]?.headers.get("if-match")).toBe('"v1"');
      expect(requests.at(-1)).toMatchObject({ method: "HEAD", url: checkpoint });
      expect((await pod.fetch(checkpoint)).status).toBe(404);
    }
  });

  it("uses the confirmation HEAD ETag to delete a refused create whose PUT returned none", async () => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "bank.csv");
    await writeFile(file, statement);
    const stderr = vi.fn();
    const podTransport: typeof fetch = async (input, init) => {
      const response = await transport(input, init);
      if (String(input) === statementUrl && init?.method === "PUT") {
        response.headers.delete("etag");
        await seedPublicRead(pod.fetch, statementUrl, false);
      }
      return response;
    };
    expect(
      await runCli(["import", "bank-statements", "--file", file], {
        configPath: path,
        podTransport,
        stdout: vi.fn(),
        stderr,
      }),
    ).toBe(EXIT_CODES.import);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      `${new PrivateDestinationError("bank-statements", { url: statementUrl, removed: true }).message} ${statementUrl}\n`,
    );
    const deletion = requests.find(({ method }) => method === "DELETE");
    expect(deletion?.url).toBe(statementUrl);
    expect(deletion?.headers.get("if-match")).toBe('"v1"');
    expect(pod.get(statementUrl)).toBeUndefined();
  });

  it.each([
    "PUT",
    "HEAD",
  ] as const)("finishes a private write and reports its refusal after CLI cancellation during %s", async (cancelAt) => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "bank.csv");
    await writeFile(file, statement);
    const controller = new AbortController();
    const stderr = vi.fn();
    const stdout = vi.fn();
    let payloadWritten = false;
    const podTransport: typeof fetch = async (input, init) => {
      if (String(input) !== statementUrl) return transport(input, init);
      if (init?.method === cancelAt && (cancelAt === "PUT" || payloadWritten)) controller.abort();
      init?.signal?.throwIfAborted();
      const response = await transport(input, init);
      if (init?.method === "PUT") {
        payloadWritten = true;
        await seedPublicRead(pod.fetch, statementUrl, false);
      }
      return response;
    };
    expect(
      await runCli(["import", "bank-statements", "--file", file], {
        configPath: path,
        podTransport,
        stdout,
        stderr,
        signal: controller.signal,
      }),
    ).toBe(EXIT_CODES.import);
    expect(stderr).toHaveBeenCalledExactlyOnceWith(
      `${new PrivateDestinationError("bank-statements", { url: statementUrl, removed: true }).message} ${statementUrl}\n`,
    );
    expect(stdout).not.toHaveBeenCalled();
    expect(requests).toContainEqual(expect.objectContaining({ method: "HEAD", url: statementUrl }));
    expect(requests.slice(-2)).toMatchObject([
      { method: "DELETE", url: statementUrl },
      { method: "HEAD", url: statementUrl },
    ]);
    expect(pod.get(statementUrl)).toBeUndefined();
  });

  it("finishes confirmation of an owner-private PUT before reporting CLI cancellation", async () => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const file = join(path, "..", "bank.csv");
    await writeFile(file, statement);
    const controller = new AbortController();
    const stdout = vi.fn();
    const stderr = vi.fn();
    const confirmPrivateWrite = vi.fn<NonNullable<CliOptions["confirmPrivateWrite"]>>(
      async ({ fetch, url, signal }) => {
        expect(signal).toBeUndefined();
        expect(controller.signal.aborted).toBe(true);
        return (await fetch(url, { method: "HEAD" })).status === 200;
      },
    );
    expect(
      await runCli(["import", "bank-statements", "--file", file], {
        configPath: path,
        podTransport: async (input, init) => {
          if (String(input) === statementUrl && init?.method === "PUT") controller.abort();
          init?.signal?.throwIfAborted();
          return transport(input, init);
        },
        signal: controller.signal,
        async verifyPrivateDestination({ signal }) {
          expect(signal).toBe(controller.signal);
          return true;
        },
        confirmPrivateWrite,
        stdout,
        stderr,
      }),
    ).toBe(EXIT_CODES.cancelled);
    expect(confirmPrivateWrite).toHaveBeenCalledTimes(1);
    expect(stderr).toHaveBeenCalledExactlyOnceWith("Import cancelled.\n");
    expect(stdout).not.toHaveBeenCalled();
    expect(pod.get(statementUrl)).toBeDefined();
    expect(pod.get(`${bankContainer}state.json`)).toBeUndefined();
    expect(requests.some(({ method }) => method === "DELETE")).toBe(false);
  });

  it.each([
    "file",
    "API",
  ] as const)("replays the same WHOOP %s batch after payload confirmation fails", async (mode) => {
    const { pod, transport, requests } = fixturePod();
    const path = await configPath();
    const stateUrl = `${TEST_POD_ROOT}integrations/whoop/state.json`;
    const provenance = `${TEST_POD_ROOT}integrations/whoop/_provenance.ttl`;
    const args = ["import", "whoop"];
    if (mode === "file") {
      const adapter = createWhoopFileAdapter(2);
      vi.spyOn(whoopFileAdapter, "importFile").mockImplementation(adapter.importFile);
      const file = join(path, "..", "sleeps.csv");
      await writeFile(
        file,
        "Sleep onset,Wake onset,Asleep duration (min)\n" +
          [1, 2, 3]
            .map((day) => `2026-06-0${day}T22:00:00Z,2026-06-0${day + 1}T06:00:00Z,450`)
            .join("\n"),
      );
      args.push("--file", file);
    } else {
      const adapter = createWhoopAdapter({ maxItems: 1, maxRequests: 50 });
      vi.spyOn(whoopAdapter, "import").mockImplementation(adapter.import);
    }
    const fixtures = fixtureFetch("whoop", whoopAdapter.fixtures());
    const sourceFetch = vi.fn<typeof fetch>(async (input, init) =>
      String(input).endsWith("/cycle/101") ? Response.json(CYCLE) : fixtures(input, init),
    );
    const stdout = vi.fn();
    const stderr = vi.fn();
    const opts = {
      configPath: path,
      podTransport: transport,
      sourceAuth: { fetch: sourceFetch },
      stdout,
      stderr,
      ...privateDestinationChecks,
    };
    expect(await runCli(args, opts)).toBe(EXIT_CODES.success);
    const previous = pod.get(stateUrl);
    const previousProvenance = pod.get(provenance);
    resetObservations();
    expect(
      await runCli(args, {
        ...opts,
        confirmPrivateWrite: async ({ url }) => !url.includes("/health/"),
      }),
    ).toBe(EXIT_CODES.import);
    const failedPayload = requests.find(
      ({ method, url }) => method === "PUT" && url.includes("/health/"),
    );
    if (!failedPayload) throw new Error("Expected a WHOOP payload write");
    expect(stderr).toHaveBeenCalledWith(expect.stringContaining(failedPayload.url));
    expect(stdout).not.toHaveBeenCalled();
    expect(requests.filter(({ method }) => method === "PUT").map(({ url }) => url)).toEqual([
      `${stateUrl}.acl`,
      failedPayload.url,
    ]);
    expect(pod.get(stateUrl)).toBe(previous);
    expect(pod.get(provenance)).toBe(previousProvenance);
    const failedSourceRequests = sourceFetch.mock.calls.map(([url]) => String(url));
    resetObservations();
    expect(await runCli(args, opts)).toBe(EXIT_CODES.success);
    expect(
      requests.find(({ method, url }) => method === "PUT" && url.includes("/health/"))?.url,
    ).toBe(failedPayload.url);
    expect(
      sourceFetch.mock.calls.map(([url]) => String(url)).slice(0, failedSourceRequests.length),
    ).toEqual(failedSourceRequests);
    expect(pod.get(stateUrl)).not.toBe(previous);

    function resetObservations() {
      requests.length = 0;
      sourceFetch.mockClear();
      stdout.mockClear();
      stderr.mockClear();
    }
  });
});

describe("CLI bank statement options", () => {
  const Bank = `${TEST_POD_ROOT}integrations/bank-statements/finance/bank/`;
  /** Account folders under finance/bank/, e.g. `hsbc-uk-<sha256>`. */
  function accountFolders(pod: ReturnType<typeof createMemoryPod>): string[] {
    return [
      ...new Set(
        pod
          .urls()
          .filter((url) => url.startsWith(Bank))
          .map((url) => url.slice(Bank.length).split("/")[0] as string),
      ),
    ].sort();
  }
  async function exportFile(dir: string, name: string, text: string): Promise<string> {
    const file = join(dir, "..", name);
    await writeFile(file, text);
    return file;
  }

  it("imports a headerless HSBC UK export with --format hsbc-uk and --account-label", async () => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const file = await exportFile(path, "hsbc.csv", HSBC);
    const stdout = vi.fn(),
      stderr = vi.fn();
    expect(
      await runCli(
        [
          "import",
          "bank-statements",
          "--file",
          file,
          "--format",
          "hsbc-uk",
          "--account-label",
          "Everyday HSBC",
        ],
        { configPath: path, podTransport: transport, stdout, stderr, ...privateDestinationChecks },
      ),
    ).toBe(0);
    expect(stderr).not.toHaveBeenCalled();
    const [folder] = accountFolders(pod);
    expect(accountFolders(pod)).toEqual([expect.stringMatching(/^hsbc-uk-[0-9a-f]{64}$/)]);
    expect(pod.get(`${Bank}${folder}/account.ttl`)).toContain("Everyday HSBC");
    const month = pod.get(`${Bank}${folder}/2026-07.ttl`) ?? "";
    expect(month).toContain("Synthetic shop, main branch");
    expect(month).toContain("Synthetic credit");
    const saved = JSON.parse(
      pod.get(`${TEST_POD_ROOT}integrations/bank-statements/state.json`) ?? "{}",
    );
    expect(saved).toMatchObject({ lastOutcome: "success", counts: { skipped: 0 } });
    expect(stdout).toHaveBeenCalledWith(expect.stringContaining("Imported bank-statements:"));
  });

  it("writes nothing for the same HSBC export without the bank flags", async () => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const file = await exportFile(path, "hsbc.csv", HSBC);
    await runCli(["import", "bank-statements", "--file", file], {
      configPath: path,
      podTransport: transport,
      ...privateDestinationChecks,
      stdout: vi.fn(),
      stderr: vi.fn(),
    });
    expect(accountFolders(pod)).toEqual([]);
  });

  it("keeps two Monzo exports in separate account folders when their labels differ", async () => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const options = {
      configPath: path,
      podTransport: transport,
      stdout: vi.fn(),
      stderr: vi.fn(),
      ...privateDestinationChecks,
    };
    for (const [name, label] of [
      ["joint.csv", "Joint account"],
      ["personal.csv", "Personal account"],
    ] as const) {
      const file = await exportFile(path, name, MONZO);
      expect(
        await runCli(
          [
            "import",
            "bank-statements",
            "--file",
            file,
            "--format",
            "auto",
            "--account-label",
            label,
          ],
          options,
        ),
      ).toBe(0);
    }
    const folders = accountFolders(pod);
    expect(folders).toEqual([
      expect.stringMatching(/^monzo-[0-9a-f]{64}$/),
      expect.stringMatching(/^monzo-[0-9a-f]{64}$/),
    ]);
    const labels = folders.map((folder) => pod.get(`${Bank}${folder}/account.ttl`) ?? "");
    expect(labels.filter((doc) => doc.includes("Joint account"))).toHaveLength(1);
    expect(labels.filter((doc) => doc.includes("Personal account"))).toHaveLength(1);
    for (const folder of folders)
      expect(pod.get(`${Bank}${folder}/2026-07.ttl`)).toContain("Synthetic shop");
    // Without labels the same two exports share one Monzo account folder.
    const unlabelled = fixturePod();
    for (const name of ["joint.csv", "personal.csv"])
      expect(
        await runCli(["import", "bank-statements", "--file", join(path, "..", name)], {
          ...options,
          podTransport: unlabelled.transport,
        }),
      ).toBe(0);
    expect(accountFolders(unlabelled.pod)).toHaveLength(1);
  });

  it("parses --format auto as detection and an explicit format as the adapter's csvFormat", () => {
    expect(
      parseImportArgs(["import", "bank-statements", "--file", "a.csv", "--format", "auto"]),
    ).toEqual({ id: "bank-statements", file: "a.csv", since: false, bank: {} });
    expect(
      parseImportArgs([
        "import",
        "bank-statements",
        "--account-label",
        "Credit card",
        "--format",
        "monzo",
        "--file",
        "a.csv",
      ]),
    ).toEqual({
      id: "bank-statements",
      file: "a.csv",
      since: false,
      bank: { csvFormat: "monzo", accountLabel: "Credit card" },
    });
    expect(parseImportArgs(["import", "bank-statements", "--file", "a.csv"])).toEqual({
      id: "bank-statements",
      file: "a.csv",
      since: false,
    });
  });

  const privateLabel = "synthetic-private-label";
  it.each(
    [
      [["--format", "hsbc"], /--format must be one of: auto, revolut, hsbc-uk, monzo, starling/],
      [["--format", "ofx"], /--format must be one of/],
      [["--format", "HSBC-UK", "--account-label", privateLabel], /--format must be one of/],
      [["--format", "hsbc-uk"], /requires --account-label/],
      [["--account-label", " \t "], /visible text/],
      [["--account-label", "\u0001\u0002"], /visible text/],
      [["--account-label", `${privateLabel}${"x".repeat(257)}`], /at most 256 characters/],
      [["--account-label"], /Usage/],
      [["--account-label", "--format", "monzo"], /Usage/],
      [["--format", "monzo", "--format", "starling"], /Usage/],
      [["--account-label", "One", "--account-label", "Two"], /Usage/],
      [[`--account-label=${privateLabel}`], /Usage/],
      [["--format=monzo"], /Usage/],
      [["--account-label", `--${privateLabel}`], /Usage/],
      [["--account-label", "\u200B"], /visible text/],
      [["--account-label", "\u202E\u200D"], /visible text/],
      [["--account-label", `${privateLabel}\u202E`], /visible text/],
      [["--account-label", `${privateLabel}\uFDD0`], /visible text/],
      [["--account-label", `${privateLabel}\uD800`], /visible text/],
      [["--account-label", `${privateLabel} `.repeat(300)], /visible text/],
      [["--account-label", `${privateLabel}${"\u{1F600}".repeat(257)}`], /at most 256 characters/],
    ].map(([flags, message]) => ({ flags: flags as string[], message: message as RegExp })),
  )("rejects invalid bank values without Pod I/O: $flags", async ({ flags, message }) => {
    const { pod, transport } = fixturePod();
    const path = await configPath();
    const file = await exportFile(path, "hsbc.csv", HSBC);
    const podTransport = vi.fn(transport);
    const stderr = vi.fn();
    const stdout = vi.fn();
    const before = pod.urls();
    expect(
      await runCli(["import", "bank-statements", "--file", file, ...flags], {
        configPath: path,
        podTransport,
        stdout,
        stderr,
      }),
    ).toBe(EXIT_CODES.config);
    expect(stderr).toHaveBeenCalledWith(expect.stringMatching(message));
    expect(JSON.stringify([stderr.mock.calls, stdout.mock.calls])).not.toContain(privateLabel);
    expect(podTransport).not.toHaveBeenCalled();
    expect(pod.urls()).toEqual(before);
  });

  it.each(
    [
      ["import", "netflix", "--file", "a.csv", "--format", "monzo"],
      ["import", "netflix", "--file", "a.csv", "--account-label", "Mine"],
      ["import", "spotify", "--account-label", "Mine"],
      ["import", "bank-statements", "--format", "monzo"],
      ["import", "bank-statements", "--account-label", "Mine"],
    ].map((args) => ({ args })),
  )("rejects bank flags for other connectors or without --file: $args", async ({ args }) => {
    expect(() => parseImportArgs(args)).toThrow(
      /only supported for bank-statements --file imports/,
    );
    const podTransport = vi.fn();
    expect(
      await runCli(args, {
        configPath: await configPath(),
        podTransport,
        stdout: vi.fn(),
        stderr: vi.fn(),
      }),
    ).toBe(EXIT_CODES.config);
    expect(podTransport).not.toHaveBeenCalled();
  });

  it("accepts 256 emoji as a label (the limit counts code points)", () => {
    const accountLabel = "\u{1F600}".repeat(256);
    expect(
      parseImportArgs([
        "import",
        "bank-statements",
        "--file",
        "a.csv",
        "--account-label",
        accountLabel,
      ]).bank,
    ).toEqual({ accountLabel });
  });

  it("rejects an invalid bank option before reading the config file", async () => {
    const dir = await mkdtemp(join(tmpdir(), "pod-connectors-missing-"));
    const missing = join(dir, "no-such-config.json");
    try {
      for (const flags of [
        ["--format", "hsbc"],
        ["--format", "hsbc-uk"],
        ["--account-label", "\u200B"],
        ["--account-label=Joint"],
      ]) {
        const podTransport = vi.fn();
        const stderr = vi.fn();
        expect(
          await runCli(["import", "bank-statements", "--file", join(dir, "a.csv"), ...flags], {
            configPath: missing,
            podTransport,
            stdout: vi.fn(),
            stderr,
          }),
        ).toBe(EXIT_CODES.config);
        const message = String(stderr.mock.calls[0]?.[0]);
        // The bank diagnostic, not the config reader's: parsing ran first.
        expect(message).toMatch(/--format|--account-label|Usage/);
        expect(message).not.toContain(missing);
        expect(message).not.toMatch(/config/i);
        expect(podTransport).not.toHaveBeenCalled();
      }
      // The same command with valid flags does reach the (missing) config file.
      const stderr = vi.fn();
      expect(
        await runCli(
          ["import", "bank-statements", "--file", join(dir, "a.csv"), "--format", "monzo"],
          { configPath: missing, podTransport: vi.fn(), stdout: vi.fn(), stderr },
        ),
      ).toBe(EXIT_CODES.config);
      expect(String(stderr.mock.calls[0]?.[0])).toMatch(/^Cannot load config/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("documents the bank options in --help", async () => {
    const stdout = vi.fn();
    expect(await runCli(["--help"], { stdout, stderr: vi.fn() })).toBe(0);
    const help = String(stdout.mock.calls[0]?.[0]);
    expect(help).toContain("--format <auto|revolut|hsbc-uk|monzo|starling>");
    expect(help).toContain("--account-label <text>");
    expect(help).toContain("Only Revolut, HSBC UK, Monzo and Starling CSV exports use it");
    expect(help).toContain("OFX/QFX and generic CSV");
    expect(help).toContain("--flag=value and values starting with -- are rejected");
  });
});

describe("CLI encrypted refresh vault", () => {
  const encodedKey = Buffer.alloc(32, 23).toString("base64");
  const account = "synthetic-work";
  async function vaultFixture() {
    const path = await configPath();
    await writeFile(
      path,
      JSON.stringify({
        ...config,
        connectors: { spotify: { clientId: "source-client", account } },
      }),
    );
    const directory = path + ".vault";
    const vault = new ConnectorTokenVault(
      await importVaultKey(encodedKey),
      new FileVaultStore(directory),
    );
    await vault.put(
      { connectorId: "spotify", account },
      { refreshToken: "first-refresh", obtainedAt: 1 },
    );
    return { path, directory, vault, key: { connectorId: "spotify", account } };
  }
  it("reuses and rotates a persisted refresh credential across commands without interactive login", async () => {
    const { path, directory, vault, key } = await vaultFixture();
    const { transport } = fixturePod();
    const interactive = vi.spyOn(loopback, "authorizeLoopback");
    const api = fixtureFetch("spotify", spotifyAdapter.fixtures());
    let refreshes = 0;
    const source: typeof fetch = async (input, init) => {
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint) {
        expect(new URLSearchParams(String(init?.body)).get("refresh_token")).toBe(
          refreshes++ ? "rotated-refresh" : "first-refresh",
        );
        expect(new Headers(init?.headers).has("authorization")).toBe(false);
        return Response.json({
          access_token: "synthetic-access",
          refresh_token: "rotated-refresh",
          expires_in: 60,
        });
      }
      expect(new Headers(init?.headers).get("authorization")).toBe("Bearer synthetic-access");
      return api(input, init);
    };
    const error = vi.fn();
    for (let index = 0; index < 2; index++)
      expect(
        await runCli(["import", "spotify", "--vault", directory], {
          configPath: path,
          vaultKey: encodedKey,
          podTransport: transport,
          sourceTransport: source,
          stdout: vi.fn(),
          stderr: error,
        }),
      ).toBe(0);
    expect(refreshes).toBe(2);
    expect(interactive).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect((await vault.get(key))?.refreshToken).toBe("rotated-refresh");
  });
  it("deletes invalid_grant, reports reauthorise with exit 3, and does not open login automatically", async () => {
    const { path, directory, vault, key } = await vaultFixture();
    const { transport } = fixturePod();
    const error = vi.fn();
    const interactive = vi.spyOn(loopback, "authorizeLoopback");
    expect(
      await runCli(["import", "spotify", "--vault", directory], {
        configPath: path,
        vaultKey: encodedKey,
        podTransport: transport,
        sourceTransport: async () =>
          Response.json({ error: "invalid_grant", error_description: encodedKey }, { status: 400 }),
        stdout: vi.fn(),
        stderr: error,
      }),
    ).toBe(3);
    expect(await vault.get(key)).toBeUndefined();
    expect(interactive).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("Reconnect this source account.\n");
  });
  it.each([
    true,
    false,
  ])("recovers an unreadable record after key rotation only through login (interactive: %s)", async (interactive) => {
    const { path, directory, vault, key } = await vaultFixture();
    const rotatedKey = Buffer.alloc(32, 24).toString("base64");
    const { transport } = fixturePod();
    const api = fixtureFetch("spotify", spotifyAdapter.fixtures());
    const grants: (string | null)[] = [];
    const source: typeof fetch = async (input, init) => {
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint) {
        grants.push(new URLSearchParams(String(init?.body)).get("grant_type"));
        return Response.json({
          access_token: "synthetic-access",
          refresh_token: "fresh-refresh",
          expires_in: 60,
        });
      }
      return api(input, init);
    };
    const opened = vi.fn(async (url: string) => {
      const auth = new URL(url);
      const redirect = new URL(auth.searchParams.get("redirect_uri") as string);
      redirect.searchParams.set("state", auth.searchParams.get("state") as string);
      redirect.searchParams.set("code", "synthetic-code");
      await new Promise<void>((resolve, reject) => {
        get(redirect, (response) => {
          response.resume();
          response.on("end", resolve);
        }).on("error", reject);
      });
    });
    const error = vi.fn();
    expect(
      await runCli(["import", "spotify", "--vault", directory], {
        configPath: path,
        vaultKey: rotatedKey,
        podTransport: transport,
        sourceTransport: source,
        openAuthorizationUrl: opened,
        interactiveLogin: interactive,
        stdout: vi.fn(),
        stderr: error,
      }),
    ).toBe(interactive ? 0 : 3);
    const rotated = new ConnectorTokenVault(
      await importVaultKey(rotatedKey),
      new FileVaultStore(directory),
    );
    if (interactive) {
      // The code exchange replaced the record without decrypting the old ciphertext.
      expect(grants).toEqual(["authorization_code"]);
      expect(opened).toHaveBeenCalledTimes(1);
      expect(error).not.toHaveBeenCalled();
      expect((await rotated.get(key))?.refreshToken).toBe("fresh-refresh");
      await expect(vault.get(key)).rejects.toMatchObject({ name: "ConnectorVaultError" });
    } else {
      expect(grants).toEqual([]);
      expect(opened).not.toHaveBeenCalled();
      expect(error).toHaveBeenCalledWith("Reconnect this source account.\n");
      expect(JSON.stringify(error.mock.calls)).not.toContain(rotatedKey);
      await expect(rotated.get(key)).rejects.toMatchObject({ name: "ConnectorVaultError" });
      expect((await vault.get(key))?.refreshToken).toBe("first-refresh");
    }
  });
  it("never starts login for a missing credential when interactive login is disabled", async () => {
    const path = await configPath();
    const { transport } = fixturePod();
    const interactive = vi.spyOn(loopback, "authorizeLoopback");
    const error = vi.fn();
    expect(
      await runCli(["import", "spotify"], {
        configPath: path,
        podTransport: transport,
        sourceTransport: vi.fn(),
        interactiveLogin: false,
        stdout: vi.fn(),
        stderr: error,
      }),
    ).toBe(3);
    expect(interactive).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith("Reconnect this source account.\n");
  });
  it.each([
    "directory",
    "key",
  ])("requires a key for --vault and warns for a key alone: %s", async (setting) => {
    const path = await configPath();
    const { transport } = fixturePod();
    const interactive = vi.spyOn(loopback, "authorizeLoopback").mockResolvedValue({
      accessToken: "fixture",
      tokenType: "Bearer",
      refreshToken: "must-not-save",
    });
    vi.stubEnv("CONNECTOR_VAULT_KEY", "");
    const stderr = vi.fn();
    expect(
      await runCli(
        ["import", "spotify", ...(setting === "directory" ? ["--vault", path + ".vault"] : [])],
        {
          configPath: path,
          ...(setting === "key" ? { vaultKey: encodedKey } : {}),
          podTransport: transport,
          sourceTransport: fixtureFetch("spotify", spotifyAdapter.fixtures()),
          stdout: vi.fn(),
          stderr,
        },
      ),
    ).toBe(setting === "directory" ? 2 : 0);
    expect(interactive).toHaveBeenCalledTimes(setting === "directory" ? 0 : 1);
    expect(stderr).toHaveBeenCalledWith(
      setting === "directory"
        ? "--vault requires CONNECTOR_VAULT_KEY.\n"
        : "CONNECTOR_VAULT_KEY supplied without --vault; refresh credentials remain in memory.\n",
    );
    await expect(fsPromises.stat(path + ".vault")).rejects.toMatchObject({ code: "ENOENT" });
    vi.unstubAllEnvs();
  });
  it("removes CONNECTOR_VAULT_KEY from the process environment right after reading it", async () => {
    const { path, directory, vault, key } = await vaultFixture();
    const { transport } = fixturePod();
    vi.stubEnv("CONNECTOR_VAULT_KEY", encodedKey);
    let during: string | undefined = "unread";
    const source: typeof fetch = async (input, init) => {
      during = process.env.CONNECTOR_VAULT_KEY;
      if (String(input) === spotifyAdapter.oauth?.tokenEndpoint)
        return Response.json({ access_token: "synthetic-access", refresh_token: "next" });
      return fixtureFetch("spotify", spotifyAdapter.fixtures())(input, init);
    };
    try {
      expect(
        await runCli(["import", "spotify", "--vault", directory], {
          configPath: path,
          podTransport: transport,
          sourceTransport: source,
          stdout: vi.fn(),
          stderr: vi.fn(),
        }),
      ).toBe(0);
      expect(during).toBeUndefined();
      expect("CONNECTOR_VAULT_KEY" in process.env).toBe(false);
      // The key read from the environment was still used for the vault.
      expect((await vault.get(key))?.refreshToken).toBe("next");
    } finally {
      vi.unstubAllEnvs();
    }
  });
  it("rejects an invalid supplied key without exposing it in CLI diagnostics", async () => {
    const path = await configPath();
    const { transport } = fixturePod();
    const error = vi.fn();
    expect(
      await runCli(["import", "spotify", "--vault", path + ".vault"], {
        configPath: path,
        vaultKey: "sensitive-invalid-key",
        podTransport: transport,
        stdout: vi.fn(),
        stderr: error,
      }),
    ).toBe(2);
    expect(error).toHaveBeenCalledWith("Cannot initialize connector vault.\n");
  });
  it("parses --vault once and advertises the environment key in help", async () => {
    expect(parseImportArgs(["import", "spotify", "--vault", "/tmp/private"])).toEqual({
      id: "spotify",
      since: false,
      file: undefined,
      vault: "/tmp/private",
    });
    for (const flags of [["--vault"], ["--vault", "--since"], ["--vault", "a", "--vault", "b"]])
      expect(() => parseImportArgs(["import", "spotify", ...flags])).toThrow();
    const stdout = vi.fn();
    await runCli(["--help"], { stdout });
    expect(stdout.mock.calls[0]?.[0]).toContain("CONNECTOR_VAULT_KEY");
  });
});
