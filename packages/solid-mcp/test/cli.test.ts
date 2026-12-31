// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLIENT_IRI_REQUIRED } from "../src/output.js";
import { createSolidMcpServer } from "../src/server.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const cli = join(root, "dist/cli.js");
const preload = join(root, "test/fixtures/cli-preload.mjs");
const POD = "https://pod.example/alice/";
const WEBID = `${POD}profile/card#me`;
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "solid-mcp-cli-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});
function env(extra: Record<string, string> = {}) {
  return { PATH: process.env.PATH ?? "", SOLID_MCP_TEST_HOME: home, ...extra };
}
const credentials = {
  SOLID_MCP_POD_ROOT: POD,
  SOLID_MCP_WEBID: WEBID,
  SOLID_MCP_CLIENT_ID: "fixture-id",
  SOLID_MCP_CLIENT_SECRET: "fixture-secret",
  SOLID_MCP_OIDC_ISSUER: "https://issuer.example/",
};
const text = (result: unknown) =>
  (result as { content: Array<{ text: string }> }).content.map((c) => c.text).join("\n");

async function registeredToolNames() {
  // Read the server's complete registry, including fetch-backed tools and aliases.
  const server = createSolidMcpServer({
    podRoot: POD,
    webId: WEBID,
    readOnly: false,
    fetch: async () => {
      throw new Error("Tool listing must not fetch pod data");
    },
  });
  const client = new Client({ name: "registry-client", version: "1" });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  try {
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    const { tools } = await client.listTools();
    return tools.map((tool) => tool.name).sort();
  } finally {
    await client.close();
    await server.close();
  }
}

