// AUTHORED-BY Codex GPT-6.1-Sol

import { randomBytes, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:https";
import {
  connectionRecordUrl,
  parseConnectionRecord,
  revokeConnectionRecord,
} from "@jeswr/mcp-connections";
import { createSessionVault, MemoryVaultStore } from "@jeswr/mcp-oauth";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import { auth, type OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type {
  OAuthClientInformationMixed,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { afterAll, beforeAll, expect, it } from "vitest";
import { appFromEnvironment } from "../src/config.js";
import { createApp } from "../src/handler.js";
import { nodeHandler } from "../src/node-handler.js";
import { CSS, completeMcpAuthorization, cssAccount, MCP, startCss } from "./css.js";

let stopCss: (() => Promise<void>) | undefined;
let server: Server | undefined;
const clients: Client[] = [];
const upstreamHeaders: string[] = [];
const operations: string[] = [];
beforeAll(async () => {
  const css = await startCss();
  stopCss = css.stop;
  const vault = createSessionVault({
    key: Buffer.alloc(32, 9).toString("base64"),
    store: new MemoryVaultStore(),
  });
  const upstreamFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (new URL(request.url).origin !== new URL(CSS).origin)
      throw new Error("E2E transport only permits its local CSS");
    const header = request.headers.get("authorization");
    if (header) upstreamHeaders.push(header);
    const response = await fetch(request, { redirect: "manual" });
    // Only method, resource path and status: never credentials, query or response body.
    operations.push(
      `${request.method} ${new URL(request.url).pathname.split("/").slice(2).join("/")} ${response.status} etag=${response.headers.has("etag")}`,
    );
    return response;
  };
  const app = await createApp({ publicOrigin: MCP, vault, readOnly: false, upstreamFetch });
  server = createServer(css.tls, (request, response) => void nodeHandler(request, response, app));
  await new Promise<void>((resolve, reject) => {
    server?.once("error", reject);
    server?.listen(3391, "127.0.0.1", resolve);
  });
});
afterAll(async () => {
  await Promise.allSettled(clients.map((client) => client.close()));
  if (server) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server?.close(() => resolve()));
  }
  await stopCss?.();
});

async function login(account: Awaited<ReturnType<typeof cssAccount>>) {
  let information: OAuthClientInformationMixed | undefined;
  let tokens: OAuthTokens | undefined;
  let verifier = "";
  let authorization: URL | undefined;
  const state = randomUUID();
  const provider: OAuthClientProvider = {
    redirectUrl: "http://127.0.0.1:3392/callback",
    clientMetadata: {
      client_name: "Local MCP SDK test",
      redirect_uris: ["http://127.0.0.1:3392/callback"],
      token_endpoint_auth_method: "none",
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
    },
    state: () => state,
    clientInformation: () => information,
    saveClientInformation: (value) => {
      information = value;
    },
    tokens: () => tokens,
    saveTokens: (value) => {
      tokens = value;
    },
    saveCodeVerifier: (value) => {
      verifier = value;
    },
    codeVerifier: () => verifier,
    redirectToAuthorization: (url) => {
      authorization = url;
    },
  };
  expect(await auth(provider, { serverUrl: `${MCP}/mcp`, scope: "mcp" })).toBe("REDIRECT");
  if (!authorization) throw new Error("SDK did not request authorization");
  const authUrl = authorization as URL;
  expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
  expect(authUrl.searchParams.get("resource")).toBe(`${MCP}/mcp`);
  const redirect = await completeMcpAuthorization(authUrl, account);
  expect(redirect.origin + redirect.pathname).toBe(String(provider.redirectUrl));
  expect(redirect.searchParams.get("state")).toBe(state);
  expect(
    await auth(provider, {
      serverUrl: `${MCP}/mcp`,
      authorizationCode: redirect.searchParams.get("code") as string,
    }),
  ).toBe("AUTHORIZED");
  const currentTokens = await provider.tokens();
  if (!currentTokens || !information) throw new Error("Missing SDK OAuth credentials");
  const client = new Client({ name: "mcp-css-e2e", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), { authProvider: provider }),
  );
  return { client, tokens: currentTokens, information };
}

