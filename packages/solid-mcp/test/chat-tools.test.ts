// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import {
  type ChatConversation,
  ChatRepairPendingError,
  ChatWriter,
  ConversationProvenanceDoc,
  chatConversationId,
  ownerOnlyChatAcl,
} from "@jeswr/solid-chat-interop";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { NamedNodeAs, NamedNodeFrom, SetFrom, TermWrapper } from "@rdfjs/wrapper";
import { Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import type { SolidMcpConfig } from "../src/auth.js";
import { createChatPodPort, registerChatTools } from "../src/chat-tools.js";
import { CHAT_ACP_UNVERIFIED, CHAT_REPAIR_REQUIRED, CHAT_RESET_REQUIRED } from "../src/output.js";
import { POD_READ_TIMEOUT_MS } from "../src/pod-operation.js";
import { createFetchPodPort, type PodPort } from "../src/pod-port.js";
import { createSolidMcpServer } from "../src/server.js";

const ROOT = "https://alice.example/pod/";
const OWNER = `${ROOT}profile/card#me`;
const DAY1 = "2026-10-24T12:00:00.000Z";
const DAY2 = "2026-10-25T12:00:00.000Z";
const LDP = "http://www.w3.org/ns/ldp#";
class ContainerDoc extends TermWrapper {
  get types() {
    return SetFrom.subjectPredicate(
      this,
      "http://www.w3.org/1999/02/22-rdf-syntax-ns#type",
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
  get contains() {
    return SetFrom.subjectPredicate(
      this,
      `${LDP}contains`,
      NamedNodeAs.string,
      NamedNodeFrom.string,
    );
  }
}
function fakePod() {
  const resources = new Map<string, { body: string; contentType: string }>();
  const requests: { url: string; method: string; headers: Headers }[] = [];
  const failures = new Map<string, number>();
  const redirects = new Map<string, string>();
  const aclLinks = new Map<string, string>();
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? "GET";
    const headers = new Headers(init?.headers);
    requests.push({ url, method, headers });
    if (failures.has(url)) return new Response(null, { status: failures.get(url) });
    if (redirects.has(url))
      return new Response(null, { status: 302, headers: { location: redirects.get(url) ?? "" } });
    if (method === "HEAD")
      return new Response(null, {
        status: resources.has(url) ? 200 : 404,
        headers: { link: aclLinks.get(url) ?? `<${url}.acl>; rel="acl"` },
      });
    if (method === "PUT") {
      if (headers.get("if-none-match") === "*" && resources.has(url))
        return new Response(null, { status: 412 });
      const body = await new Response(init?.body).text();
      resources.set(url, { body, contentType: headers.get("content-type") ?? "text/turtle" });
      return new Response(null, { status: 201, headers: { etag: '"chat"' } });
    }
    if (method === "DELETE") {
      if (!resources.has(url)) return new Response(null, { status: 404 });
      if (headers.get("if-match") !== '"chat"') return new Response(null, { status: 412 });
      resources.delete(url);
      return new Response(null, { status: 205 });
    }
    const resource = resources.get(url);
    if (!resource) return new Response(null, { status: 404 });
    if (url.endsWith("/")) {
      const store = new Store();
      const container = new ContainerDoc(url, store, DataFactory);
      container.types.add(`${LDP}BasicContainer`);
      container.types.add(`${LDP}Container`);
      for (const childUrl of resources.keys()) {
        if (
          childUrl === url ||
          !childUrl.startsWith(url) ||
          childUrl.slice(url.length).replace(/\/$/, "").includes("/")
        )
          continue;
        container.contains.add(childUrl);
        const child = new ContainerDoc(childUrl, store, DataFactory);
        child.types.add(`${LDP}${childUrl.endsWith("/") ? "Container" : "Resource"}`);
      }
      return new Response(await serialize([...store], { format: "text/turtle" }), {
        headers: { "content-type": "text/turtle" },
      });
    }
    return new Response(resource.body, { headers: { "content-type": resource.contentType } });
  }) as unknown as typeof globalThis.fetch;
  return { fetch, resources, requests, failures, redirects, aclLinks };
}
async function privateRules(target: string) {
  const acl = ownerOnlyChatAcl(`${target}.acl`, target, OWNER);
  return { body: await serialize([...acl], { format: "text/turtle" }), contentType: "text/turtle" };
}
async function connect(config: SolidMcpConfig, outputPod?: PodPort) {
  const server = outputPod
    ? new McpServer({ name: "chat-output-authorization", version: "1" })
    : createSolidMcpServer(config);
  if (outputPod) registerChatTools(server, config, outputPod);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "chat-test", version: "1.0" });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return client;
}
function json(result: Awaited<ReturnType<Client["callTool"]>>) {
  const content = result.content as { type: string; text: string }[];
  return JSON.parse(content[0]?.text ?? "null");
}
const input = {
  provider: "claude",
  conversationId: "session-1",
  title: "Session",
  messages: [
    { id: "m1", role: "user", text: "Question", createdAt: DAY1 },
    { id: "m2", role: "assistant", text: "Answer", createdAt: DAY2 },
  ],
} satisfies ChatConversation;