describe("stdio executable", () => {
  it.each([
    "environment",
    "file",
  ])("logs in from %s and calls every registered tool over stdio", async (source) => {
    const expectedNames = await registeredToolNames();
    if (source === "file") {
      await mkdir(join(home, ".config/solid-mcp"), { recursive: true });
      await writeFile(
        join(home, ".config/solid-mcp/config.json"),
        JSON.stringify({
          podRoot: POD,
          webId: WEBID,
          clientId: "fixture-id",
          clientSecret: "fixture-secret",
          tokenUrl: "https://issuer.example/token",
          readOnly: false,
        }),
        { mode: 0o600 },
      );
    }
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", preload, cli],
      env: env(source === "environment" ? { ...credentials, SOLID_MCP_READONLY: "false" } : {}),
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (chunk) => {
      stderr += chunk.toString();
    });
    const client = new Client({ name: "fixture-client", version: "1" });
    const calledTools = new Set<string>();
    const callTool = async (request: Parameters<Client["callTool"]>[0]) => {
      const result = await client.callTool(request);
      expect(result.isError, `${request.name}: ${text(result)}`).toBeFalsy();
      calledTools.add(request.name);
      return result;
    };
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(expectedNames);
      for (const [listName, readName, searchName, writeName] of [
        ["pod_list", "pod_read", "search", "pod_write"],
        ["solid_list", "solid_read", "solid_search", "solid_write"],
      ] as const) {
        const list = await callTool({ name: listName, arguments: { container: POD } });
        expect(text(list)).toContain(`${POD}note`);
        const read = await callTool({ name: readName, arguments: { url: `${POD}note` } });
        expect(text(read)).toContain("hello fixture");
        const search = await callTool({ name: searchName, arguments: { query: "note" } });
        expect(text(search)).toContain(`${POD}note`);
        await callTool({
          name: writeName,
          arguments: {
            url: `${POD}written-${writeName}`,
            content: "hello fixture",
            contentType: "text/plain",
          },
        });
      }
      const fetched = await callTool({ name: "fetch", arguments: { id: `${POD}note` } });
      expect(JSON.parse(text(fetched))).toMatchObject({ id: `${POD}note`, text: "hello fixture" });
      const stats = await callTool({
        name: "solid_read",
        arguments: { url: `${POD}stats` },
      });
      expect(text(stats)).toContain('"tokens":1');
      expect(text(stats)).toContain('"writes":2');

      const conversation = {
        provider: "codex",
        conversationId: "stdio-fixture",
        title: "Stdio fixture",
        messages: [
          {
            id: "m1",
            role: "user",
            text: "hello chat fixture",
            createdAt: "2026-10-25T12:00:00.000Z",
          },
        ],
      };
      const url = `${POD}private/chats/codex/stdio-fixture/`;
      const saved = await callTool({ name: "chat_save", arguments: conversation });
      expect(JSON.parse(text(saved))).toEqual({ url, saved: 1, skipped: 0 });
      const chats = await callTool({ name: "chat_list", arguments: {} });
      expect(JSON.parse(text(chats))).toEqual({
        conversations: [
          {
            url,
            provider: conversation.provider,
            conversationId: conversation.conversationId,
            title: conversation.title,
            updatedAt: conversation.messages[0]?.createdAt,
            channel: "mcp",
            generatedAtTime: expect.any(String),
          },
        ],
      });
      const chat = await callTool({
        name: "chat_get",
        arguments: { provider: conversation.provider, conversationId: conversation.conversationId },
      });
      expect(JSON.parse(text(chat))).toEqual({
        ...conversation,
        url,
        channel: "mcp",
        generatedAtTime: expect.any(String),
      });
      const exported = await callTool({
        name: "chat_export",
        arguments: { provider: conversation.provider, conversationId: conversation.conversationId },
      });
      expect(JSON.parse(text(exported))).toMatchObject({ url });
      expect(JSON.parse(text(exported)).markdown).toContain(conversation.messages[0]?.text);
      const context = await callTool({ name: "context_read", arguments: {} });
      // The fixture advertises a WAC ACL on every HEAD but serves none, so the context's
      // owner-only protection cannot be proven and no text is returned.
      expect(JSON.parse(text(context))).toEqual({
        status: "untrusted",
        url: `${POD}agent/context/shared-context.md`,
        reason: "acl_unverifiable",
      });
      for (const [name, args, empty] of [
        ["day_overview", {}, "events"],
        ["calendar_list", {}, "events"],
        ["tasks_list", {}, "tasks"],
        ["contacts_find", { query: "Carol" }, "contacts"],
        ["notes_search", {}, "results"],
        ["bookmarks_list", {}, "bookmarks"],
      ] as const) {
        const result = await callTool({ name, arguments: args });
        expect(JSON.parse(text(result))[empty], name).toEqual([]);
        expect(result.structuredContent).toEqual(JSON.parse(text(result)));
      }
      // The same unprovable ACL means that nothing new can be shown to stay private.
      for (const [name, args, message] of [
        ["calendar_add", { title: "X", date: "2027-01-05" }, "nothing was saved"],
        ["tasks_add", { title: "X" }, "nothing was saved"],
        ["notes_add", { title: "X" }, "nothing was saved"],
        ["bookmarks_add", { url: "https://example.org/" }, "nothing was saved"],
        ["contacts_add", { name: "X" }, "nothing was saved"],
        ["tasks_update", { id: "tasks/none.ttl", done: true }, "no such task"],
        ["calendar_update", { id: "calendar/none.ttl", title: "X" }, "event"],
        ["contacts_update", { id: "contacts/none.ttl", name: "X" }, "contact"],
        ["notes_update", { id: "notes/none.ttl", title: "X" }, "note"],
        ["bookmarks_update", { id: "bookmarks/none.ttl", title: "X" }, "link"],
        ["item_remove", { type: "note", id: "notes/none.ttl", title: "X" }, "note"],
        ["notes_read", { id: "note" }, "not a note"],
      ] as const) {
        const result = await client.callTool({ name, arguments: args });
        expect(result.isError, name).toBe(true);
        expect(text(result), name).toContain(message);
        calledTools.add(name);
      }
      // No client IRI is configured here, so personal tools refuse and name the setting.
      // The secret client-credentials id is never used as that identity.
      for (const request of [
        { name: "memory_remember", arguments: { text: "private fixture" } },
        { name: "memory_recall", arguments: { purpose: "ServiceProvision" } },
        {
          name: "memory_forget",
          arguments: { id: "urn:uuid:00000000-0000-4000-8000-000000000000", mode: "delete" },
        },
        { name: "profile_get", arguments: { purpose: "ServiceProvision" } },
        { name: "address_get", arguments: { purpose: "ServiceProvision" } },
        { name: "health_query", arguments: { kind: "conditions", purpose: "ServiceProvision" } },
      ]) {
        const result = await client.callTool(request);
        expect(result.isError, request.name).toBe(true);
        expect(text(result)).toBe(CLIENT_IRI_REQUIRED);
        expect(text(result)).toContain("SOLID_MCP_CLIENT_IRI");
        calledTools.add(request.name);
      }
      // Exercise every registration over stdio, including identity-bound denials.
      expect([...calledTools].sort()).toEqual(expectedNames);
      expect(stderr).not.toContain("fixture-secret");
      expect(stderr).not.toContain("fixture-token");
    } finally {
      await client.close();
    }
  });
  it.each([
    "environment",
    "file",
  ])("passes the client IRI configured in %s to the personal tools", async (source) => {
    const clientIri = "https://client.example/local-agent";
    if (source === "file") {
      await mkdir(join(home, ".config/solid-mcp"), { recursive: true });
      await writeFile(join(home, ".config/solid-mcp/config.json"), JSON.stringify({ clientIri }), {
        mode: 0o600,
      });
    }
    const client = new Client({ name: "fixture-client", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", preload, cli],
      env: env({
        ...credentials,
        ...(source === "environment" ? { SOLID_MCP_CLIENT_IRI: clientIri } : {}),
        SOLID_MCP_TEST_PERSONAL_CLIENT: clientIri,
      }),
      stderr: "pipe",
    });
    try {
      await client.connect(transport);
      // The fixture policy permits pd:Contact to exactly this client IRI.
      const profile = await client.callTool({
        name: "profile_get",
        arguments: { purpose: "ServiceProvision" },
      });
      expect(profile.isError, text(profile)).toBeFalsy();
      expect(JSON.parse(text(profile))).toMatchObject({ name: "Alice Fixture" });
      // The identity gate is passed for the other personal tools too: policy now decides.
      for (const request of [
        { name: "address_get", arguments: { purpose: "ServiceProvision" } },
        { name: "health_query", arguments: { kind: "conditions", purpose: "ServiceProvision" } },
      ]) {
        const result = await client.callTool(request);
        expect(text(result), request.name).not.toBe(CLIENT_IRI_REQUIRED);
      }
      // Writes stay gated by the read-only default before any identity check.
      const remember = await client.callTool({
        name: "memory_remember",
        arguments: { text: "private fixture" },
      });
      expect(remember.isError).toBe(true);
      expect(text(remember)).toMatch(/^write disabled: server is read-only/);
    } finally {
      await client.close();
    }
  });
  it("refuses to start with an invalid client IRI, without echoing it", async () => {
    const child = spawn(process.execPath, ["--import", preload, cli], {
      env: env({ SOLID_MCP_POD_ROOT: POD, SOLID_MCP_CLIENT_IRI: "urn:fixture-client" }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    expect(code).toBe(1);
    expect(stderr).toContain("SOLID_MCP_CLIENT_IRI");
    expect(stderr).not.toContain("urn:fixture-client");
  });
  it("retains read-only behavior with credentials", async () => {
    const client = new Client({ name: "fixture-client", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", preload, cli],
      env: env(credentials),
      stderr: "pipe",
    });
    try {
      await client.connect(transport);
      for (const name of ["pod_write", "solid_write"]) {
        const write = await client.callTool({
          name,
          arguments: { url: `${POD}written`, content: "hello fixture", contentType: "text/plain" },
        });
        expect(write.isError).toBe(true);
        expect(text(write)).toMatch(/read-only/);
      }
    } finally {
      await client.close();
    }
  });
  it("refuses chat_save without writing when the pod withholds ACL discovery", async () => {
    const client = new Client({ name: "fixture-client", version: "1" });
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: ["--import", preload, cli],
      env: env({ ...credentials, SOLID_MCP_READONLY: "false", SOLID_MCP_TEST_NO_CHAT_ACL: "true" }),
      stderr: "pipe",
    });
    try {
      await client.connect(transport);
      const saved = await client.callTool({
        name: "chat_save",
        arguments: {
          provider: "codex",
          conversationId: "stdio-refused",
          title: "Refused fixture",
          messages: [
            {
              id: "m1",
              role: "user",
              text: "must not persist",
              createdAt: "2026-10-25T12:00:00.000Z",
            },
          ],
        },
      });
      // The fixed refusal gives the owner a next step without leaking a URL.
      expect(saved.isError).toBe(true);
      expect(text(saved)).toBe(
        "Chat protection unavailable. Ask the pod owner to check that the folder and its contents are private and the server can read the access rules, then try again.",
      );
      const chats = await client.callTool({ name: "chat_list", arguments: {} });
      expect(chats.isError, text(chats)).toBeFalsy();
      expect(JSON.parse(text(chats))).toEqual({ conversations: [] });
      const stats = await client.callTool({
        name: "solid_read",
        arguments: { url: `${POD}stats` },
      });
      expect(text(stats)).toContain('"writes":0');
    } finally {
      await client.close();
    }
  });
  it.each([
    { SOLID_MCP_POD_ROOT: POD, SOLID_MCP_CLIENT_ID: "fixture-id" },
    { ...credentials, SOLID_MCP_TEST_AUTH_FAIL: "true" },
  ])("fails startup without anonymous fallback or secret diagnostics", async (extra) => {
    const child = spawn(process.execPath, ["--import", preload, cli], {
      env: env(extra),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    const code = await new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    expect(code).toBe(1);
    expect(stdout).toBe("");
    expect(stderr).toMatch(/require|login failed/);
    expect(stderr).not.toContain("fixture-secret");
  });
});
