// AUTHORED-BY Codex GPT-6
/** The same MCP client and real local Community Solid Server under both access models. */

import {
  connectionRecordUrl,
  monthlyAuditSource,
  parseConnectionRecord,
} from "@jeswr/mcp-connections";
import { ownerOnlyWacAcl } from "@jeswr/pkg-memory";
import { writeAcp } from "@jeswr/pod-access";
import { forClientCredentials } from "@jeswr/pod-auth/node";
import { serialize } from "@jeswr/rdf-serialize";
import { createSolidMcpServer, createStoragePodPort } from "@jeswr/solid-mcp";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  auditActivities,
  readPermission,
} from "../../../packages/pkg-memory/test/personal-policy.js";
import { createConnectionGate } from "../src/connections.js";
import { type Account, anonymous, assistant, type Row } from "./apps.js";
import { CSS, cssAccount, MCP, startCss } from "./css.js";

let client: Client | undefined;
afterEach(async () => {
  await client?.close();
  client = undefined;
});

const clientId = `${MCP}/clients/single-user`;
const conversation = {
  provider: "claude",
  conversationId: "local-private",
  title: "First title",
  messages: [
    { id: "first", role: "user", text: "A private note", createdAt: "2026-10-30T12:00:00Z" },
  ],
};
const health = { purpose: "ServiceProvision", kind: "conditions" };
const medical = {
  text: "A fictional medical fact",
  fact: {
    template: "condition",
    value: { id: "urn:example:fictional", name: "Fictional condition" },
  },
  quote: "I have a fictional condition",
};
const email = {
  text: "My email address",
  fact: { template: "email", value: "owner@example.org" },
  quote: "Use owner@example.org",
};

async function setup() {
  const account = await cssAccount();
  const app = await assistant(account);
  client = app.client;
  async function call(name: string, args: Row) {
    const result = await app.client.callTool({ name, arguments: args });
    const text = (result.content as { text: string }[])[0]?.text ?? "";
    expect(result.isError, `${name} failed. ${text}`).not.toBe(true);
    return text;
  }
  const root = account.podRoot;
  const policy = `${root}private/pkg/mcp-policy.ttl`;
  const log = `${root}private/pkg/audit/${new Date().toISOString().slice(0, 7)}.ttl`;
  const room = `${root}private/chats/claude/local-private/`;
  async function allowHealth() {
    const current = await account.fetcher(policy);
    const etag = current.headers.get("etag");
    await current.body?.cancel();
    if (!etag) throw new Error("Expected the policy version");
    const saved = await account.fetcher(policy, {
      method: "PUT",
      headers: { "content-type": "text/turtle", "if-match": etag },
      body: await readPermission(policy, clientId, ["MedicalHealth"]),
    });
    expect(saved.ok, `Updating owner policy returned ${saved.status}`).toBe(true);
  }
  return { account, root, call, refuse: app.refuse, room, policy, log, allowHealth };
}

/** Owner-only fixture operation. A real additional grant counts even if a
 * descendant has its own private rules. The assistant never receives this capability. */
async function share(account: Account, target: string, reader: string) {
  const url = `${target}.acr`;
  const body = await writeAcp(
    {
      grants: [
        {
          modes: new Set(["read"]),
          who: [[{ kind: "agent", webId: reader }]],
          except: [],
          appliesTo: target.endsWith("/") ? "both" : "resource",
          source: { url, node: `${url}#reader` },
        },
      ],
      denials: [],
    },
    target,
    url,
  );
  const response = await account.fetcher(url, {
    method: "PUT",
    headers: { "content-type": "text/turtle", "if-none-match": "*" },
    body,
  });
  expect(response.status).toBe(201);
  return (await account.fetcher(url)).text();
}

const publicCss: typeof fetch = (input, init) => {
  const request = new Request(input, init);
  if (
    new URL(request.url).origin !== new URL(CSS).origin ||
    ["authorization", "dpop", "cookie"].some((name) => request.headers.has(name))
  )
    throw new Error("Expected a local anonymous request");
  return fetch(request, { redirect: "manual" });
};