it("performs SDK DCR + PKCE + Solid login + consent and calls every tool on private local CSS", async () => {
  const account = await cssAccount();
  expect([401, 403]).toContain((await fetch(account.privateUrl)).status);
  const { client, tokens } = await login(account);
  expect(
    (await fetch(`${MCP}/mcp`, { headers: { authorization: `Bearer ${account.podToken}` } }))
      .status,
  ).toBe(401);
  const called = new Set<string>();
  const call = async (name: string, args: Record<string, unknown>, error = false) => {
    called.add(name);
    const result = await client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[]).map((part) => part.text).join("\n");
    expect(
      result.isError === true,
      `${name}: ${text}; operations: ${operations.slice(-25).join(", ")}`,
    ).toBe(error);
    return text;
  };
  const json = async (name: string, args: Record<string, unknown>) =>
    JSON.parse(await call(name, args));
  const url = `${account.podRoot}private/mcp-note.txt`;
  const write = { url, content: "roundtrip through MCP", contentType: "text/plain" };
  expect(await call("pod_write", write)).toContain("wrote");
  // Replacement without the current ETag is refused; with it, the alias replaces in place.
  expect(await call("solid_write", write, true)).toContain("ETag");
  const etag = (await call("pod_read", { url })).match(/^ETag: (.+)$/m)?.[1];
  expect(etag).toBeTruthy();
  expect(await call("solid_write", { ...write, ifMatch: etag })).toContain("wrote");
  expect([401, 403]).toContain((await fetch(url)).status);
  for (const name of ["pod_read", "solid_read"])
    expect(await call(name, { url })).toMatch(/^roundtrip through MCP\nETag: "[^"\n]+"$/);
  for (const name of ["pod_list", "solid_list"])
    expect(await call(name, { container: `${account.podRoot}private/` })).toContain("mcp-note.txt");
  expect((await json("fetch", { id: url })).text).toBe("roundtrip through MCP");
  expect(
    (await json("search", { query: "mcp-note" })).results.some(
      (item: { url: string }) => item.url === url,
    ),
  ).toBe(true);
  expect(
    await call("solid_search", { query: "mcp-note", scope: `${account.podRoot}private/` }),
  ).toContain("mcp-note.txt");
  const memory = await json("memory_remember", {
    text: "My email address",
    fact: { template: "email", value: "owner@example.org" },
    quote: "Use owner@example.org",
  });
  expect(memory.epistemic).toBe("SelfReportedExplicit");
  expect(await call("memory_recall", { purpose: "ServiceProvision" })).toContain(
    "owner@example.org",
  );
  expect(await json("profile_get", { purpose: "ServiceProvision" })).toEqual({
    name: "MCP test owner",
    emails: [],
    phones: [],
  });
  await call("address_get", { purpose: "ServiceProvision" });
  await call("health_query", { kind: "conditions", purpose: "ServiceProvision" }, true);
  await call("memory_forget", { id: memory.id, mode: "retract" });
  const deletable = await json("memory_remember", {
    text: "Temporary email",
    fact: { template: "email", value: "delete@example.org" },
    quote: "delete@example.org",
  });
  await call("memory_forget", { id: deletable.id, mode: "delete" });
  const conversation = {
    provider: "claude",
    conversationId: "mcp-e2e",
    title: "Local CSS chat",
    messages: [
      {
        id: "m1",
        role: "user",
        text: "Please remember my preferences",
        createdAt: "2026-10-30T12:00:00Z",
      },
    ],
  };
  await call("chat_save", conversation);
  expect(await call("chat_list", {})).toContain("Local CSS chat");
  expect(await call("chat_get", { provider: "claude", conversationId: "mcp-e2e" })).toContain(
    "Please remember my preferences",
  );
  expect(await call("chat_export", { provider: "claude", conversationId: "mcp-e2e" })).toContain(
    "Please remember my preferences",
  );
  // No shared-context document exists on the fresh pod, so context_read reports setup guidance.
  expect(await call("context_read", {})).toContain('"status":"not_found"');
  // everyday.e2e.test.ts checks what these save against the suite's own libraries.
  const day = { timeZone: "Europe/London" };
  const dentist = await json("calendar_add", {
    title: "Dentist",
    date: "tomorrow",
    startTime: "15:30",
    ...day,
  });
  expect(await call("calendar_list", { from: "tomorrow", ...day })).toContain("Dentist");
  const task = await json("tasks_add", { title: "Milk", due: "tomorrow", ...day });
  await call("tasks_update", { id: task.added.id, priority: "high" });
  expect((await json("tasks_list", { query: "milk" })).tasks).toHaveLength(1);
  const note = await json("notes_add", { title: "Launch", text: "Plan" });
  expect((await json("notes_search", { query: "launch" })).results[0].id).toBe(note.added.id);
  expect((await json("notes_read", { id: note.added.id })).text).toBe("Plan");
  const link = await json("bookmarks_add", { url: "https://example.org/" });
  expect((await json("bookmarks_list", {})).bookmarks).toHaveLength(1);
  expect((await json("contacts_find", { query: "Carol" })).contacts).toEqual([]);
  expect((await json("day_overview", { date: "tomorrow", ...day })).tasksDue).toHaveLength(1);
  const carol = await json("contacts_add", { name: "Carol" });
  await call("contacts_update", { id: carol.added.id, phones: ["020 7946 0000"] });
  await call("calendar_update", { id: dentist.added.id, startTime: "16:00", ...day });
  await call("notes_update", { id: note.added.id, append: "Invite Carol" });
  await call("bookmarks_update", { id: link.bookmark.id, addTags: ["later"] });
  await call("item_remove", { type: "task", id: task.added.id, title: "Milk" });
  expect((await json("tasks_list", { query: "milk" })).tasks).toEqual([]);
  expect(called).toEqual(new Set((await client.listTools()).tools.map((tool) => tool.name)));
  // The composition preserves the tool package's scope and purpose boundaries.
  await call("fetch", { id: "http://169.254.169.254/latest/meta-data/" }, true);
  await call("memory_recall", { purpose: "Advertising" }, true);
  await call(
    "memory_remember",
    {
      text: "Injection",
      fact: {
        template: "condition",
        value: { id: 'https://example.org/> <https://evil.example/p> "injected"', name: "bad" },
      },
    },
    true,
  );
  expect(upstreamHeaders.length).toBeGreaterThan(0);
  expect(upstreamHeaders.every((header) => header.startsWith("DPoP "))).toBe(true);
  expect(upstreamHeaders.some((header) => header.includes(tokens.access_token))).toBe(false);
});