describe("owner-only ACP chat saves", () => {
  const capture = { ...input, channel: "mcp" as const };
  const folder = `${ROOT}private/chats/`;
  const room = `${folder}claude/session-1/`;
  const metadata = `${room}_conversation.ttl`;
  const first = `${room}m-m1.ttl`;
  const last = `${room}m-m2.ttl`;
  const targets = [folder, `${folder}claude/`, room, metadata, first, last];

  function fixture() {
    const f = fakePod();
    const config = { fetch: f.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const pod = createFetchPodPort(config);
    const audience = vi.fn<NonNullable<PodPort["audience"]>>(async () => "private");
    pod.audience = audience;
    for (const url of targets) f.aclLinks.set(url, `<${url}.acr>; rel="acl"`);
    const port = createChatPodPort(config, pod);
    const writer = new ChatWriter(port);
    const writes = () => f.requests.filter((r) => r.method === "PUT").map((r) => r.url);
    const deletes = () => f.requests.filter((r) => r.method === "DELETE");
    return { ...f, config, pod, audience, port, writer, writes, deletes };
  }

  it.each(["WAC", "ACP"])("does not report a vanished %s message as a successful replay", async (model) => {
    const { pod, writer, resources, aclLinks, deletes } = fixture();
    if (model === "WAC") aclLinks.clear();
    const write = pod.write;
    pod.write = async (at, ...args) => {
      if (at === first) throw Object.assign(new Error("conflict"), { status: 412 });
      return write(at, ...args);
    };
    await expect(writer.save(capture)).rejects.toThrow(/Chat protection unavailable/);
    expect(resources.has(first)).toBe(false);
    expect(resources.has(last)).toBe(false);
    expect(deletes()).toEqual([]);
  });

  it("does not send a chat after the active account changes during the last ACP check", async () => {
    const { pod, audience, writer, writes, deletes } = fixture();
    let checks = 0;
    audience.mockImplementation(async (at) => {
      if (at === first && ++checks === 2)
        Object.assign(pod, { webId: "https://other.example/profile#me" });
      return "private";
    });
    await expect(writer.save(capture)).rejects.toThrow(CHAT_ACP_UNVERIFIED);
    expect(writes()).not.toContain(first);
    expect(deletes()).toEqual([]);
  });

  it("guards an ACP create through the chat port even without a prior discovery call", async () => {
    const { port, audience, writes, deletes, resources } = fixture();
    const save = () => port.write(first, new Uint8Array(), "text/turtle", { ifNoneMatch: "*" });
    audience.mockResolvedValueOnce("shared");
    await expect(save()).rejects.toThrow(CHAT_ACP_UNVERIFIED);
    expect(writes()).toEqual([]);
    audience.mockResolvedValueOnce("private").mockResolvedValueOnce("shared");
    await expect(save()).rejects.toThrow(/Others may have read.*removed/);
    expect(writes()).toEqual([first]);
    expect(deletes().map(({ url, headers }) => [url, headers.get("if-match")])).toEqual([
      [first, '"chat"'],
    ]);
    expect(resources.has(first)).toBe(false);
    await save();
    expect(resources.has(first)).toBe(true);
    expect(audience.mock.calls).toEqual(Array(5).fill([first, OWNER]));
  });

  it.each([
    "WAC",
    "ACP",
  ])("checks contradictory %s GET evidence before accepting a saved chat", async (model) => {
    const { pod, writer, resources, aclLinks, deletes } = fixture();
    if (model === "WAC") aclLinks.clear();
    const read = pod.read;
    pod.read = async (at, options) => {
      const result = await read(at, options);
      return at === first ? { ...result, wacAllow: 'user="read",public="read"' } : result;
    };
    await expect(writer.save(capture)).rejects.toThrow(/Others may have read.*removed/);
    expect(deletes().map(({ url, headers }) => [url, headers.get("if-match")])).toEqual([
      [first, '"chat"'],
    ]);
    expect(resources.has(first)).toBe(false);
    expect(resources.has(last)).toBe(false);
  });

  it("refuses contradictory metadata from the final mutation check", async () => {
    const { pod, audience, writes, port } = fixture();
    await expect(port.discoverAcl(first)).resolves.toBeUndefined();
    const head = pod.head;
    if (!head) throw new Error("Expected HEAD");
    pod.head = async (at) => {
      const metadata = await head(at);
      return at === first ? { ...metadata, wacAllow: 'user="read",public="read"' } : metadata;
    };
    await expect(
      port.write(first, new Uint8Array(), "text/turtle", { ifNoneMatch: "*" }),
    ).rejects.toThrow(CHAT_ACP_UNVERIFIED);
    expect(audience).toHaveBeenCalledExactlyOnceWith(first, OWNER);
    expect(writes()).toEqual([]);
  });

  it("uses the current port before each PUT and on the stored target, including a replay", async () => {
    const { audience, writer, requests, resources, writes } = fixture();
    const checks: [string, boolean][] = [];
    audience.mockImplementation(async (url, owner) => {
      expect(owner).toBe(OWNER);
      checks.push([url, resources.has(url)]);
      return "private";
    });
    await expect(writer.save(capture)).resolves.toEqual({ url: room, saved: 2, skipped: 0 });
    expect(checks).toEqual(
      targets.flatMap((url) => [
        [url, false],
        [url, false],
        [url, true],
      ]),
    );
    checks.length = 0;
    await expect(writer.save({ ...capture, title: "New title" })).resolves.toEqual({
      url: room,
      saved: 0,
      skipped: 2,
    });
    expect(checks).toEqual(
      targets.flatMap((url) => [
        [url, true],
        [url, true],
      ]),
    );
    expect(writes()).toEqual(targets);
    expect(
      requests
        .filter((r) => r.method === "PUT")
        .every((r) => r.headers.get("if-none-match") === "*"),
    ).toBe(true);
    expect(requests.some(({ url }) => /\.ac[lr]$/.test(url))).toBe(false);
    expect(resources.get(metadata)?.body).not.toContain("New title");
  });

  it.each([
    "different owner",
    "unknown owner",
    "absent",
    "shared",
    "unverifiable",
    "failed",
    "public",
    "invalid",
  ])("refuses %s access without disclosing data or changing rules", async (kind) => {
    const { config, pod, audience, writes, deletes } = fixture();
    if (kind === "different owner") Object.assign(pod, { webId: "https://other.example/#me" });
    if (kind === "unknown owner") Object.assign(pod, { webId: "" });
    if (kind === "absent") pod.audience = undefined;
    if (kind === "shared" || kind === "unverifiable") audience.mockResolvedValue(kind);
    if (kind === "failed") audience.mockRejectedValue(new Error("PRIVATE backend text"));
    if (kind === "public" || kind === "invalid") {
      const head = pod.head;
      if (!head) throw new Error("Expected HEAD");
      pod.head = async (at) => ({
        ...(await head(at)),
        wacAllow: kind === "public" ? 'user="read",public="append"' : "broken",
      });
    }
    const client = await connect(config, pod);
    try {
      const result = await client.callTool({ name: "chat_save", arguments: input });
      expect(result.isError).toBe(true);
      expect(result.content).toEqual([{ type: "text", text: CHAT_ACP_UNVERIFIED }]);
      expect(writes()).toEqual([]);
      expect(deletes()).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it.each(
    targets,
  )("stops before a PUT if the audience of %s changes since discovery", async (target) => {
    const { writer, writes, deletes, audience } = fixture();
    let checked = false;
    audience.mockImplementation(async (at) => {
      if (at !== target) return "private";
      if (checked) return "shared";
      checked = true;
      return "private";
    });
    await expect(writer.save(capture)).rejects.toThrow(CHAT_ACP_UNVERIFIED);
    expect(writes()).toEqual(targets.slice(0, targets.indexOf(target)));
    expect(deletes()).toEqual([]);
  });

  it.each(
    targets,
  )("confirms new %s before continuing, taking back a file only by its receipt", async (target) => {
    const { writer, writes, deletes, resources, audience } = fixture();
    audience.mockImplementation(async (at) =>
      at === target && resources.has(at) ? "shared" : "private",
    );
    const container = target.endsWith("/");
    await expect(writer.save(capture)).rejects.toThrow(
      container ? /Others may have read.*Check/ : /Others may have read.*removed/,
    );
    expect(writes()).toEqual(targets.slice(0, targets.indexOf(target) + 1));
    expect(deletes().map(({ url, headers }) => [url, headers.get("if-match")])).toEqual(
      container ? [] : [[target, '"chat"']],
    );
    expect(resources.has(target)).toBe(container);
  });

  it.each([
    "no receipt",
    "weak",
    "lost reply",
    "denied",
    "changed",
    "unconfirmed",
    "verification failed",
  ])("never claims a new copy was removed after %s", async (kind) => {
    const { pod, audience, writer, resources, writes } = fixture();
    const write = pod.write;
    pod.write = async (at, ...args) => {
      const receipt = await write(at, ...args);
      if (at !== first) return receipt;
      if (kind === "no receipt") return {};
      if (kind === "weak") return { etag: 'W/"chat"' };
      if (kind === "lost reply") throw new Error("PRIVATE backend error");
      return receipt;
    };
    const remove = vi.fn(pod.delete);
    pod.delete = remove;
    if (kind === "denied" || kind === "changed")
      remove.mockImplementation(async () => {
        throw Object.assign(new Error("PRIVATE"), { status: kind === "changed" ? 412 : 403 });
      });
    if (kind === "unconfirmed") remove.mockResolvedValue(undefined);
    if (kind === "verification failed") {
      const read = pod.read;
      pod.read = async (at, options) => {
        if (at === first && remove.mock.calls.length) throw new Error("PRIVATE");
        return read(at, options);
      };
    }
    audience.mockImplementation(async (at) =>
      at === first && resources.has(at) ? "unverifiable" : "private",
    );
    await expect(writer.save(capture)).rejects.toThrow(/Others may have read.*Check your pod/);
    if (["no receipt", "weak", "lost reply"].includes(kind)) expect(remove).not.toHaveBeenCalled();
    else expect(remove).toHaveBeenCalledExactlyOnceWith(first, { ifMatch: '"chat"' });
    expect(resources.has(first)).toBe(kind !== "verification failed");
    expect(writes()).toEqual(targets.slice(0, -1));
  });

  it("leaves an existing message alone when it becomes shared during a replay", async () => {
    const { writer, audience, writes, deletes, resources } = fixture();
    await writer.save(capture);
    const original = resources.get(first);
    let seen = false;
    audience.mockImplementation(async (at) => {
      if (at === first) {
        if (seen) return "shared";
        seen = true;
      }
      return "private";
    });
    await expect(writer.save(capture)).rejects.toThrow(CHAT_ACP_UNVERIFIED);
    expect(resources.get(first)).toEqual(original);
    expect(writes()).toEqual(targets);
    expect(deletes()).toEqual([]);
  });
});

// Existing chats are provisioned by the owner outside the generic MCP boundary.
async function seedChat(pod: ReturnType<typeof fakePod>, conversation: ChatConversation = input) {
  const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
  const port = createFetchPodPort(config);
  async function operation<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Error)
        Object.assign(error, { status: Number(/HTTP (\d+)/u.exec(error.message)?.[1]) });
      throw error;
    }
  }
  return new ChatWriter({
    ...port,
    discoverAcl: createChatPodPort(config).discoverAcl,
    read: (url) => operation(() => port.read(url)),
    write: (...args) => operation(() => port.write(...args)),
  }).save({ channel: "export", ...conversation });
}

describe("MCP chat tools over the scoped fetch port", () => {
  it("scopes two accounts and exposes their mcp provenance through get, list and export", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      for (const account of ["Personal", "Work *team*"]) {
        const saved = json(
          await client.callTool({ name: "chat_save", arguments: { ...input, account } }),
        );
        const id = await chatConversationId(input.conversationId, account);
        expect(saved).toMatchObject({ url: `${ROOT}private/chats/claude/${id}/`, saved: 2 });
        expect(saved.url).not.toContain(account);
        const got = json(
          await client.callTool({
            name: "chat_get",
            arguments: { provider: "claude", conversationId: id },
          }),
        );
        expect(got).toMatchObject({ account, channel: "mcp", generatedAtTime: expect.any(String) });
        const before = new Map(pod.resources);
        expect(
          json(
            await client.callTool({
              name: "chat_save",
              arguments: { ...input, account: ` ${account} ` },
            }),
          ),
        ).toMatchObject({ saved: 0, skipped: 2 });
        expect(pod.resources).toEqual(before);
        const exported = json(
          await client.callTool({
            name: "chat_export",
            arguments: { provider: "claude", conversationId: id },
          }),
        );
        expect(exported).toMatchObject({ account, channel: "mcp" });
        expect(exported.markdown).toContain("Channel: mcp");
        expect(exported.markdown).toContain(
          account === "Personal" ? "Account: Personal" : "Account: Work \\*team\\*",
        );
      }
      expect(
        json(await client.callTool({ name: "chat_list", arguments: {} })).conversations,
      ).toHaveLength(2);
      expect(
        json(await client.callTool({ name: "chat_list", arguments: { account: "Personal" } }))
          .conversations,
      ).toMatchObject([{ account: "Personal", channel: "mcp" }]);
      const secret = "token=fixture-secret";
      const saved = await client.callTool({
        name: "chat_save",
        arguments: { ...input, account: secret },
      });
      expect(saved.isError).toBeFalsy();
      const id = await chatConversationId(input.conversationId, secret);
      const got = json(
        await client.callTool({
          name: "chat_get",
          arguments: { provider: "claude", conversationId: id },
        }),
      );
      expect(got.account).toBe("token=[REDACTED]");
      expect(JSON.stringify([...pod.resources])).not.toContain("fixture-secret");
    } finally {
      await client.close();
    }
  });

  it.each([
    null,
    7,
    "",
    " ",
    "a".repeat(65),
    "x\n",
    "a\u200bb",
    "a\u0000b",
  ])("refuses invalid account tool inputs before pod I/O %#", async (account) => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      expect(
        (await client.callTool({ name: "chat_save", arguments: { ...input, account } })).isError,
      ).toBe(true);
      expect((await client.callTool({ name: "chat_list", arguments: { account } })).isError).toBe(
        true,
      );
      expect(pod.requests).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("replays and exports legacy unlabelled metadata at its original resource ID", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      const saved = json(await client.callTool({ name: "chat_save", arguments: input }));
      const metadataUrl = `${saved.url}_conversation.ttl`;
      const metadata = pod.resources.get(metadataUrl);
      const dataset = await parseRdf(metadata?.body ?? "", "text/turtle");
      const doc = new ConversationProvenanceDoc(`${metadataUrl}#it`, dataset, DataFactory);
      doc.generatedAt = undefined;
      doc.generatedBy = undefined;
      pod.resources.set(metadataUrl, {
        body: await serialize([...dataset], { format: "text/turtle" }),
        contentType: "text/turtle",
      });
      const before = new Map(pod.resources);
      expect(json(await client.callTool({ name: "chat_save", arguments: input }))).toMatchObject({
        url: saved.url,
        saved: 0,
        skipped: 2,
      });
      expect(pod.resources).toEqual(before);
      for (const name of ["chat_get", "chat_export"]) {
        const result = json(
          await client.callTool({
            name,
            arguments: { provider: input.provider, conversationId: input.conversationId },
          }),
        );
        expect(result.url).toBe(saved.url);
        expect(result).not.toHaveProperty("account");
        expect(result).not.toHaveProperty("channel");
        expect(result).not.toHaveProperty("generatedAtTime");
        if (name === "chat_export") expect(result.markdown).not.toMatch(/Account:|Channel:/);
      }
    } finally {
      await client.close();
    }
  });

  it("reports ChatWriter's create conflict on replay without a redundant PUT", async () => {
    const f = fakePod();
    const url = `${ROOT}private/chats/claude/chat/m-message.ttl`;
    f.resources.set(url, { body: "existing", contentType: "text/plain" });
    const port = createChatPodPort({
      fetch: f.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    await expect(
      port.write(url, new TextEncoder().encode("replacement"), "text/plain", { ifNoneMatch: "*" }),
    ).rejects.toMatchObject({ status: 412 });
    expect(f.requests.filter((r) => r.method === "PUT")).toHaveLength(0);
    expect(f.resources.get(url)?.body).toBe("existing");
  });

  it("does not apply the chat conflict fallback outside private/chats/", async () => {
    const f = fakePod();
    const url = `${ROOT}data/existing.ttl`;
    f.resources.set(url, { body: "existing", contentType: "text/plain" });
    const port = createChatPodPort({
      fetch: f.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    await expect(
      port.write(url, new TextEncoder().encode("replacement"), "text/plain", { ifNoneMatch: "*" }),
    ).rejects.toThrow("Replacement requires an ETag");
    expect(f.requests.filter((r) => r.method === "PUT")).toEqual([]);
  });

  it.each([
    ["private/chats/.acl", {}],
    ["private/chats/x/.acl", {}],
    ["private/chats/x.acl", { ifNoneMatch: "*" }],
    ["private/chats/existing.acl", { ifNoneMatch: "*" }],
    ["data/existing", { ifNoneMatch: "*" }],
  ] as const)("refuses round-2 direct chat write probe %s", async (path, cond) => {
    const f = fakePod();
    const url = `${ROOT}${path}`;
    if (path.includes("existing"))
      f.resources.set(url, { body: "existing", contentType: "text/plain" });
    const config = { fetch: f.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    const store = new Store();
    const rule = new Authorization(`${url}#public`, store, DataFactory);
    rule.type.add("http://www.w3.org/ns/auth/acl#Authorization");
    rule.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
    rule.accessTo = new URL("./", url).href;
    rule.canRead = true;
    const body = new TextEncoder().encode(await serialize([...store], { format: "text/turtle" }));
    await expect(port.write(url, body, "text/turtle", cond)).rejects.toThrow();
    expect(f.requests.filter((r) => r.method === "PUT")).toEqual([]);
  });

  it("allows only the exact owner-only ACL body on a discovered chat ACL", async () => {
    const f = fakePod();
    const config = { fetch: f.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    const target = `${ROOT}private/chats/`;
    const acl = await port.discoverAcl(target);
    if (!acl) throw new Error("Expected a WAC ACL");
    for (const [owner, scope] of [
      ["https://evil.example/#me", target],
      [OWNER, `${ROOT}other/`],
    ] as const) {
      const store = new Store();
      const auth = new Authorization(`${acl}#owner`, store, DataFactory);
      auth.type.add("http://www.w3.org/ns/auth/acl#Authorization");
      auth.accessTo = scope;
      auth.default = scope;
      auth.agent.add(owner);
      auth.canRead = true;
      auth.canWrite = true;
      auth.canReadWriteAcl = true;
      await expect(
        port.write(
          acl,
          new TextEncoder().encode(
            await serialize([...store], {
              format: "text/turtle",
            }),
          ),
          "text/turtle",
          {},
        ),
      ).rejects.toThrow();
    }
    expect(f.requests.some((r) => r.method === "PUT")).toBe(false);
  });

  it("uses the current port's ACL discovery and refuses ACLs outside private/chats", async () => {
    const f = fakePod();
    const config = { fetch: f.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const pod = createFetchPodPort(config);
    const audience = vi.fn(async () => "unverifiable" as const);
    pod.audience = audience;
    const port = createChatPodPort(config, pod);
    for (const acl of [
      `${ROOT}other.acl`,
      `${ROOT}private/chats%2Fescape/.acl`,
      `${ROOT}private/chats/.acr`,
    ]) {
      pod.head = vi.fn(async () => ({ acl, auxiliaryResources: [acl] }));
      await expect(port.discoverAcl(`${ROOT}private/chats/`)).rejects.toThrow();
      expect(pod.head).toHaveBeenCalledOnce();
    }
    expect(audience).toHaveBeenCalledExactlyOnceWith(`${ROOT}private/chats/`, OWNER);
    pod.head = undefined;
    await expect(port.discoverAcl(`${ROOT}private/chats/`)).rejects.toThrow();
    expect(f.requests).toEqual([]);
  });

  it.each([
    "chat_save",
    "chat_list",
    "chat_get",
    "chat_export",
  ])("%s projects only authorized resource descriptions", async (name) => {
    const fixture = fakePod();
    const config = { fetch: fixture.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const pod = createFetchPodPort(config);
    const client = await connect(config, pod);
    const deniedUrl = `${ROOT}private/chats/claude/sensitive-record/`;
    const allowedUrl = `${ROOT}private/chats/claude/allowed-record/`;
    try {
      for (const conversationId of ["sensitive-record", "allowed-record"]) {
        await seedChat(fixture, {
          ...input,
          conversationId,
          title:
            conversationId === "sensitive-record"
              ? "private medical history"
              : "allowed conversation",
        });
      }
      const read = pod.read;
      pod.read = async (url, options) => {
        if (url === deniedUrl)
          throw new Error(`purpose denied ${deniedUrl}: private medical history`);
        return read(url, options);
      };
      const args = (conversationId: string) =>
        name === "chat_list" ? { provider: "claude" } : { ...input, conversationId };
      const requestStart = fixture.requests.length;
      const denied = await client.callTool({ name, arguments: args("sensitive-record") });
      if (name === "chat_get" || name === "chat_export") expect(denied.isError).toBe(true);
      else expect(denied.isError).toBeFalsy();
      if (name === "chat_save") {
        expect(json(denied)).toEqual({});
        expect(
          fixture.requests.slice(requestStart).filter(({ method }) => method === "PUT"),
        ).toEqual([]);
      }
      expect(JSON.stringify(denied)).not.toContain(deniedUrl);
      expect(JSON.stringify(denied)).not.toContain("sensitive-record");
      expect(JSON.stringify(denied)).not.toContain("private medical history");
      const allowed = await client.callTool({ name, arguments: args("allowed-record") });
      expect(allowed.isError).toBeFalsy();
      expect(JSON.stringify(allowed)).toContain(allowedUrl);
      // Individual message reads must also use the current port, before a chat
      // result can contain their text under an otherwise-readable conversation.
      pod.read = vi.fn(async (url, options) => {
        if (url === `${allowedUrl}m-m1.ttl`)
          throw new Error(`purpose denied ${deniedUrl}: private medical history`);
        return read(url, options);
      });
      const messageDenied = await client.callTool({
        name: "chat_get",
        arguments: { provider: "claude", conversationId: "allowed-record" },
      });
      expect(messageDenied.isError).toBe(true);
      expect(pod.read).toHaveBeenCalledWith(`${allowedUrl}m-m1.ttl`, { accept: "text/turtle" });
      expect(messageDenied.content).toEqual([{ type: "text", text: "purpose denied" }]);
      expect(JSON.stringify(messageDenied)).not.toContain(deniedUrl);
      expect(JSON.stringify(messageDenied)).not.toContain("private medical history");
      expect(JSON.stringify(messageDenied)).not.toContain("Question");
    } finally {
      await client.close();
    }
  });

  it("saves and reads chats for each provider and pages with since", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      for (const provider of ["claude", "chatgpt", "codex"] as const) {
        const saved = await client.callTool({
          name: "chat_save",
          arguments: { ...input, provider },
        });
        expect(saved.isError).toBeFalsy();
        expect(json(saved)).toMatchObject({ saved: 2, skipped: 0 });
        const got = await client.callTool({
          name: "chat_get",
          arguments: { provider, conversationId: input.conversationId },
        });
        expect(got.isError).toBeFalsy();
        expect(json(got)).toMatchObject({ ...input, provider });
      }
      const replay = await client.callTool({ name: "chat_save", arguments: input });
      expect(replay.isError).toBeFalsy();
      expect(json(replay)).toMatchObject({ saved: 0, skipped: 2 });
      const first = json(
        await client.callTool({ name: "chat_list", arguments: { limit: 1, since: DAY1 } }),
      );
      expect(first.conversations).toHaveLength(1);
      const second = json(
        await client.callTool({
          name: "chat_list",
          arguments: { limit: 2, since: DAY1, cursor: first.nextCursor },
        }),
      );
      expect(second.conversations).toHaveLength(2);
      expect(second.nextCursor).toBeUndefined();
      const empty = json(await client.callTool({ name: "chat_list", arguments: { since: DAY2 } }));
      expect(empty.conversations).toEqual([]);
      expect(
        pod.requests
          .filter((r) => /m-m[12]\.ttl$/.test(r.url) && r.method === "PUT")
          .every((r) => r.headers.get("if-none-match") === "*"),
      ).toBe(true);
      const firstWrite = pod.requests.find((r) => r.method === "PUT");
      expect(firstWrite?.url).toBe(`${ROOT}private/chats/.acl`);
      const tools = (await client.listTools()).tools;
      const save = tools.find((t) => t.name === "chat_save");
      expect(save?.annotations?.readOnlyHint).toBe(false);
      expect(save?.description).toMatch(/signed-in users or named people.*above the pod/);
      expect(client.getInstructions()).toMatch(
        /Before saving chats.*audit log.*above the pod.*briefly expose/,
      );
      expect(tools.find((t) => t.name === "chat_get")?.annotations?.readOnlyHint).toBe(true);
    } finally {
      await client.close();
    }
  });

  // AUTHORED-BY Claude Opus 5.5
  it("stores chat_save input redacted, even when the caller did not redact", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    const token = "sk-fixture-mcp-token";
    try {
      const saved = await client.callTool({
        name: "chat_save",
        arguments: {
          ...input,
          title: `Key ${token}`,
          messages: [{ id: "m1", role: "user", text: `My key is ${token}`, createdAt: DAY1 }],
        },
      });
      expect(saved.isError).toBeFalsy();
      for (const resource of pod.resources.values()) expect(resource.body).not.toContain(token);
      const got = json(
        await client.callTool({
          name: "chat_get",
          arguments: { provider: "claude", conversationId: input.conversationId },
        }),
      );
      // With no separator, the title's token also covers the next field's first word.
      expect(got.title).toBe("Key [REDACTED TOKEN]");
      expect(got.messages[0].text).toBe("[REDACTED] key is [REDACTED TOKEN]");
      const exported = json(
        await client.callTool({
          name: "chat_export",
          arguments: { provider: "claude", conversationId: input.conversationId },
        }),
      );
      expect(exported.url).toBe(`${ROOT}private/chats/claude/session-1/`);
      expect(exported.markdown).toContain("# Key \\[REDACTED TOKEN\\]");
      expect(exported.markdown).toContain("```\n[REDACTED] key is [REDACTED TOKEN]\n```");
      expect(exported.markdown).not.toContain(token);
    } finally {
      await client.close();
    }
  });

  it("reads and exports redacted chats provisioned outside MCP", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    const token = "sk-fixture-mcp-token";
    try {
      await seedChat(pod, {
        ...input,
        title: `Key ${token}`,
        messages: [{ id: "m1", role: "user", text: `My key is ${token}`, createdAt: DAY1 }],
      });
      for (const resource of pod.resources.values()) expect(resource.body).not.toContain(token);
      const got = json(
        await client.callTool({
          name: "chat_get",
          arguments: { provider: "claude", conversationId: input.conversationId },
        }),
      );
      expect(got.title).toBe("Key [REDACTED TOKEN]");
      expect(got.messages[0].text).toBe("[REDACTED] key is [REDACTED TOKEN]");
      const exported = json(
        await client.callTool({
          name: "chat_export",
          arguments: { provider: "claude", conversationId: input.conversationId },
        }),
      );
      expect(exported.url).toBe(`${ROOT}private/chats/claude/session-1/`);
      expect(exported.markdown).toContain("# Key \\[REDACTED TOKEN\\]");
      expect(exported.markdown).toContain("```\n[REDACTED] key is [REDACTED TOKEN]\n```");
      expect(exported.markdown).not.toContain(token);
    } finally {
      await client.close();
    }
  });

  it("keeps ID-less chat_save messages unique when a later turn is appended", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    const first = { role: "user", text: "Here's my key sk-abc", createdAt: DAY1 };
    const args = { ...input, title: "t", messages: [first] };
    const get = () =>
      client.callTool({
        name: "chat_get",
        arguments: { provider: "claude", conversationId: input.conversationId },
      });
    try {
      expect(json(await client.callTool({ name: "chat_save", arguments: args }))).toMatchObject({
        saved: 1,
      });
      const before = json(await get()).messages[0];
      expect(before.text).toBe("Here's my key [REDACTED TOKEN]");
      expect(
        json(
          await client.callTool({
            name: "chat_save",
            arguments: {
              ...args,
              messages: [first, { role: "assistant", text: "Thanks", createdAt: DAY2 }],
            },
          }),
        ),
      ).toMatchObject({ saved: 1, skipped: 1 });
      const after = json(await get());
      expect(after.messages).toHaveLength(2);
      expect(after.messages[0]).toEqual(before);
    } finally {
      await client.close();
    }
  });

  // AUTHORED-BY Claude Opus 5.5
  it("tells the owner why chat_save is blocked by a pending repair and how to reset (sst-7427)", async () => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    const save = vi.spyOn(ChatWriter.prototype, "save");
    try {
      for (const [reason, expected] of [
        ["repair-required", CHAT_REPAIR_REQUIRED],
        ["reset-required", CHAT_RESET_REQUIRED],
      ] as const) {
        save.mockRejectedValueOnce(new ChatRepairPendingError(reason));
        const result = await client.callTool({ name: "chat_save", arguments: input });
        expect(result.isError).toBe(true);
        const text = (result.content as { text: string }[])[0]?.text;
        expect(text).toBe(expected);
        expect(text).toContain(`reason ${reason}`);
        expect(text).not.toContain(ROOT);
      }
      expect(CHAT_REPAIR_REQUIRED).toContain("solid-capture redact-archive");
      // The reset is owner-only and destructive: the tool output points to the owner and the
      // README, never to a method or call signature an agent could follow.
      expect(CHAT_RESET_REQUIRED).toContain("Ask the pod owner");
      expect(CHAT_RESET_REQUIRED).toContain('"Resetting a stale repair"');
      expect(CHAT_RESET_REQUIRED).not.toMatch(/Recovery|ifMatch|ChatWriter|\w\(/);
      // Any other save failure stays the fixed generic diagnostic.
      save.mockRejectedValueOnce(new Error(`Chat repair pending at ${ROOT}secret`));
      const other = await client.callTool({ name: "chat_save", arguments: input });
      expect((other.content as { text: string }[])[0]?.text).toBe("Pod operation failed");
    } finally {
      save.mockRestore();
      await client.close();
    }
  });

  it("retains the read-only default, including saves without an owner", async () => {
    const pod = fakePod();
    const client = await connect({ fetch: pod.fetch, podRoot: ROOT });
    try {
      const saved = await client.callTool({ name: "chat_save", arguments: input });
      expect(saved.isError).toBe(true);
      expect(saved.content).toEqual([
        expect.objectContaining({ text: expect.stringMatching(/read-only/) }),
      ]);
      expect(pod.requests).toEqual([]);
      for (const name of ["chat_get", "chat_list"]) {
        const result = await client.callTool({
          name,
          arguments: name === "chat_get" ? { provider: "claude", conversationId: "session-1" } : {},
        });
        expect(result.isError).toBe(true);
      }
    } finally {
      await client.close();
    }
  });

  it("requires a valid owner before the first save request", async () => {
    const pod = fakePod();
    const client = await connect({ fetch: pod.fetch, podRoot: ROOT, readOnly: false });
    try {
      expect((await client.callTool({ name: "chat_save", arguments: input })).isError).toBe(true);
      expect(pod.requests).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("fails closed on ACL denial, missing chats, and forbidden list", async () => {
    const pod = fakePod();
    pod.failures.set(`${ROOT}private/chats/.acl`, 403);
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      expect((await client.callTool({ name: "chat_save", arguments: input })).isError).toBe(true);
      expect(pod.requests.filter((r) => r.method === "PUT")).toHaveLength(0);
      expect(
        (
          await client.callTool({
            name: "chat_get",
            arguments: { provider: "claude", conversationId: "missing" },
          })
        ).isError,
      ).toBe(true);
      pod.failures.set(`${ROOT}private/chats/claude/`, 403);
      expect(
        (await client.callTool({ name: "chat_list", arguments: { provider: "claude" } })).isError,
      ).toBe(true);
      pod.failures.delete(`${ROOT}private/chats/claude/`);
      expect(
        json(await client.callTool({ name: "chat_list", arguments: {} })).conversations,
      ).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it.each([
    "../escape",
    "%2e%2e",
    "https://evil.example/",
  ])("rejects unsafe conversation input: %s", async (conversationId) => {
    const pod = fakePod();
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      expect(
        (await client.callTool({ name: "chat_save", arguments: { ...input, conversationId } }))
          .isError,
      ).toBe(true);
      expect(pod.requests).toEqual([]);
    } finally {
      await client.close();
    }
  });

  it("rejects JSON-LD contexts on resource and container reads", async () => {
    const fetch = vi.fn(
      async () =>
        new Response('{"@context":"https://evil.example/context"}', {
          headers: { "content-type": "application/ld+json" },
        }),
    ) as unknown as typeof globalThis.fetch;
    const port = createChatPodPort({ fetch, podRoot: ROOT, webId: OWNER });
    await expect(port.read(`${ROOT}private/chats/data.ttl`)).rejects.toThrow(/content type/);
    await expect(port.list(`${ROOT}private/chats/claude/`)).rejects.toThrow(/content type/);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("bounds a fetch-only container listing by the pod read deadline (sst-y39x)", async () => {
    vi.useFakeTimers();
    try {
      let signal: AbortSignal | undefined;
      const fetch = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
        signal = init?.signal ?? undefined;
        return new Promise<Response>(() => {});
      }) as unknown as typeof globalThis.fetch;
      const port = createChatPodPort({ fetch, podRoot: ROOT, webId: OWNER });
      const settled = port
        .list(`${ROOT}private/chats/claude/`)
        .catch((error: Error) => error.message);
      await vi.advanceTimersByTimeAsync(POD_READ_TIMEOUT_MS);
      expect(await settled).toBe("Pod read deadline reached.");
      expect(signal?.aborted).toBe(true);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("accepts missing Content-Type and ETag, and reports primitive transport failures", async () => {
    const fetch: typeof globalThis.fetch = async (target, init) =>
      new Response(null, {
        headers: init?.method === "HEAD" ? { link: `<${target}.acl>; rel="acl"` } : {},
      });
    const config = { fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    const target = `${ROOT}private/chats/test.ttl`;
    expect(await port.write(target, new Uint8Array(), "text/turtle", { ifMatch: '"old"' })).toEqual(
      { etag: undefined },
    );
    expect((await port.read(target)).contentType).toBe("text/turtle");
    const client = await connect({
      ...config,
      fetch: async () => {
        throw "offline";
      },
    });
    try {
      const saved = await client.callTool({ name: "chat_save", arguments: input });
      expect(saved.isError).toBe(true);
      expect(saved.content).toEqual([expect.objectContaining({ text: "offline" })]);
    } finally {
      await client.close();
    }
  });

  it("enforces scope and redirects and preserves conditional headers on the adapter", async () => {
    const pod = fakePod();
    const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    await expect(port.read("https://evil.example/x")).rejects.toThrow(/pod-scope/);
    await expect(
      port.write("https://evil.example/x", new Uint8Array(), "text/turtle", {}),
    ).rejects.toThrow(/pod-scope/);
    const target = `${ROOT}private/chats/test.ttl`;
    pod.redirects.set(target, "https://evil.example/x");
    await expect(port.read(target)).rejects.toThrow();
    expect(pod.requests.every((r) => r.url.startsWith(ROOT))).toBe(true);
    pod.redirects.clear();
    const written = await port.write(target, new TextEncoder().encode(""), "text/turtle", {
      ifMatch: '"old"',
    });
    expect(written.etag).toBe('"chat"');
    expect(pod.requests.at(-1)?.headers.get("if-match")).toBe('"old"');
    expect((await port.read(target)).body).toEqual(new Uint8Array());
    await expect(
      createChatPodPort({ ...config, readOnly: true }).write(
        target,
        new Uint8Array(),
        "text/turtle",
        {},
      ),
    ).rejects.toThrow(/read-only/);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("deletes only conditionally, in pod scope and when writable (sst-5ax.39)", async () => {
    const pod = fakePod();
    const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    const remove = port.delete?.bind(port);
    if (!remove) throw new Error("chat port cannot delete");
    const target = `${ROOT}private/chats/claude/thread-1/m-legacy.ttl`;
    pod.resources.set(`${target}.acl`, await privateRules(target));
    await port.write(target, new TextEncoder().encode(""), "text/turtle", {
      ifNoneMatch: "*",
    });
    await expect(remove(target, { ifMatch: "" })).rejects.toThrow(/If-Match/);
    await expect(remove(target, {} as { ifMatch: string })).rejects.toThrow(/If-Match/);
    await expect(remove("https://evil.example/x", { ifMatch: '"chat"' })).rejects.toThrow(
      /pod-scope/,
    );
    await expect(
      createChatPodPort({ ...config, readOnly: true }).delete?.(target, { ifMatch: '"chat"' }),
    ).rejects.toThrow(/read-only/);
    await expect(remove(target, { ifMatch: '"stale"' })).rejects.toMatchObject({ status: 412 });
    expect(pod.resources.has(target)).toBe(true);
    await remove(target, { ifMatch: '"chat"' });
    const sent = pod.requests.filter((r) => r.method === "DELETE");
    expect(sent.map((r) => [r.url, r.headers.get("if-match")])).toEqual([
      [target, '"stale"'],
      [target, '"chat"'],
    ]);
    expect(pod.resources.has(target)).toBe(false);
    await expect(remove(target, { ifMatch: '"chat"' })).rejects.toMatchObject({ status: 404 });
  });

  // AUTHORED-BY Claude Opus 5.5
  it("verifies effective owner-only access for the redaction repair (sst-3aca)", async () => {
    const pod = fakePod();
    await seedChat(pod);
    const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER };
    const verify = createChatPodPort(config).verifyOwnerOnly;
    if (!verify) throw new Error("chat port cannot verify access");
    const chat = `${ROOT}private/chats/claude/session-1/`;
    const message = `${chat}m-m1.ttl`;
    expect(await verify(chat)).toBe(true);
    expect(await verify(message)).toBe(true);
    // A message without its own ACL inherits the conversation's default rule.
    pod.resources.delete(`${message}.acl`);
    expect(await verify(message)).toBe(true);
    // A shared rule anywhere in the effective ACL is not owner-only.
    const acl = pod.resources.get(`${chat}.acl`);
    if (!acl) throw new Error("missing conversation ACL");
    const shared = await parseRdf(acl.body, "text/turtle", { baseIRI: `${chat}.acl` });
    const friend = new Authorization(`${chat}.acl#friend`, shared, DataFactory);
    friend.type.add("http://www.w3.org/ns/auth/acl#Authorization");
    friend.accessTo = chat;
    friend.default = chat;
    friend.agent.add("https://friend.example/profile#me");
    friend.canRead = true;
    pod.resources.set(`${chat}.acl`, {
      body: await serialize([...shared], { format: "text/turtle" }),
      contentType: "text/turtle",
    });
    expect(await verify(chat)).toBe(false);
    expect(await verify(message)).toBe(false);
    pod.resources.set(`${chat}.acl`, acl);
    // No ACL anywhere up to the root, a public WAC-Allow, ACP and scope all fail closed.
    for (const url of [
      `${chat}.acl`,
      `${ROOT}private/chats/claude/.acl`,
      `${ROOT}private/chats/.acl`,
    ])
      pod.resources.delete(url);
    expect(await verify(message)).toBe(false);
    pod.resources.set(`${chat}.acl`, acl);
    const publicPod: typeof fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      if (init?.method !== "HEAD") return response;
      const headers = new Headers(response.headers);
      headers.set("wac-allow", 'user="read write", public="read"');
      return new Response(null, { status: response.status, headers });
    };
    expect(await createChatPodPort({ ...config, fetch: publicPod }).verifyOwnerOnly?.(chat)).toBe(
      false,
    );
    // Only the resource's own WAC-Allow counts: a public parent folder whose default rules
    // are owner-only does not make an inheriting message public (r4 L7).
    pod.resources.delete(`${message}.acl`);
    const publicParent: typeof fetch = async (input, init) => {
      const response = await pod.fetch(input, init);
      const target = input instanceof Request ? input.url : String(input);
      if (init?.method !== "HEAD" || target !== chat) return response;
      const headers = new Headers(response.headers);
      headers.set("wac-allow", 'user="read write", public="read"');
      return new Response(null, { status: response.status, headers });
    };
    const parentPort = createChatPodPort({ ...config, fetch: publicParent });
    expect(await parentPort.verifyOwnerOnly?.(message)).toBe(true);
    expect(await parentPort.verifyOwnerOnly?.(chat)).toBe(false);
    expect(
      await createChatPodPort({ ...config, fetch: publicPod }).verifyOwnerOnly?.(message),
    ).toBe(false);
    pod.aclLinks.set(chat, `<${chat}.acr>; rel="acl"`);
    expect(await verify(chat)).toBe(false);
    pod.aclLinks.clear();
    await expect(verify("https://evil.example/x")).rejects.toThrow(/pod-scope/);
    expect(await createChatPodPort({ ...config, webId: undefined }).verifyOwnerOnly?.(chat)).toBe(
      false,
    );
  });

  it("audits access while running the redaction repair through the real port (sst-3aca)", async () => {
    const pod = fakePod();
    await seedChat(pod, {
      ...input,
      messages: [{ id: "m1", role: "user", text: "Question", createdAt: DAY1 }],
    });
    const chat = `${ROOT}private/chats/claude/session-1/`;
    const message = `${chat}m-m1.ttl`;
    const token = "ghp_fixtureMigrationToken123";
    const stored = pod.resources.get(message);
    if (!stored) throw new Error("missing message");
    pod.resources.set(message, {
      ...stored,
      body: stored.body.replace("Question", `Use ${token}`),
    });
    // Reads carry the strong ETag the fake server's conditional requests expect.
    const tagged: typeof fetch = async (target, init) => {
      const response = await pod.fetch(target, init);
      if ((init?.method ?? "GET") !== "GET" || !response.ok) return response;
      const headers = new Headers(response.headers);
      headers.set("etag", '"chat"');
      return new Response(await response.arrayBuffer(), { status: response.status, headers });
    };
    const issues: { url: string; issue: string }[] = [];
    const writer = new ChatWriter(
      createChatPodPort({ fetch: tagged, podRoot: ROOT, webId: OWNER, readOnly: false }),
    );
    const clean = await writer.migrateRedaction({ dryRun: true, onIssue: (i) => issues.push(i) });
    expect(issues).toEqual([]);
    expect(clean).toMatchObject({ messagesRewritten: 1, failed: 0 });
    // With no ACL up to the root, nothing proves the chat is private.
    for (const url of [chat, message, `${ROOT}private/chats/claude/`, `${ROOT}private/chats/`])
      pod.resources.delete(`${url}.acl`);
    const report = await writer.migrateRedaction({ dryRun: true, onIssue: (i) => issues.push(i) });
    expect(report).toMatchObject({ messagesRewritten: 1, notOwnerOnly: 1 });
    expect(issues).toEqual([
      { url: chat, issue: "not-owner-only" },
      { url: message, issue: "not-owner-only" },
    ]);
    // The real run redacts through the port's conditional write (sst-y39x F10).
    expect(await writer.migrateRedaction()).toMatchObject({
      messagesRewritten: 1,
      notOwnerOnly: 1,
      failed: 0,
      conflicts: 0,
    });
    expect(pod.resources.get(message)?.body).not.toContain(token);
    expect(pod.resources.get(message)?.body).toContain("[REDACTED TOKEN]");
    const put = pod.requests.filter((r) => r.method === "PUT" && r.url === message).at(-1);
    expect(put?.headers.get("if-match")).toBe('"chat"');
  });

  // AUTHORED-BY Claude Sonnet 5.5
  it("deletes only chat message resources under the chat archive (sst-5ax.39)", async () => {
    const pod = fakePod();
    const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const port = createChatPodPort(config);
    const remove = port.delete?.bind(port);
    if (!remove) throw new Error("chat port cannot delete");
    const chats = `${ROOT}private/chats/`;
    const message = `${chats}claude/thread-1/m-msg_1.ttl`;
    const refused = [
      // Other resources in the pod, including auxiliary documents.
      `${ROOT}profile/card`,
      `${ROOT}private/other/claude/thread-1/m-a.ttl`,
      `${ROOT}private/chats`,
      chats,
      `${chats}claude/`,
      `${chats}claude/thread-1/`,
      `${chats}claude/thread-1/_conversation.ttl`,
      `${chats}claude/thread-1/m-msg_1.ttl.acl`,
      `${chats}claude/thread-1/.acl`,
      `${chats}claude/thread-1/m-a.txt`,
      `${chats}claude/thread-1/message.ttl`,
      `${chats}claude/thread-1/m-.ttl`,
      `${chats}claude/thread-1/m-a.ttl?x=1`,
      `${chats}claude/thread-1/m-a.ttl#it`,
      // Wrong depth or provider.
      `${chats}claude/m-a.ttl`,
      `${chats}claude/thread-1/nested/m-a.ttl`,
      `${chats}unknown/thread-1/m-a.ttl`,
      `${chats}m-a.ttl`,
      // Traversal, in plain and encoded forms.
      `${chats}claude/thread-1/../../../profile/card`,
      `${chats}claude/thread-1/%2e%2e/%2e%2e/%2e%2e/profile/card`,
      `${chats}claude/thread-1/..%2f..%2fm-a.ttl`,
      `${chats}claude/thread%2f1/m-a.ttl`,
      `${chats}claude/thread-1/m-a%2fb.ttl`,
      `${chats}claude/thread-1/%6d-a.ttl`,
      `${chats}claude/thread-1/m-${"a".repeat(201)}.ttl`,
      // Another pod origin, another host and another scheme.
      `https://evil.example/pod/private/chats/claude/thread-1/m-a.ttl`,
      `https://alice.example/other/private/chats/claude/thread-1/m-a.ttl`,
      `http://alice.example/pod/private/chats/claude/thread-1/m-a.ttl`,
    ];
    for (const url of refused) await expect(remove(url, { ifMatch: '"x"' }), url).rejects.toThrow();
    expect(pod.requests.filter((r) => r.method === "DELETE")).toEqual([]);
    for (const provider of ["claude", "chatgpt", "codex"]) {
      const target = `${chats}${provider}/thread-1/m-${"f".repeat(64)}.ttl`;
      pod.resources.set(`${target}.acl`, await privateRules(target));
      await port.write(target, new TextEncoder().encode(""), "text/turtle", { ifNoneMatch: "*" });
      await remove(target, { ifMatch: '"chat"' });
      expect(pod.resources.has(target)).toBe(false);
    }
    pod.resources.set(`${message}.acl`, await privateRules(message));
    await port.write(message, new TextEncoder().encode(""), "text/turtle", { ifNoneMatch: "*" });
    await remove(message, { ifMatch: '"chat"' });
    expect(pod.resources.has(message)).toBe(false);
    // A resource the guard refuses is untouched even when it exists.
    const metadata = `${chats}claude/thread-1/_conversation.ttl`;
    pod.resources.set(`${metadata}.acl`, await privateRules(metadata));
    await port.write(metadata, new TextEncoder().encode(""), "text/turtle", { ifNoneMatch: "*" });
    await expect(remove(metadata, { ifMatch: '"chat"' })).rejects.toThrow(/chat message/);
    expect(pod.resources.has(metadata)).toBe(true);
  });

  it("discovers relative nonstandard ACL links on absent and existing containers", async () => {
    const pod = fakePod();
    const target = `${ROOT}private/chats/`;
    pod.aclLinks.set(target, '<owner-permissions>; title="private, owner"; rel="acl"');
    const port = createChatPodPort({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    expect(await port.discoverAcl(target)).toBe(`${target}owner-permissions`);
    pod.resources.set(target, { body: "", contentType: "text/turtle" });
    expect(await port.discoverAcl(target)).toBe(`${target}owner-permissions`);
    expect(pod.requests).toHaveLength(2);
    expect(pod.requests.every((r) => r.method === "HEAD" && r.url === target)).toBe(true);
  });

  it("saves chats through a nonstandard advertised ACL confined to the chat area", async () => {
    const pod = fakePod();
    const target = `${ROOT}private/chats/`;
    pod.aclLinks.set(target, '<owner-permissions>; title="private, owner"; rel="acl"');
    const client = await connect({
      fetch: pod.fetch,
      podRoot: ROOT,
      webId: OWNER,
      readOnly: false,
    });
    try {
      const saved = await client.callTool({ name: "chat_save", arguments: input });
      expect(saved.isError).toBeFalsy();
      expect(pod.resources.has(`${target}owner-permissions`)).toBe(true);
      expect(pod.requests.find((r) => r.method === "PUT")?.url).toBe(`${target}owner-permissions`);
      expect(pod.resources.has(`${target}.acl`)).toBe(false);
    } finally {
      await client.close();
    }
  });

  it.each([
    "before",
    "during",
  ] as const)("reports access changes %s a message PUT without exposing its text", async (when) => {
    const pod = fakePod();
    const target = `${ROOT}private/chats/claude/session-1/m-m1.ttl`;
    const fetch: typeof globalThis.fetch = async (url, init) => {
      const response = await pod.fetch(url, init);
      if (init?.method === "PUT" && String(url) === (when === "before" ? `${target}.acl` : target))
        pod.aclLinks.set(target, `<${target}.acr>; rel="acl"`);
      return response;
    };
    const client = await connect({ fetch, podRoot: ROOT, webId: OWNER, readOnly: false });
    try {
      const result = await client.callTool({ name: "chat_save", arguments: input });
      expect(result.isError).toBe(true);
      const message = JSON.stringify(result.content);
      expect(message).not.toContain("Question");
      const writes = pod.requests
        .filter((request) => request.method === "PUT")
        .map(({ url }) => url);
      expect(writes).toContain(`${target}.acl`);
      if (when === "before") expect(writes).not.toContain(target);
      else {
        expect(writes).toContain(target);
        expect(message).toMatch(/others may have read.*removed/i);
        expect(
          pod.requests.find(({ method }) => method === "DELETE")?.headers.get("if-match"),
        ).toBe('"chat"');
      }
      expect(pod.resources.has(target)).toBe(false);
      expect(writes).not.toContain(target.replace("m-m1", "m-m2"));
    } finally {
      await client.close();
    }
  });

  it.each([
    "",
    '<.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
    '<.acl>; rel="acl", <.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"',
    '<.acl>; rel="acl", <.acr>; rel="HTTP://WWW.W3.ORG/NS/SOLID/ACP#ACCESSCONTROL"',
    '<one>; rel="acl", <two>; rel="acl"',
    '<.acl>; rel="acl"; anchor="/elsewhere"',
    '<.acl>; rel="acl"; rel="type"',
    '<https://evil.example/acl>; rel="acl"',
    `<${ROOT}>; rel="acl"`,
    `<${ROOT.slice(0, -1)}>; rel="acl"`,
    '<./>; rel="acl"',
    '<.acl#owner>; rel="acl"',
    '<.acl?query>; rel="acl"',
    '<.acl>; rel="acl',
  ])("refuses unusable ACL discovery before any PUT: %s", async (link) => {
    const pod = fakePod();
    pod.aclLinks.set(`${ROOT}private/chats/`, link);
    const config = { fetch: pod.fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
    const audience = vi.fn(async () => "unverifiable" as const);
    const client = await connect(config, { ...createFetchPodPort(config), audience });
    try {
      const refused = await client.callTool({ name: "chat_save", arguments: input });
      expect(refused.isError).toBe(true);
      // Only an advertised ACP access-control resource earns the explicit ACP diagnostic.
      const diagnostic = JSON.stringify(refused.content);
      if (/acp#accesscontrol/i.test(link))
        expect(refused.content).toEqual([
          {
            type: "text",
            text: "Chat protection unavailable. Ask the pod owner to check that the ACP rules for the chat and its parent folders allow only the owner, then try again.",
          },
        ]);
      else {
        expect(diagnostic).not.toContain("ACP");
        expect(diagnostic).toContain("Chat protection unavailable. Ask the pod owner");
      }
      expect(audience).toHaveBeenCalledTimes(!link || link.startsWith("<.acr>") ? 1 : 0);
      expect(pod.requests.map((r) => r.method)).toEqual(["HEAD"]);
      expect(pod.resources.size).toBe(0);
    } finally {
      await client.close();
    }
  });

  it.each([401, 403, 500, 302])("preserves ACL discovery failures (%s)", async (status) => {
    const fetch = vi.fn(
      async () =>
        new Response(null, {
          status,
          headers: { link: '<.acl>; rel="acl"', location: `${ROOT}other/` },
        }),
    );
    const port = createChatPodPort({ fetch, podRoot: ROOT, webId: OWNER, readOnly: false });
    await expect(port.discoverAcl(`${ROOT}private/chats/`)).rejects.toMatchObject({ status });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(
      `${ROOT}private/chats/`,
      expect.objectContaining({
        method: "HEAD",
        redirect: "manual",
      }),
    );
  });

  it.each([
    301, 302, 303, 307, 308,
  ])("refuses every chat PUT redirect (%s) without a second request", async (status) => {
    for (const location of [ROOT, ROOT.slice(0, -1), `${ROOT}other`, "https://evil.example/x"]) {
      const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) =>
        init?.method === "HEAD"
          ? new Response(null, { status: 404, headers: { link: `<${input}.acl>; rel="acl"` } })
          : new Response(null, { status, headers: { location } }),
      );
      const config = { fetch, podRoot: ROOT, webId: OWNER, readOnly: false };
      const pod = createFetchPodPort(config);
      const target = `${ROOT}private/chats/message.ttl`;
      const rules = await privateRules(target);
      const read = pod.read;
      pod.read = (at, options) =>
        at === `${target}.acl`
          ? Promise.resolve({ ...rules, body: new TextEncoder().encode(rules.body) })
          : read(at, options);
      const port = createChatPodPort(config, pod);
      await expect(
        port.write(target, new Uint8Array(), "text/turtle", { ifNoneMatch: "*" }),
      ).rejects.toThrow(/redirect/);
      const mutations = fetch.mock.calls.filter(([, init]) => init?.method !== "HEAD");
      expect(mutations).toEqual([
        [target, expect.objectContaining({ method: "PUT", redirect: "manual" })],
      ]);
      // Both generic discovery and governing-area discovery may inspect metadata;
      // the redirect must still never cause a second mutation or content request.
      for (const inspected of [target, `${ROOT}private/chats/`]) {
        expect(
          fetch.mock.calls.filter(
            ([url, init]) => String(url) === inspected && init?.method === "HEAD",
          ),
        ).toHaveLength(1);
      }
    }
  });

  it.each([
    301, 302, 303, 307, 308,
  ])("refuses an ACL PUT redirect (%s) without creating content", async (status) => {
    const pod = fakePod();
    const target = `${ROOT}private/chats/`;
    const acl = `${target}owner-permissions`;
    pod.aclLinks.set(target, '<owner-permissions>; rel="acl"');
    const fetch = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      if (init?.method === "PUT")
        return new Response(null, { status, headers: { location: ROOT } });
      return pod.fetch(input, init);
    });
    const client = await connect({ fetch, podRoot: ROOT, webId: OWNER, readOnly: false });
    try {
      const saved = await client.callTool({ name: "chat_save", arguments: input });
      expect(saved.isError).toBe(true);
      expect(saved.content).toEqual([
        expect.objectContaining({ text: expect.stringMatching(/redirect/) }),
      ]);
      expect(pod.resources.size).toBe(0);
      expect(
        fetch.mock.calls.filter(([, init]) => !["HEAD", "GET"].includes(init?.method ?? "")),
      ).toEqual([[acl, expect.objectContaining({ method: "PUT", redirect: "manual" })]]);
    } finally {
      await client.close();
    }
  });
});

describe("MCP chat tools on a PodPort-only server (sst-5ax.34)", () => {
  async function portable(pod: PodPort, readOnly: boolean) {
    const server = createSolidMcpServer({ pod, readOnly });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    const client = new Client({ name: "chat-port-test", version: "1.0" });
    await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
    return client;
  }
  const port = (fake: ReturnType<typeof fakePod>) =>
    createFetchPodPort({ fetch: fake.fetch, podRoot: ROOT, webId: OWNER, readOnly: false });

  it("registers chat tools, discovers ACLs through the port's HEAD and protects chats", async () => {
    const fake = fakePod();
    const pod = port(fake);
    const head = vi.spyOn(pod, "head");
    const client = await portable(pod, false);
    const names = (await client.listTools()).tools.map((tool) => tool.name);
    expect(names).toEqual(expect.arrayContaining(["chat_save", "chat_list", "chat_get"]));
    const saved = json(await client.callTool({ name: "chat_save", arguments: input }));
    expect(saved).toMatchObject({ url: `${ROOT}private/chats/claude/session-1/`, saved: 2 });
    expect(head).toHaveBeenCalledWith(`${ROOT}private/chats/claude/session-1/`);
    const acl = fake.resources.get(`${ROOT}private/chats/claude/session-1/.acl`);
    expect(acl?.body).toContain(OWNER);
    expect(acl?.body).not.toMatch(/foaf\/0\.1\/Agent|AuthenticatedAgent/);
    const got = json(
      await client.callTool({
        name: "chat_get",
        arguments: { provider: "claude", conversationId: "session-1" },
      }),
    );
    expect(got.messages.map((m: { text: string }) => m.text)).toEqual(["Question", "Answer"]);
    expect(
      json(await client.callTool({ name: "chat_list", arguments: {} })).conversations,
    ).toHaveLength(1);
  });

  it("keeps the read-only default and refuses saves without writing", async () => {
    const fake = fakePod();
    const client = await portable(port(fake), true);
    const result = await client.callTool({ name: "chat_save", arguments: input });
    expect(result.isError).toBe(true);
    expect(fake.requests.some((request) => request.method === "PUT")).toBe(false);
  });

  it("refuses an ACP pod and a missing ACL link before writing chat content", async () => {
    for (const link of [
      `<${ROOT}x.acr>; rel="http://www.w3.org/ns/solid/acp#accessControl"`,
      `<${ROOT}meta>; rel="describedby"`,
    ]) {
      const fake = fakePod();
      fake.aclLinks.set(`${ROOT}private/chats/claude/session-1/`, link);
      const client = await portable(port(fake), false);
      const result = await client.callTool({ name: "chat_save", arguments: input });
      expect(result.isError).toBe(true);
      // Ancestor containers may already exist; no conversation resource or message is written.
      expect(
        [...fake.resources.keys()].some((url) =>
          url.startsWith(`${ROOT}private/chats/claude/session-1/`),
        ),
      ).toBe(false);
    }
  });

  it("refuses an advertised ACL outside the pod or with a query", async () => {
    for (const acl of ["https://elsewhere.example/acl", `${ROOT}acl?x=1`]) {
      const fake = fakePod();
      const pod: PodPort = { ...port(fake), head: async () => ({ acl }) };
      const client = await portable(pod, false);
      const result = await client.callTool({ name: "chat_save", arguments: input });
      expect(result.isError).toBe(true);
      expect(fake.requests.some((request) => request.method === "PUT")).toBe(false);
    }
  });

  it("omits chat tools without HEAD or an owner WebID", async () => {
    const fake = fakePod();
    const { head: _head, ...headless } = port(fake);
    const ownerless = createFetchPodPort({ fetch: fake.fetch, podRoot: ROOT, readOnly: false });
    for (const pod of [headless as PodPort, ownerless]) {
      const names = (await (await portable(pod, false)).listTools()).tools.map((t) => t.name);
      expect(names).toContain("pod_read");
      expect(names).not.toContain("chat_save");
    }
  });

  it("requires a capability when the adapter is built directly", () => {
    expect(() => createChatPodPort({ podRoot: ROOT, webId: OWNER })).toThrow(TypeError);
    const fake = fakePod();
    const { head: _head, ...headless } = port(fake);
    expect(() => createChatPodPort({ podRoot: ROOT, webId: OWNER }, headless as PodPort)).toThrow(
      "Chat ACL discovery requires PodPort.head",
    );
    expect(() =>
      registerChatTools(new McpServer({ name: "x", version: "1" }), { podRoot: ROOT }),
    ).toThrow(TypeError);
  });
});