/** Consent and connection updates use a separate system port even on a read-only server. */
async function connection(account: Account) {
  let now = Math.floor(Date.now() / 1000);
  const resource = `${MCP}/mcp`;
  const principal = {
    grantId: "test-grant",
    sessionId: "test-session",
    webId: account.webId,
    clientId,
    resource,
    scope: "mcp",
  };
  const writes: string[] = [];
  const probes: string[] = [];
  const session: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "OPTIONS") probes.push(request.url);
    else if (!["GET", "HEAD"].includes(request.method)) writes.push(request.url);
    return account.fetcher(request);
  };
  const gate = createConnectionGate({
    resource,
    origin: MCP,
    now: () => now,
    upstreamFetch: publicCss,
    sessions: { begin: vi.fn(), complete: vi.fn(), fetchFor: async () => session, revoke: vi.fn() },
  });
  const redirectUri = `${MCP}/callback`;
  const url = await connectionRecordUrl(account.podRoot, resource, principal.grantId);
  const record = () =>
    gate.record(
      {
        grant: {
          id: principal.grantId,
          clientId,
          session: { id: principal.sessionId, webId: principal.webId },
          resource,
          scope: "mcp",
          expiresAt: now + 86400 * 3,
          revoked: false,
          refreshAllowed: true,
        },
        client: {
          client_id: clientId,
          client_id_issued_at: now,
          client_name: "Local assistant",
          redirect_uris: [redirectUri],
          grant_types: ["authorization_code"],
          response_types: ["code"],
          token_endpoint_auth_method: "none",
        },
        redirectUri,
        issuedAt: now,
      },
      "ReadOnly",
    );
  return {
    url,
    record,
    writes,
    probes,
    check: () => gate.check(principal, account.podRoot),
    revoke: () => gate.revoke(principal, account.podRoot),
    nextDay: () => {
      now += 86400;
    },
    read: async () =>
      parseConnectionRecord(await (await account.fetcher(url)).text(), "text/turtle", url),
  };
}