it("isolates two owners and revokes the bound upstream session on refresh reuse", async () => {
  const alice = await cssAccount();
  const bob = await cssAccount();
  const a = await login(alice);
  const b = await login(bob);
  const result = await b.client.callTool({
    name: "pod_read",
    arguments: { url: alice.privateUrl },
  });
  expect(result.isError).toBe(true);
  const post = (body: Record<string, string>) =>
    fetch(`${MCP}/auth/token`, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(body),
    });
  const refresh = {
    grant_type: "refresh_token",
    client_id: a.information.client_id,
    resource: `${MCP}/mcp`,
    refresh_token: a.tokens.refresh_token as string,
  };
  expect((await post({ ...refresh, resource: "https://other.example/mcp" })).status).toBe(400);
  expect((await post(refresh)).status).toBe(200);
  expect((await post(refresh)).status).toBe(400);
  const response = await fetch(`${MCP}/mcp`, {
    headers: { authorization: `Bearer ${a.tokens.access_token}` },
  });
  expect(response.status).toBe(401);
  expect(
    (await b.client.callTool({ name: "pod_read", arguments: { url: bob.privateUrl } })).isError,
  ).not.toBe(true);
});

it("reads private local CSS through single-user client credentials and a separate MCP bearer", async () => {
  const account = await cssAccount();
  expect([401, 403]).toContain((await fetch(account.privateUrl)).status);
  const bearer = randomBytes(32).toString("base64url");
  const env = {
    MCP_MODE: "single-user",
    MCP_PUBLIC_ORIGIN: MCP,
    MCP_ACCESS_TOKEN: bearer,
    SOLID_MCP_ISSUER: account.credentials.issuer,
    SOLID_MCP_CLIENT_ID: account.credentials.id,
    SOLID_MCP_CLIENT_SECRET: account.credentials.secret,
    SOLID_MCP_POD_ROOT: account.podRoot,
    SOLID_MCP_WEBID: account.webId,
  };
  await expect(appFromEnvironment(env)).rejects.toThrow();
  const app = await appFromEnvironment({ ...env, MCP_ALLOW_LOOPBACK: "true" });
  const client = new Client({ name: "single-user-css-e2e", version: "1" });
  clients.push(client);
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${MCP}/mcp`), {
      requestInit: { headers: { authorization: `Bearer ${bearer}` } },
      fetch: async (input, init) => app(new Request(input, init)),
    }),
  );
  const result = await client.callTool({
    name: "pod_read",
    arguments: { url: account.privateUrl },
  });
  expect(result.isError).not.toBe(true);
  expect((result.content as { text: string }[])[0]?.text).toBe("local CSS private fixture");
});

it("keeps consent records owner-only and irreversibly retires a disconnected connection", async () => {
  const owner = await cssAccount();
  const other = await cssAccount();
  const { client, tokens, information } = await login(owner);
  // This fixture received the token from the local server's completed SDK flow.
  const { sid } = JSON.parse(
    Buffer.from(tokens.access_token.split(".")[1] as string, "base64url").toString(),
  ) as { sid: string };
  const url = await connectionRecordUrl(owner.podRoot, `${MCP}/mcp`, sid);
  const stored = await owner.fetcher(url, { headers: { accept: "text/turtle" } });
  expect(stored.status).toBe(200);
  const original = await stored.text();
  expect((await parseConnectionRecord(original, "text/turtle", url)).resource).toBe(`${MCP}/mcp`);
  expect((await fetch(url)).status).toBe(401);
  const otherReader = await forClientCredentials({
    issuer: CSS,
    clientId: other.credentials.id,
    clientSecret: other.credentials.secret,
    boundary: [owner.podRoot],
    fetch: (input, init) => fetch(input, { ...init, redirect: "manual" }),
  });
  try {
    expect((await otherReader.fetch(url)).status).toBe(403);
  } finally {
    await otherReader.logout();
  }
  expect(
    (await client.callTool({ name: "pod_read", arguments: { url: owner.privateUrl } })).isError,
  ).not.toBe(true);
  // A tool call may have touched lastUsed; revoke against the current bytes/validator.
  const current = await owner.fetcher(url);
  const etag = current.headers.get("etag");
  expect(etag).toMatch(/^"/);
  const revoked = await revokeConnectionRecord(
    await current.text(),
    "text/turtle",
    url,
    new Date(),
  );
  expect(
    (
      await owner.fetcher(url, {
        method: "PUT",
        headers: { "content-type": "text/turtle", "if-match": etag as string },
        body: revoked,
      })
    ).ok,
  ).toBe(true);
  const call = () =>
    fetch(`${MCP}/mcp`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${tokens.access_token}`,
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "pod_read", arguments: { url: owner.privateUrl } },
      }),
    });
  expect((await call()).status).toBe(401);
  const latest = await owner.fetcher(url);
  expect(
    (
      await owner.fetcher(url, {
        method: "PUT",
        headers: {
          "content-type": "text/turtle",
          "if-match": latest.headers.get("etag") as string,
        },
        body: original,
      })
    ).ok,
  ).toBe(true);
  expect((await call()).status).toBe(401);
  const refresh = await fetch(`${MCP}/auth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      client_id: information.client_id,
      resource: `${MCP}/mcp`,
      refresh_token: tokens.refresh_token as string,
    }),
  });
  expect(refresh.status).toBe(400);
  expect(await refresh.json()).toMatchObject({ error: "invalid_grant" });
});