describe.each(["acp", "wac", "acp-open"] as const)("Community Solid Server with %s", (access) => {
  let stop: (() => Promise<void>) | undefined;
  let other: Account;
  beforeAll(async () => {
    stop = (await startCss(access)).stop;
    if (access !== "acp-open") other = await cssAccount();
  });
  afterAll(async () => stop?.());

  async function checkOtherReader(owner: Account, urls: string[], status: 200 | 403) {
    const session = await forClientCredentials({
      issuer: CSS,
      clientId: other.credentials.id,
      clientSecret: other.credentials.secret,
      boundary: [owner.podRoot],
      fetch(input, init) {
        const request = new Request(input, init);
        if (new URL(request.url).origin !== new URL(CSS).origin)
          throw new Error("Expected a local CSS request");
        return fetch(request, { redirect: "manual" });
      },
    });
    try {
      for (const url of urls)
        expect((await session.fetch(url, { method: "HEAD" })).status, url).toBe(status);
    } finally {
      await session.logout();
    }
  }

  async function privateResources(account: Account, urls: string[], inherited: string[] = []) {
    await checkOtherReader(account, [...urls, ...inherited], 403);
    for (const url of urls) {
      expect((await account.fetcher(url, { method: "HEAD" })).status, url).toBe(200);
      await anonymous(account, url);
      const rules = await account.fetcher(`${url}.${access === "acp" ? "acr" : "acl"}`, {
        method: "HEAD",
      });
      expect(rules.status, url).toBe(access === "acp" ? 404 : 200);
    }
  }

  if (access !== "acp-open") {
    it("saves and replays a private conversation without replacing the title or messages", async () => {
      const { account, call, room } = await setup();
      expect(JSON.parse(await call("chat_save", conversation))).toEqual({
        url: room,
        saved: 1,
        skipped: 0,
      });
      expect(
        JSON.parse(await call("chat_save", { ...conversation, title: "Replacement" })),
      ).toEqual({ url: room, saved: 0, skipped: 1 });
      const lookup = {
        provider: conversation.provider,
        conversationId: conversation.conversationId,
      };
      expect(await call("chat_get", lookup)).toContain("A private note");
      expect(await call("chat_list", {})).toContain("First title");
      expect(await call("chat_export", lookup)).toContain("A private note");
      await privateResources(account, [room, `${room}_conversation.ttl`, `${room}m-first.ttl`]);
    });

    it("leaves existing rules alone when a missing message cannot be protected", async () => {
      const { account, call, refuse, room } = await setup();
      await call("chat_save", conversation);
      const first = `${room}m-first.ttl`;
      const original = await (await account.fetcher(first)).text();
      const target = `${room}m-next.ttl`;
      const rules = `${target}.${access === "acp" ? "acr" : "acl"}`;
      if (access === "acp") {
        // The room is private, but this message would have another reader.
        await share(account, target, other.webId);
      } else {
        // Replacing this ACL would remove a rule naming another message.
        const acl = ownerOnlyWacAcl(target, account.webId, rules);
        acl.addQuads([...ownerOnlyWacAcl(first, account.webId, rules)]);
        const response = await account.fetcher(rules, {
          method: "PUT",
          headers: { "content-type": "text/turtle", "if-none-match": "*" },
          body: await serialize([...acl], { format: "text/turtle" }),
        });
        expect(response.status).toBe(201);
      }
      const before = await (await account.fetcher(rules)).text();
      expect((await account.fetcher(target)).status).toBe(404);
      const error = await refuse("chat_save", {
        ...conversation,
        messages: [
          {
            id: "next",
            role: "user",
            text: "Keep this private",
            createdAt: "2026-10-30T12:01:00Z",
          },
        ],
      });
      expect(error).toContain("Chat protection unavailable. Ask the pod owner");
      expect(error).not.toContain("Keep this private");
      expect((await account.fetcher(target)).status).toBe(404);
      expect(await (await account.fetcher(rules)).text()).toBe(before);
      expect(await (await account.fetcher(first)).text()).toBe(original);
    });

    it("saves, recalls and conditionally deletes the client's own private memory", async () => {
      const { account, root, call, policy } = await setup();
      const memory = JSON.parse(await call("memory_remember", email));
      expect(await call("memory_recall", { purpose: "ServiceProvision" })).toContain(
        "owner@example.org",
      );
      const folder = `${root}private/pkg/mcp/`;
      const file = `${folder}${memory.id.slice("urn:uuid:".length)}.trig`;
      await privateResources(account, [folder, file, policy]);
      expect((await account.fetcher(`${folder}.write-lock`)).status).toBe(404);
      await call("memory_forget", { id: memory.id, mode: "delete" });
      expect((await account.fetcher(file)).status).toBe(404);
    });

    it("logs every permitted health read and withholds data when the log is shared", async () => {
      const { account, root, call, refuse, log, allowHealth } = await setup();
      const saved = JSON.parse(await call("memory_remember", medical));
      const nanopub = `${root}private/pkg/mcp/${saved.id.slice("urn:uuid:".length)}.trig`;
      expect(await refuse("health_query", health)).toBe("purpose denied: MedicalHealth");
      expect((await account.fetcher(log)).status).toBe(404);
      await allowHealth();
      expect(await refuse("health_query", { ...health, purpose: "Personalisation" })).toBe(
        "purpose denied: MedicalHealth",
      );
      expect(await call("health_query", health)).toContain("Fictional condition");
      expect(await call("memory_recall", { purpose: health.purpose })).toContain(
        "Fictional condition",
      );
      const raw = await (await account.fetcher(log)).text();
      expect(raw).not.toContain("Fictional");
      const activities = await auditActivities(raw, log);
      expect(activities).toHaveLength(2);
      expect(new Set(activities.map(({ id }) => id)).size).toBe(2);
      for (const entry of activities)
        expect(entry).toMatchObject({
          type: "http://www.w3.org/ns/prov#Activity",
          client: clientId,
          purpose: "https://w3id.org/dpv#ServiceProvision",
          category: "https://w3id.org/dpv/pd#MedicalHealth",
        });
      // Check the same folder listing and monthly file through the reader
      // used by Settings, with the owner's session scoped to this audit log.
      const rows = await monthlyAuditSource.list(
        async (url) => {
          if (url !== new URL(".", log).href && url !== log) throw new Error("Unexpected log URL");
          const response = await account.fetcher(url, {
            redirect: "error",
            headers: { accept: "text/turtle" },
          });
          if (!response.ok) throw new Error("Cannot read log");
          return {
            text: await response.text(),
            contentType: response.headers.get("content-type") ?? "",
          };
        },
        root,
        10,
      );
      expect(rows).toEqual(
        activities
          .map(({ time, client, purpose, category }) => ({
            at: new Date(time).toISOString(),
            client,
            purpose,
            categories: [category],
            source: "monthly",
          }))
          .sort((a, b) => b.at.localeCompare(a.at)),
      );
      await privateResources(account, [nanopub, new URL(".", log).href, log]);
      expect(await refuse("pod_read", { url: log })).toContain("purpose-limited");
      if (access === "acp") {
        const folder = new URL(".", log).href;
        const rules = await share(account, folder, other.webId);
        await checkOtherReader(account, [log], 200);
        for (const name of ["health_query", "memory_recall"]) {
          const error = await refuse(
            name,
            name === "health_query" ? health : { purpose: health.purpose },
          );
          expect(error).toContain("Audit protection unavailable. Ask the pod owner");
          expect(error).not.toContain("Fictional");
        }
        expect(await (await account.fetcher(log)).text()).toBe(raw);
        expect(await (await account.fetcher(`${folder}.acr`)).text()).toBe(rules);
      }
    });

    it("creates a private hosted connection and records its last use", async () => {
      const account = await cssAccount();
      const f = await connection(account);
      await f.record();
      await anonymous(account, f.url);
      await privateResources(account, [new URL(".", f.url).href], [f.url]);
      expect(await f.check()).toBe("live");
      const saved = await f.read();
      expect(saved.lastUsed).toBeInstanceOf(Date);
      if (access === "acp") {
        const folder = new URL(".", f.url).href;
        const rules = await share(account, folder, other.webId);
        await checkOtherReader(account, [f.url], 200);
        expect(f.writes.filter((url) => /\.ac[lr]$/.test(url))).toEqual([]);
        f.writes.length = 0;
        f.nextDay();
        expect(await f.check()).toBe("live");
        await f.revoke();
        expect(f.writes).toEqual([]);
        expect(await f.read()).toEqual(saved);
        expect(await (await account.fetcher(`${folder}.acr`)).text()).toBe(rules);
      } else {
        await f.revoke();
        expect(await f.check()).toBe("revoked");
      }
    });
  }

  if (access === "acp")
    it("reports a grant added during creation and never deletes using a later CSS validator", async () => {
      const account = await cssAccount();
      const { webId, podRoot } = account;
      const room = `${podRoot}private/chats/claude/local-private/`;
      const first = `${room}m-first.ttl`;
      const mutations: string[] = [];
      let receipt: string | null | undefined;
      let rules: string | undefined;
      // Use a real authenticated CSS transport. The owner changes the rules
      // between the successful PUT and the assistant's first observation of it.
      const transport: typeof fetch = async (input, init) => {
        const request = new Request(input, init);
        if (!["HEAD", "GET", "OPTIONS"].includes(request.method))
          mutations.push(`${request.method} ${request.url}`);
        const response = await account.fetcher(request);
        if (request.method === "PUT" && request.url === first && response.ok) {
          receipt = response.headers.get("etag");
          rules = await share(account, first, other.webId);
        }
        return response;
      };
      const pod = createStoragePodPort(
        { fetch: transport, podRoot, webId, readOnly: false },
        publicCss,
      );
      const server = createSolidMcpServer({ pod, readOnly: false });
      const [left, right] = InMemoryTransport.createLinkedPair();
      client = new Client({ name: "chat-privacy", version: "1" });
      await Promise.all([client.connect(left), server.connect(right)]);
      const save = {
        name: "chat_save",
        arguments: {
          ...conversation,
          messages: [
            ...conversation.messages,
            { id: "next", role: "assistant", text: "Keep back", createdAt: "2026-10-30T12:01:00Z" },
          ],
        },
      };
      const result = await client.callTool(save);
      expect(receipt).toBeNull();
      expect(rules).toBeTruthy();
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([
        { type: "text", text: expect.stringMatching(/Others may have read.*Check your pod/) },
      ]);
      expect(JSON.stringify(result.content)).not.toMatch(/removed|A private note|Keep back/);
      const current = await account.fetcher(first);
      expect(current.status).toBe(200);
      expect(current.headers.get("etag")).toBeTruthy();
      const original = await current.text();
      await checkOtherReader(account, [first], 200);
      await checkOtherReader(account, [room, `${room}_conversation.ttl`], 403);
      expect(mutations.at(-1)).toBe(`PUT ${first}`);
      expect(mutations.some((request) => /DELETE|\.ac[lr]$/.test(request))).toBe(false);
      // The parent is still private. A replay must check the message itself.
      mutations.length = 0;
      const replay = await client.callTool(save);
      expect(replay.isError).toBe(true);
      expect(JSON.stringify(replay.content)).toContain("Chat protection unavailable");
      expect(mutations).toEqual([]);
      expect(await (await account.fetcher(first)).text()).toBe(original);
      expect(await (await account.fetcher(`${first}.acr`)).text()).toBe(rules);
      expect((await account.fetcher(`${room}m-next.ttl`)).status).toBe(404);
    });

  if (access !== "wac")
    it("refuses a shared parent without changing access or writing data", async () => {
      const { account, root, refuse, policy } = await setup();
      const parent = `${root}private/`;
      const rules = access === "acp" ? await share(account, parent, other.webId) : undefined;
      const hosted = await connection(account);
      await expect(hosted.record()).rejects.toThrow("protection unavailable");
      expect(hosted.probes).toEqual([root]);
      expect(hosted.writes).toEqual([]);
      expect(await refuse("chat_save", conversation)).toContain(
        "Chat protection unavailable. Ask the pod owner",
      );
      expect(await refuse("memory_remember", medical)).toContain(
        "Memory protection unavailable. Ask the pod owner",
      );
      for (const target of [`${parent}chats/`, `${parent}pkg/`, policy]) {
        expect((await account.fetcher(target)).status).toBe(404);
        expect((await account.fetcher(`${target}.acr`)).status).toBe(404);
      }
      if (rules) expect(await (await account.fetcher(`${parent}.acr`)).text()).toBe(rules);
    });
});
