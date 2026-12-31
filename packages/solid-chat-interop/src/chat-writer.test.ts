// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { parseRdf } from "@jeswr/fetch-rdf";
import {
  LiteralAs,
  LiteralFrom,
  NamedNodeAs,
  NamedNodeFrom,
  OptionalAs,
  SetFrom,
} from "@rdfjs/wrapper";
import { AclResource, Authorization } from "@solid/object";
import { DataFactory, Store } from "n3";
import { describe, expect, it, vi } from "vitest";
import { IDLE, recoveryTurtle } from "./archive-recovery.js";
import { chatConversationId, normalizeChatAccount, redactChatAccount } from "./chat-account.js";
import { type ChatConversation, type ChatPodPort, ChatWriter } from "./chat-writer.js";
import { ConversationProvenanceDoc } from "./conversation-provenance.js";
import { ownerOnlyChatAcl } from "./index.js";
import { parseAs2, storeToTurtle } from "./reconcile.js";
import { redactSecretFields } from "./redact.js";
import {
  DCT_TYPE,
  FOAF_ACCOUNT_NAME,
  PROV_ACTIVITY,
  PROV_AGENT,
  PROV_GENERATED_AT_TIME,
  PROV_WAS_ATTRIBUTED_TO,
  PROV_WAS_GENERATED_BY,
  XSD,
} from "./vocab.js";

const ROOT = "https://alice.example/pod/";
const OWNER = `${ROOT}profile/card#me`;
const DAY1 = "2026-10-24T12:00:00.000Z";
const DAY2 = "2026-10-25T12:00:00.000Z";
const CONTENT_FILES = ["_conversation.ttl", "m-msg-1.ttl"];
const decoder = new TextDecoder();
function httpError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}

class MemoryPod implements ChatPodPort {
  root = ROOT;
  webId = OWNER;
  resources = new Map<string, { body: Uint8Array; contentType: string }>();
  writes: { url: string; body: Uint8Array; cond: { ifMatch?: string; ifNoneMatch?: "*" } }[] = [];
  reads: string[] = [];
  aclLinks = new Map<string, string>();
  verifiesAclFreeWrites?: boolean;
  async discoverAcl(url: string): Promise<string | undefined> {
    return this.aclLinks.get(url) ?? `${url}.acl`;
  }
  failUrl?: string;
  failStatus = 403;
  poison: { url: string; isContainer: boolean }[] = [];
  async read(url: string) {
    this.reads.push(url);
    const resource = this.resources.get(url);
    if (!resource) throw httpError(404);
    return resource;
  }
  async list(container: string) {
    return [...this.resources.keys()]
      .filter(
        (url) =>
          url.startsWith(container) &&
          url !== container &&
          !url.slice(container.length).replace(/\/$/, "").includes("/"),
      )
      .map((url) => ({ url, isContainer: url.endsWith("/") }))
      .concat(this.poison);
  }
  async write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: { ifMatch?: string; ifNoneMatch?: "*" },
  ) {
    this.writes.push({ url, body, cond });
    if (url === this.failUrl) throw httpError(this.failStatus);
    if (cond.ifNoneMatch === "*" && this.resources.has(url)) throw httpError(412);
    this.resources.set(url, { body, contentType });
    return {};
  }
}
function conversation(overrides: Partial<ChatConversation> = {}): ChatConversation {
  return {
    provider: "claude",
    conversationId: "thread-1",
    title: "A chat",
    channel: "mcp",
    messages: [
      { id: "msg-1", role: "user", text: 'Hello "world" <x>', createdAt: DAY1 },
      { id: "msg-2", role: "assistant", text: "Hello back", createdAt: DAY2 },
    ],
    ...overrides,
  };
}

describe("ChatWriter", () => {
  it("does not take a missing discovery result as permission to skip WAC", async () => {
    const pod = new MemoryPod();
    pod.discoverAcl = async () => undefined;
    await expect(new ChatWriter(pod).save(conversation())).rejects.toThrow(
      "Chat protection unavailable",
    );
    expect(pod.writes).toEqual([]);
  });

  it("accepts an owner-only port without an ACL, preserves messages and checks replays", async () => {
    const pod = new MemoryPod();
    const discover = vi.fn(async (_url: string) => undefined);
    pod.verifiesAclFreeWrites = true;
    pod.discoverAcl = discover;
    const writer = new ChatWriter(pod);
    const saved = await writer.save(conversation());
    expect(saved).toMatchObject({ saved: 2, skipped: 0 });
    const targets = [
      `${ROOT}private/chats/`,
      `${ROOT}private/chats/claude/`,
      saved.url,
      `${saved.url}_conversation.ttl`,
      `${saved.url}m-msg-1.ttl`,
      `${saved.url}m-msg-2.ttl`,
    ];
    expect(discover.mock.calls.map(([at]) => at)).toEqual(targets);
    expect([...pod.resources.keys()]).toEqual(targets);
    expect(pod.writes.every(({ cond }) => cond.ifNoneMatch === "*")).toBe(true);
    const original = new Map(pod.resources);
    discover.mockClear();
    await expect(writer.save(conversation({ title: "Different" }))).resolves.toMatchObject({
      saved: 0,
      skipped: 2,
    });
    expect(discover.mock.calls.map(([at]) => at)).toEqual(targets.flatMap((url) => [url, url]));
    expect(pod.resources).toEqual(original);
    expect(pod.reads.every((at) => at.endsWith("_redaction.ttl"))).toBe(true);
  });

  it("requires a dedicated ACL for recovery records even on a private ACL-free port", async () => {
    const pod = new MemoryPod();
    const record = `${ROOT}private/chats/claude/thread-1/_redaction.ttl`;
    const body = new TextEncoder().encode(await recoveryTurtle(record, IDLE));
    const discover = vi.fn(async (_url: string) => undefined);
    pod.verifiesAclFreeWrites = true;
    pod.discoverAcl = discover;
    pod.read = async (url) => {
      expect(url).toBe(record);
      return { body, contentType: "text/turtle", etag: '"idle"' };
    };
    await expect(new ChatWriter(pod).save(conversation())).rejects.toThrow(
      "chat repair status could not be verified",
    );
    expect(discover).toHaveBeenLastCalledWith(record);
    expect(pod.writes).toEqual([]);
  });

  it("stops at an invalid empty ACL and when a replay changes access model", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    pod.discoverAcl = async () => "";
    await expect(writer.save(conversation())).rejects.toThrow("Chat protection unavailable");
    expect(pod.writes).toEqual([]);
    pod.verifiesAclFreeWrites = true;
    pod.discoverAcl = async () => undefined;
    await writer.save(conversation());
    pod.writes.length = 0;
    pod.discoverAcl = async (url) => (pod.writes.length ? `${url}.acl` : undefined);
    await expect(writer.save(conversation())).rejects.toThrow("association changed");
    expect(pod.writes.map(({ url }) => url)).toEqual([`${ROOT}private/chats/`]);
  });
  it.each([
    [
      "Before AKIA0000",
      "000000000000 After",
      "Safe",
      "Before [REDACTED]",
      "[REDACTED] After",
      "Safe",
    ],
    [
      "Safe",
      "Before ghp_fixture",
      "Token123 After",
      "Safe",
      "Before [REDACTED TOKEN]",
      "[REDACTED] After",
    ],
  ])("redacts title/message and message/message joins before IDs or writes %#", async (title, first, second, a, b, c) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const raw = conversation({
      title,
      messages: [
        { role: "user", text: first, createdAt: DAY1 },
        { role: "assistant", text: second, createdAt: DAY2 },
      ],
    });
    await writer.save(raw);
    const got = await writer.get("claude", "thread-1");
    expect([got.title, ...got.messages.map((message) => message.text)]).toEqual([a, b, c]);
    const fields = redactSecretFields([title, first, second]);
    expect(
      await writer.save({
        ...raw,
        title: fields[0] as string,
        messages: raw.messages.map((message, index) => ({
          ...message,
          text: fields[index + 1] as string,
        })),
      }),
    ).toMatchObject({ saved: 0, skipped: 2 });
    expect(raw.title).toBe(title);
    expect(raw.messages[0]?.text).toBe(first);
  });

  it("normalizes format characters before persistence and preserves admitted emoji", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const emoji = "👨‍👩‍👧‍👦 👩🏽‍💻 🏴\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}";
    await writer.save(
      conversation({
        title: `${emoji} gh\u200Bp_fixture`,
        messages: [
          {
            id: "msg-1",
            role: "user",
            text: `${emoji} sk\u2060-fixture\uFEFF-token`,
            createdAt: DAY1,
          },
        ],
      }),
    );
    const got = await writer.get("claude", "thread-1");
    expect(got.title).toBe(`${emoji} [REDACTED TOKEN]`);
    expect(got.messages[0]?.text).toBe(`${emoji} [REDACTED TOKEN]`);
    for (const write of pod.writes)
      expect(decoder.decode(write.body)).not.toMatch(/[\u200B\u2060\uFEFF]/u);
  });

  it("keeps two account-scoped conversations distinct and their first provenance immutable", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    vi.useFakeTimers();
    try {
      vi.setSystemTime(DAY1);
      const ids = await Promise.all(
        ["Personal", "Work"].map((account) => chatConversationId("thread-1", account)),
      );
      expect(new Set(ids).size).toBe(2);
      for (const [index, account] of ["Personal", "Work"].entries()) {
        const id = ids[index] as string;
        const input = conversation({
          conversationId: id,
          account,
          channel: "export",
          generatedAtTime: DAY2,
        });
        const { url } = await writer.save(input);
        expect(url).not.toContain(account);
        const metadataUrl = `${url}_conversation.ttl`;
        const before = await pod.read(metadataUrl);
        const dataset = await parseRdf(decoder.decode(before.body), "text/turtle");
        const doc = new ConversationProvenanceDoc(`${metadataUrl}#it`, dataset, DataFactory);
        expect(doc.attributedTo).toBe(`${metadataUrl}#account`);
        expect(doc.generatedBy).toBe(`${metadataUrl}#capture`);
        expect(doc.generatedAt?.toISOString()).toBe(DAY1);
        const agent = new ConversationProvenanceDoc(
          doc.attributedTo as string,
          dataset,
          DataFactory,
        );
        expect([...agent.types]).toEqual([PROV_AGENT]);
        expect(agent.accountName).toBe(account);
        const capture = new ConversationProvenanceDoc(
          doc.generatedBy as string,
          dataset,
          DataFactory,
        );
        expect([...capture.types]).toEqual([PROV_ACTIVITY]);
        expect(capture.channel).toBe("export");
        // Datatype is part of the serialization contract, in addition to typed values.
        expect(
          [...dataset].find((q) => q.predicate.value === PROV_GENERATED_AT_TIME)?.object,
        ).toMatchObject({ datatype: { value: `${XSD}dateTime` } });
        vi.setSystemTime(DAY2);
        expect(await writer.save({ ...input, channel: "hook" })).toMatchObject({
          saved: 0,
          skipped: 2,
        });
        expect(await pod.read(metadataUrl)).toEqual(before);
        expect(await writer.get("claude", id)).toMatchObject({
          account,
          channel: "export",
          generatedAtTime: DAY1,
        });
        vi.setSystemTime(DAY1);
      }
      expect((await writer.list()).conversations).toHaveLength(2);
      expect((await writer.list({ account: " Work " })).conversations).toMatchObject([
        { account: "Work" },
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("normalizes account identity, redacts stored labels, and preserves no-label IDs", async () => {
    expect(await chatConversationId("thread-1")).toBe("thread-1");
    expect(await chatConversationId("thread-1", " Cafe\u0301 ")).toBe(
      await chatConversationId("thread-1", "Café"),
    );
    expect(normalizeChatAccount(" a ")).toBe("a");
    expect(normalizeChatAccount("a".repeat(64))).toHaveLength(64);
    expect(normalizeChatAccount("e\u0301".repeat(64))).toBe("é".repeat(64));
    expect(redactChatAccount(`${"a".repeat(56)} token=a`)).toBe("[REDACTED]");
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const account = "token=fixture-secret";
    const id = await chatConversationId("thread-1", account);
    expect(id).not.toBe(await chatConversationId("thread-1", "token=other-secret"));
    await writer.save(conversation({ account, conversationId: id }));
    expect((await writer.get("claude", id)).account).toBe("token=[REDACTED]");
    expect(JSON.stringify(pod.writes)).not.toContain("fixture-secret");
    for (const resource of pod.resources.values())
      expect(decoder.decode(resource.body)).not.toContain("fixture-secret");
    const { url } = await writer.save(conversation());
    const dataset = await parseRdf(
      decoder.decode((await pod.read(`${url}_conversation.ttl`)).body),
      "text/turtle",
    );
    const doc = new ConversationProvenanceDoc(`${url}_conversation.ttl#it`, dataset, DataFactory);
    expect(doc.attributedTo).toBeUndefined();
    expect([
      ...new ConversationProvenanceDoc(`${url}_conversation.ttl#account`, dataset, DataFactory)
        .types,
    ]).toEqual([]);
    expect(doc.generatedAt).toBeInstanceOf(Date);
    expect(doc.generatedBy).toBe(`${url}_conversation.ttl#capture`);
  });

  it.each([
    "",
    " ",
    "a".repeat(65),
    "a\n",
    "a\u0000b",
    "a\u007fb",
    "a\u0085b",
    "a\u200db",
    "a\u202eb",
    2,
    null,
  ])("rejects invalid account labels without writes %#", async (account) => {
    const pod = new MemoryPod();
    const label = account as string;
    expect(() => normalizeChatAccount(label)).toThrow("Invalid chat account label");
    await expect(chatConversationId("thread-1", label)).rejects.toThrow(
      "Invalid chat account label",
    );
    await expect(new ChatWriter(pod).save(conversation({ account: label }))).rejects.toThrow(
      "Invalid chat account label",
    );
    await expect(new ChatWriter(pod).list({ account: label })).rejects.toThrow(
      "Invalid chat account label",
    );
    expect(pod.writes).toEqual([]);
  });

  it.each([
    undefined,
    "email",
    "",
    "MCP",
  ])("refuses an absent or unsupported capture channel %#", async (channel) => {
    const pod = new MemoryPod();
    await expect(
      new ChatWriter(pod).save(conversation({ channel: channel as "mcp" })),
    ).rejects.toThrow(/channel/);
    expect(pod.writes).toEqual([]);
  });

  it("replays legacy no-account metadata at its original URL without synthesizing provenance", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const { url } = await writer.save(conversation());
    const metadataUrl = `${url}_conversation.ttl`;
    const resource = await pod.read(metadataUrl);
    const dataset = await parseRdf(decoder.decode(resource.body), "text/turtle");
    const doc = new ConversationProvenanceDoc(`${metadataUrl}#it`, dataset, DataFactory);
    doc.generatedAt = undefined;
    doc.generatedBy = undefined;
    // Account and activity nodes are not followed or fetched when provenance is absent.
    const before = await storeToTurtle(dataset);
    resource.body = new TextEncoder().encode(before);
    await writer.save(conversation());
    expect(decoder.decode((await pod.read(metadataUrl)).body)).toBe(before);
    expect(await writer.get("claude", "thread-1")).toEqual({
      ...conversation({ channel: undefined }),
      url,
      channel: undefined,
    });
  });

  it.each([
    "account-link",
    "account-type",
    "account-label",
    "account-label-long",
    "account-label-empty",
    "account-label-control",
    "account-label-iri",
    "account-duplicate",
    "capture-link",
    "capture-type",
    "capture-duplicate",
    "channel",
    "channel-iri",
    "channel-language",
    "channel-duplicate",
    "timestamp-invalid",
    "timestamp-invalid-date",
    "timestamp-feb-30",
    "timestamp-non-leap-feb-29",
    "timestamp-hour-24",
    "timestamp-nozone",
    "timestamp-date",
    "timestamp-duplicate",
  ])("fails closed on malformed stored provenance: %s", async (mutation) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const { url } = await writer.save(conversation({ account: "Work" }));
    const metadataUrl = `${url}_conversation.ttl`;
    const resource = await pod.read(metadataUrl);
    const dataset = await parseRdf(decoder.decode(resource.body), "text/turtle");
    const doc = new ConversationProvenanceDoc(`${metadataUrl}#it`, dataset, DataFactory);
    const agent = new ConversationProvenanceDoc(doc.attributedTo as string, dataset, DataFactory);
    const capture = new ConversationProvenanceDoc(doc.generatedBy as string, dataset, DataFactory);
    if (mutation === "account-link") doc.attributedTo = "https://evil.example/agent";
    if (mutation === "account-type") agent.types.clear();
    if (mutation === "account-label") agent.accountName = undefined;
    if (mutation === "account-label-long") agent.accountName = "a".repeat(65);
    if (mutation === "account-label-empty") agent.accountName = " ";
    if (mutation === "account-label-control") agent.accountName = "a\u200bb";
    if (mutation === "account-label-iri")
      OptionalAs.object(agent, FOAF_ACCOUNT_NAME, "https://evil.example/", NamedNodeFrom.string);
    if (mutation === "account-duplicate")
      SetFrom.subjectPredicate(
        doc,
        PROV_WAS_ATTRIBUTED_TO,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).add(`${metadataUrl}#another-account`);
    if (mutation === "capture-link") doc.generatedBy = "https://evil.example/capture";
    if (mutation === "capture-type") capture.types.clear();
    if (mutation === "capture-duplicate")
      SetFrom.subjectPredicate(
        doc,
        PROV_WAS_GENERATED_BY,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      ).add(`${metadataUrl}#another-capture`);
    if (mutation === "channel") capture.channel = "other";
    if (mutation === "channel-iri")
      OptionalAs.object(capture, DCT_TYPE, "mcp", NamedNodeFrom.string);
    if (mutation === "channel-language")
      OptionalAs.object(capture, DCT_TYPE, { lang: "en", string: "mcp" }, LiteralFrom.langString);
    if (mutation === "channel-duplicate")
      SetFrom.subjectPredicate(capture, DCT_TYPE, LiteralAs.string, LiteralFrom.string).add("hook");
    if (mutation === "timestamp-invalid" || mutation === "timestamp-nozone")
      OptionalAs.object(
        doc,
        PROV_GENERATED_AT_TIME,
        [`${XSD}dateTime`, mutation === "timestamp-invalid" ? "invalid" : "2026-10-24T12:00:00"],
        LiteralFrom.datatypeTuple,
      );
    if (mutation === "timestamp-invalid-date")
      OptionalAs.object(
        doc,
        PROV_GENERATED_AT_TIME,
        [`${XSD}dateTime`, "2026-99-99T00:00:00Z"],
        LiteralFrom.datatypeTuple,
      );
    if (
      mutation === "timestamp-feb-30" ||
      mutation === "timestamp-non-leap-feb-29" ||
      mutation === "timestamp-hour-24"
    )
      OptionalAs.object(
        doc,
        PROV_GENERATED_AT_TIME,
        [
          `${XSD}dateTime`,
          {
            "timestamp-feb-30": "2026-02-30T00:00:00Z",
            "timestamp-non-leap-feb-29": "2025-02-29T12:00:00+01:00",
            "timestamp-hour-24": "2026-10-24T24:00:00Z",
          }[mutation],
        ],
        LiteralFrom.datatypeTuple,
      );
    if (mutation === "timestamp-date")
      OptionalAs.object(doc, PROV_GENERATED_AT_TIME, new Date(DAY1), LiteralFrom.date);
    if (mutation === "timestamp-duplicate")
      SetFrom.subjectPredicate(
        doc,
        PROV_GENERATED_AT_TIME,
        LiteralAs.date,
        LiteralFrom.dateTime,
      ).add(new Date(DAY2));
    resource.body = new TextEncoder().encode(await storeToTurtle(dataset));
    await expect(writer.get("claude", "thread-1")).rejects.toThrow();
    await expect(writer.list()).rejects.toThrow();
    expect(pod.reads.every((read) => read.startsWith(ROOT))).toBe(true);
  });

  it.each([
    ["2024-02-29T23:59:59.5+14:00", "2024-02-29T09:59:59.500Z"],
    ["2000-02-29T00:00:00Z", "2000-02-29T00:00:00.000Z"],
    ["2026-12-31T23:59:59-12:00", "2027-01-01T11:59:59.000Z"],
  ])("reads valid calendar timestamp %s", (value, iso) => {
    const doc = new ConversationProvenanceDoc("https://pod.example/c#it", new Store(), DataFactory);
    OptionalAs.object(
      doc,
      PROV_GENERATED_AT_TIME,
      [`${XSD}dateTime`, value],
      LiteralFrom.datatypeTuple,
    );
    expect(doc.generatedAt?.toISOString()).toBe(iso);
  });

  it.each([
    "1900-02-29T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-00-10T00:00:00Z",
    "2026-01-00T00:00:00Z",
    "2026-01-01T23:60:00Z",
    "2026-01-01T23:00:60Z",
    "2026-01-01T00:00:00+15:00",
    "2026-01-01T00:00:00+01:60",
  ])("rejects impossible calendar timestamp %s", (value) => {
    const doc = new ConversationProvenanceDoc("https://pod.example/c#it", new Store(), DataFactory);
    OptionalAs.object(
      doc,
      PROV_GENERATED_AT_TIME,
      [`${XSD}dateTime`, value],
      LiteralFrom.datatypeTuple,
    );
    expect(() => doc.generatedAt).toThrow("Invalid conversation provenance timestamp");
  });

  it("writes canonical AS2 and preserves immutable message IDs on re-save", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const input = conversation();
    const first = await writer.save(input);
    expect(first).toEqual({ url: `${ROOT}private/chats/claude/thread-1/`, saved: 2, skipped: 0 });
    const messageUrl = `${first.url}m-msg-1.ttl`;
    const before = decoder.decode((await pod.read(messageUrl)).body);
    const parsed = await parseAs2(messageUrl, before);
    expect(parsed).toMatchObject({
      content: input.messages[0]?.text,
      author: OWNER,
      published: DAY1,
      room: first.url,
      mediaType: "text/plain",
    });
    expect(
      await writer.save({
        ...input,
        title: "Replacement title",
        messages: input.messages.map((m) => ({ ...m, text: "Changed" })),
      }),
    ).toEqual({ ...first, saved: 0, skipped: 2 });
    expect(decoder.decode((await pod.read(messageUrl)).body)).toBe(before);
    const got = await writer.get("claude", "thread-1");
    expect(got).toEqual({ ...input, url: first.url, generatedAtTime: expect.any(String) });
    const writes = pod.writes.filter((w) => /m-msg-.*\.ttl$/.test(w.url));
    expect(writes.every((w) => w.cond.ifNoneMatch === "*")).toBe(true);
    const assistant = await parseAs2(
      `${first.url}m-msg-2.ttl`,
      decoder.decode((await pod.read(`${first.url}m-msg-2.ttl`)).body),
    );
    expect(assistant?.author).toBeUndefined();
  });

  it("derives deterministic IDs for ID-less input and tolerates concurrent replays", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const input = conversation({
      provider: "codex",
      messages: [{ role: "tool", text: "Read", createdAt: "2026-10-24T13:00:00+01:00" }],
    });
    const results = await Promise.all([writer.save(input), writer.save(input)]);
    expect(results.reduce((sum, r) => sum + r.saved, 0)).toBe(1);
    const saved = await writer.get("codex", "thread-1");
    expect(saved.messages[0]?.id).toMatch(/^[a-f0-9]{64}$/);
    expect(saved.messages[0]).toMatchObject({ role: "tool", createdAt: DAY1 });
    expect(
      (
        await writer.save({
          ...input,
          messages: [
            { ...(input.messages[0] as ChatConversation["messages"][number]), createdAt: DAY1 },
          ],
        })
      ).saved,
    ).toBe(0);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("redacts credentials in titles and messages from every caller before any write", async () => {
    const token = "ghp_fixtureWriterToken123";
    const pem = "-----BEGIN PRIVATE KEY-----\nFAKE_WRITER_KEY\n-----END PRIVATE KEY-----";
    const raw = conversation({
      title: `Deploy with ${token}`,
      messages: [
        { role: "user", text: `Use ${token}\n${pem}\nthanks`, createdAt: DAY1 },
        {
          id: "msg-2",
          role: "assistant",
          text: "Authorization: Bearer FAKE_BEARER",
          createdAt: DAY2,
        },
      ],
    });
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    expect((await writer.save(raw)).saved).toBe(2);
    for (const write of pod.writes)
      for (const secret of [token, "FAKE_WRITER_KEY", "FAKE_BEARER"]) {
        expect(decoder.decode(write.body)).not.toContain(secret);
        expect(write.url).not.toContain(secret);
      }
    const got = await writer.get("claude", "thread-1");
    // Separator-free joins also cover the following word after a token-ending title.
    expect(got.title).toBe("Deploy with [REDACTED TOKEN]");
    expect(got.messages.map((m) => m.text)).toEqual([
      "[REDACTED] [REDACTED TOKEN]\n[REDACTED PRIVATE KEY]\nthanks",
      "[REDACTED AUTHORIZATION]",
    ]);
    // Input a capture caller already redacted maps to the same derived ID, so it is a replay.
    const preRedacted = new ChatWriter(pod);
    const fields = redactSecretFields([raw.title, ...raw.messages.map((m) => m.text)]);
    expect(
      await preRedacted.save({
        ...raw,
        title: fields[0] as string,
        messages: raw.messages.map((m, index) => ({ ...m, text: fields[index + 1] as string })),
      }),
    ).toMatchObject({ saved: 0, skipped: 2 });
  });

  it.each([
    ["prose ".repeat(156), "-----END PRIVATE KEY-----\nAfter"],
    ["connect to https://bob:pw@db.example.com", "@alice can you check?"],
    ["see https://example.com:8080/", "@alice thanks"],
  ])("keeps IDs stable before appended footer/mention: %s", async (text, next) => {
    const writer = new ChatWriter(new MemoryPod());
    const first = { role: "user" as const, text, createdAt: DAY1 };
    const input = conversation({ title: "My title", messages: [first] });
    expect(await writer.save(input)).toMatchObject({ saved: 1, skipped: 0 });
    const before = await writer.get("claude", "thread-1");
    expect(
      await writer.save({
        ...input,
        messages: [first, { role: "assistant", text: next, createdAt: DAY2 }],
      }),
    ).toMatchObject({ saved: 1, skipped: 1 });
    const after = await writer.get("claude", "thread-1");
    expect(after.title).toBe("My title");
    expect(after.messages).toHaveLength(2);
    expect(after.messages[0]).toEqual(before.messages[0]);
  });

  it.each([
    'export API_KEY="fixture"',
    "export API_KEY='fixture'",
  ])("keeps completed assignment text and IDs identical when Thanks is appended: %s", async (text) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const first = { role: "user" as const, text, createdAt: DAY1 };
    const input = conversation({ messages: [first] });
    expect(await writer.save(input)).toMatchObject({ saved: 1, skipped: 0 });
    const before = (await writer.get("claude", "thread-1")).messages[0];
    const expected = text.replace("fixture", "[REDACTED]");
    expect(before?.text).toBe(expected);
    const appended = {
      ...input,
      messages: [first, { role: "assistant" as const, text: "Thanks", createdAt: DAY2 }],
    };
    expect(await writer.save(appended)).toMatchObject({ saved: 1, skipped: 1 });
    const after = await writer.get("claude", "thread-1");
    expect(after.messages).toHaveLength(2);
    expect(after.messages[0]?.text).toBe(expected);
    expect(after.messages[0]?.id).toBe(before?.id);
    expect(after.messages[0]).toEqual(before);
    expect(after.messages[1]?.text).toBe("Thanks");
    expect([...pod.resources.keys()].filter((url) => /\/m-[^/]+\.ttl$/.test(url))).toHaveLength(2);
    expect(await writer.save(appended)).toMatchObject({ saved: 0, skipped: 2 });
  });

  it.each([
    "sk-abc",
    "ghp_fixtureToken",
    "github_pat_fixtureToken",
    "AKIA0000000000000000",
    "ASIA0000000000000000",
    "AIDA0000000000000000",
    "AROA0000000000000000",
    "eyJabc.def.ghi",
    "Authorization: Bearer fixture",
    "Proxy-Authorization: Basic fixture",
    "-----BEGIN PRIVATE KEY-----\nfixture\n-----END PRIVATE KEY-----",
    "-----BEGIN RSA PRIVATE KEY-----\nfixture",
    "fixture\n-----END EC PRIVATE KEY-----",
    "password=hunter2",
    'const apiKey = "hunter2"',
    "const token: string = 'hunter2'",
    "\nVALUE=hunter2",
    "tool --password hunter2",
    "?token=hunter2",
    "https://bob:hunter2@h.test/",
  ])("keeps content-derived IDs stable on incremental saves: %s", async (secret) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const first = { role: "user" as const, text: `Here's my key ${secret}`, createdAt: DAY1 };
    const input = conversation({ title: "t", messages: [first] });
    expect(await writer.save(input)).toMatchObject({ saved: 1, skipped: 0 });
    const before = (await writer.get("claude", "thread-1")).messages[0];
    const appended = {
      ...input,
      messages: [first, { role: "assistant" as const, text: "Thanks", createdAt: DAY2 }],
    };
    expect(await writer.save(appended)).toMatchObject({ saved: 1, skipped: 1 });
    const after = await writer.get("claude", "thread-1");
    expect(after.messages).toHaveLength(2);
    expect(after.messages[0]).toEqual(before);
    expect([...pod.resources.keys()].filter((url) => /m-[a-f0-9]+\.ttl$/.test(url))).toHaveLength(
      2,
    );
    expect(await writer.save(appended)).toMatchObject({ saved: 0, skipped: 2 });
  });

  it("writes only owner ACLs before containers and content", async () => {
    const pod = new MemoryPod();
    await new ChatWriter(pod).save(conversation());
    expect(pod.writes[0]?.url).toBe(`${ROOT}private/chats/.acl`);
    const aclWrites = pod.writes.filter((w) => w.url.endsWith(".acl"));
    expect(aclWrites).toHaveLength(6);
    for (const write of aclWrites) {
      const dataset = await parseRdf(decoder.decode(write.body), "text/turtle", {
        baseIRI: write.url,
      });
      const authorizations = [...new AclResource(dataset, DataFactory).authorizations];
      expect(authorizations).toHaveLength(1);
      const auth = authorizations[0];
      if (!auth) throw new Error("Missing owner authorization");
      expect([...auth.agent]).toEqual([OWNER]);
      expect([...auth.agentClass]).toEqual([]);
      expect([...auth.mode].sort()).toEqual(
        ["Control", "Read", "Write"].map((m) => `http://www.w3.org/ns/auth/acl#${m}`).sort(),
      );
      expect(auth.accessTo).toBe(write.url.slice(0, -4));
      expect(auth.default).toBe(auth.accessTo?.endsWith("/") ? auth.accessTo : undefined);
      expect(pod.writes.findIndex((w) => w.url === auth.accessTo)).toBeGreaterThan(
        pod.writes.indexOf(write),
      );
    }
    expect(pod.writes.some((w) => w.url === `${ROOT}private/.acl`)).toBe(false);
  });

  describe.each([false, true])("content ACLs with existing resource = %s", (existing) => {
    it.each(
      ["", ...CONTENT_FILES].flatMap((file) =>
        (["accessTo", "default"] as const).flatMap((predicate) =>
          [false, true].map((sharedAuthorization) => ({ file, predicate, sharedAuthorization })),
        ),
      ),
    )("rejects shared ACLs for '$file' ($predicate, shared authorization = $sharedAuthorization)", async ({
      file,
      predicate,
      sharedAuthorization,
    }) => {
      const pod = new MemoryPod();
      const writer = new ChatWriter(pod);
      if (existing) await writer.save(conversation());
      const resource = `${ROOT}private/chats/claude/thread-1/${file}`;
      const original = pod.resources.get(resource);
      const acl = `${ROOT}permissions/shared.ttl`;
      pod.aclLinks.set(resource, acl);
      const unrelated = `${ROOT}other/`;
      pod.aclLinks.set(unrelated, acl);
      const store = new Store();
      const targetAuth = new Authorization(`${acl}#target`, store, DataFactory);
      targetAuth.type.add("http://www.w3.org/ns/auth/acl#Authorization");
      targetAuth.accessTo = resource;
      targetAuth.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
      targetAuth.canRead = true;
      const unrelatedAuth = sharedAuthorization
        ? targetAuth
        : new Authorization(`${acl}#unrelated`, store, DataFactory);
      unrelatedAuth.type.add("http://www.w3.org/ns/auth/acl#Authorization");
      unrelatedAuth.agent.add(OWNER);
      unrelatedAuth.canRead = true;
      const targets = SetFrom.subjectPredicate(
        unrelatedAuth,
        `http://www.w3.org/ns/auth/acl#${predicate}`,
        NamedNodeAs.string,
        NamedNodeFrom.string,
      );
      if (sharedAuthorization) targets.add(resource);
      targets.add(unrelated);
      const originalAcl = {
        body: new TextEncoder().encode(await storeToTurtle(store)),
        contentType: "text/turtle",
      };
      pod.resources.set(acl, originalAcl);
      pod.writes = [];

      await expect(writer.save(conversation())).rejects.toThrow(/shared chat ACL/i);
      expect(pod.resources.get(acl)).toBe(originalAcl);
      expect(pod.resources.get(resource)).toBe(original);
      expect(pod.writes.some((write) => write.url === acl || write.url === resource)).toBe(false);
      expect(pod.writes.some((write) => write.url.endsWith("m-msg-2.ttl"))).toBe(false);
    });

    it.each(
      CONTENT_FILES,
    )("replaces public grants before creating or skipping %s", async (file) => {
      const pod = new MemoryPod();
      const writer = new ChatWriter(pod);
      if (existing) await writer.save(conversation());
      const resource = `${ROOT}private/chats/claude/thread-1/${file}`;
      const original = pod.resources.get(resource);
      const acl = `${ROOT}permissions/${file}`;
      pod.aclLinks.set(resource, acl);
      const store = new Store();
      const publicAuth = new Authorization(`${acl}#public`, store, DataFactory);
      publicAuth.type.add("http://www.w3.org/ns/auth/acl#Authorization");
      publicAuth.accessTo = resource;
      publicAuth.agentClass.add("http://xmlns.com/foaf/0.1/Agent");
      publicAuth.canRead = true;
      pod.resources.set(acl, {
        body: new TextEncoder().encode(await storeToTurtle(store)),
        contentType: "text/turtle",
      });
      pod.writes = [];
      const write = pod.write.bind(pod);
      // Inspect permissions at the moment the content PUT (including 412) is attempted.
      pod.write = async (url, body, contentType, cond) => {
        if (url === resource) {
          const dataset = await parseRdf(decoder.decode((await pod.read(acl)).body), "text/turtle");
          const authorizations = [...new AclResource(dataset, DataFactory).authorizations];
          expect(authorizations).toHaveLength(1);
          const auth = authorizations[0];
          expect(auth?.accessTo).toBe(resource);
          expect(auth?.default).toBeUndefined();
          expect([...(auth?.agent ?? [])]).toEqual([OWNER]);
          expect([...(auth?.agentClass ?? [])]).toEqual([]);
          expect(auth?.canRead).toBe(true);
          expect(auth?.canWrite).toBe(true);
          expect(auth?.canReadWriteAcl).toBe(true);
        }
        return write(url, body, contentType, cond);
      };
      expect(await writer.save(conversation({ title: "Replacement title" }))).toMatchObject({
        saved: existing ? 0 : 2,
        skipped: existing ? 2 : 0,
      });
      const contentIndex = pod.writes.findIndex((w) => w.url === resource);
      expect(contentIndex).toBeGreaterThan(0);
      expect(pod.writes[contentIndex - 1]?.url).toBe(acl);
      expect(pod.writes[contentIndex]?.cond).toEqual({ ifNoneMatch: "*" });
      expect(pod.writes.some((w) => w.url === `${resource}.acl`)).toBe(false);
      if (existing) expect(pod.resources.get(resource)).toBe(original);
    });

    it.each(CONTENT_FILES)("fails closed on ACL errors for %s", async (file) => {
      for (const failure of ["discovery", "read", "unsupported", 403, 412, 500] as const) {
        const pod = new MemoryPod();
        const writer = new ChatWriter(pod);
        if (existing) await writer.save(conversation());
        const resource = `${ROOT}private/chats/claude/thread-1/${file}`;
        const acl = `${resource}.acl`;
        const error = httpError(403);
        if (failure === "discovery") {
          const discoverAcl = pod.discoverAcl.bind(pod);
          pod.discoverAcl = async (url) => {
            if (url === resource) throw error;
            return discoverAcl(url);
          };
        } else if (failure === "read") {
          const read = pod.read.bind(pod);
          pod.read = async (url) => {
            if (url === acl) throw error;
            return read(url);
          };
        } else if (failure === "unsupported") {
          pod.resources.set(acl, {
            body: new TextEncoder().encode(
              "<> a <http://www.w3.org/ns/solid/acp#AccessControlResource> .",
            ),
            contentType: "text/turtle",
          });
        } else {
          pod.failUrl = acl;
          pod.failStatus = failure;
        }
        pod.writes = [];
        if (failure === "unsupported")
          await expect(writer.save(conversation())).rejects.toThrow(/access-control model/);
        else
          await expect(writer.save(conversation())).rejects.toMatchObject({
            status: typeof failure === "number" ? failure : 403,
          });
        expect(pod.writes.some((w) => w.url === resource)).toBe(false);
        expect(pod.writes.some((w) => w.url.endsWith("m-msg-2.ttl"))).toBe(false);
      }
    });

    it.each(
      CONTENT_FILES,
    )("rejects a changed ACL association after creating or skipping %s", async (file) => {
      const pod = new MemoryPod();
      const writer = new ChatWriter(pod);
      if (existing) await writer.save(conversation());
      const resource = `${ROOT}private/chats/claude/thread-1/${file}`;
      const discoverAcl = pod.discoverAcl.bind(pod);
      let calls = 0;
      pod.discoverAcl = async (url) => {
        if (url === resource && calls++ > 0) return `${resource}.other-acl`;
        return discoverAcl(url);
      };
      pod.writes = [];
      await expect(writer.save(conversation())).rejects.toThrow(/association changed/);
      expect(calls).toBe(2);
      expect(pod.writes.at(-1)?.url).toBe(resource);
    });
  });

  it.each([403, 412, 500])("aborts before content if ACL write fails (%s)", async (status) => {
    const pod = new MemoryPod();
    pod.failUrl = `${ROOT}private/chats/claude/thread-1/.acl`;
    pod.failStatus = status;
    await expect(new ChatWriter(pod).save(conversation())).rejects.toMatchObject({ status });
    expect([...pod.resources.keys()].some((url) => url.endsWith(".ttl"))).toBe(false);
  });

  it("uses the discovered ACL resource rather than a constructed suffix", async () => {
    const pod = new MemoryPod();
    const base = `${ROOT}private/chats/`;
    const acl = `${ROOT}permissions/chats.ttl`;
    pod.aclLinks.set(base, acl);
    await new ChatWriter(pod).save(conversation());
    expect(pod.writes[0]?.url).toBe(acl);
    expect(pod.resources.has(`${base}.acl`)).toBe(false);
    const dataset = await parseRdf(decoder.decode((await pod.read(acl)).body), "text/turtle");
    const auth = [...new AclResource(dataset, DataFactory).authorizations][0];
    expect(auth?.accessTo).toBe(base);
    expect(auth?.default).toBe(base);
  });

  it("refuses an unsupported existing ACL representation before writing", async () => {
    const pod = new MemoryPod();
    pod.resources.set(`${ROOT}private/chats/.acl`, {
      body: new TextEncoder().encode(
        "<> a <http://www.w3.org/ns/solid/acp#AccessControlResource> .",
      ),
      contentType: "text/turtle",
    });
    await expect(new ChatWriter(pod).save(conversation())).rejects.toThrow(/access-control model/);
    expect(pod.writes).toEqual([]);
  });

  it("stops before content if the ACL association changes after container creation", async () => {
    const pod = new MemoryPod();
    let calls = 0;
    pod.discoverAcl = async (url) => `${url}${calls++ === 0 ? ".acl" : "other.acl"}`;
    await expect(new ChatWriter(pod).save(conversation())).rejects.toThrow(/association changed/);
    expect(pod.writes.map((w) => w.url)).toEqual([
      `${ROOT}private/chats/.acl`,
      `${ROOT}private/chats/`,
    ]);
  });

  it("recovers a partial save by retrying only missing message IDs", async () => {
    const pod = new MemoryPod();
    pod.failUrl = `${ROOT}private/chats/claude/thread-1/m-msg-2.ttl`;
    pod.failStatus = 500;
    const writer = new ChatWriter(pod);
    await expect(writer.save(conversation())).rejects.toMatchObject({ status: 500 });
    pod.failUrl = undefined;
    expect(await writer.save(conversation())).toMatchObject({ saved: 1, skipped: 1 });
    expect((await writer.get("claude", "thread-1")).messages).toHaveLength(2);
  });

  it("pages in stable URL order and applies since before the page limit", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    for (const id of ["b", "Z", "a", "A"]) await writer.save(conversation({ conversationId: id }));
    await writer.save(
      conversation({
        provider: "chatgpt",
        conversationId: "new",
        messages: [
          { id: "fresh", role: "system", text: "System", createdAt: "2026-10-26T12:00:00Z" },
        ],
      }),
    );
    const first = await writer.list({ provider: "claude", limit: 2 });
    expect(first.conversations.map((c) => c.conversationId)).toEqual(["A", "Z"]);
    const second = await writer.list({ provider: "claude", limit: 2, cursor: first.nextCursor });
    expect(second.conversations.map((c) => c.conversationId)).toEqual(["a", "b"]);
    expect(second.nextCursor).toBeUndefined();
    const since = await writer.list({ since: DAY2, limit: 1 });
    expect(since.conversations.map((c) => c.provider)).toEqual(["chatgpt"]);
    expect(since.nextCursor).toBeUndefined();
    expect((await writer.list({ since: "2026-10-27T00:00:00Z" })).conversations).toEqual([]);
  });

  it("returns an empty page for missing providers but propagates permission errors", async () => {
    const pod = new MemoryPod();
    pod.list = async () => {
      throw httpError(404);
    };
    const writer = new ChatWriter(pod);
    expect(await writer.list()).toEqual({ conversations: [] });
    pod.list = async () => {
      throw httpError(403);
    };
    await expect(writer.list()).rejects.toMatchObject({ status: 403 });
    await expect(writer.get("claude", "missing")).rejects.toMatchObject({ status: 404 });
  });

  it("skips interrupted saves with missing metadata before applying pagination", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    for (const id of ["a", "c", "e"]) await writer.save(conversation({ conversationId: id }));
    for (const id of ["0", "b", "d", "f"]) {
      pod.failUrl = `${ROOT}private/chats/claude/${id}/_conversation.ttl`;
      await expect(writer.save(conversation({ conversationId: id }))).rejects.toMatchObject({
        status: 403,
      });
    }
    pod.failUrl = undefined;
    const first = await writer.list({ provider: "claude", limit: 2, since: DAY1 });
    expect(first.conversations.map((c) => c.conversationId)).toEqual(["a", "c"]);
    expect(first.nextCursor).toBe(`${ROOT}private/chats/claude/c/`);
    const second = await writer.list({
      provider: "claude",
      limit: 2,
      since: DAY1,
      cursor: first.nextCursor,
    });
    expect(second.conversations.map((c) => c.conversationId)).toEqual(["e"]);
    expect(second.nextCursor).toBeUndefined();
    await expect(writer.get("claude", "b")).rejects.toMatchObject({ status: 404 });
  });

  it.each([401, 403, 500, "offline"])("preserves metadata read failures (%s)", async (failure) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    await writer.save(conversation());
    const read = pod.read.bind(pod);
    const error = typeof failure === "number" ? httpError(failure) : new Error(failure);
    pod.read = async (url) => {
      if (url.endsWith("_conversation.ttl")) throw error;
      return read(url);
    };
    await expect(writer.list()).rejects.toBe(error);
  });

  it("preserves a 404 from a listed message rather than skipping its conversation", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    await writer.save(conversation());
    const read = pod.read.bind(pod);
    pod.read = async (url) => {
      if (url.endsWith("m-msg-1.ttl")) throw httpError(404);
      return read(url);
    };
    await expect(writer.list()).rejects.toMatchObject({ status: 404 });
  });

  it("ignores poisoned listings and sorts messages by time", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    await writer.save(conversation({ messages: [...conversation().messages].reverse() }));
    pod.poison = [
      { url: "https://evil.example/m-stolen.ttl", isContainer: false },
      { url: `${ROOT}private/chats/claude/../outside/`, isContainer: true },
      { url: `${ROOT}private/chats/claude/thread-1/nested/m-stolen.ttl`, isContainer: false },
      { url: `${ROOT}private/chats/claude/thread-1/m-%2e%2e.ttl`, isContainer: false },
    ];
    expect((await writer.list()).conversations).toHaveLength(1);
    const got = await writer.get("claude", "thread-1");
    expect(got.messages.map((m) => m.id)).toEqual(["msg-1", "msg-2"]);
    expect(
      pod.reads
        .filter((url) => !url.endsWith(".acl"))
        .every((url) => url.startsWith(`${ROOT}private/chats/claude/thread-1/`)),
    ).toBe(true);
  });

  it.each([
    "..",
    "a/b",
    "%2e%2e",
    "a?x",
    "",
    "a#b",
    "a\\b",
    "a".repeat(201),
  ])("rejects unsafe IDs before writes: %s", async (id) => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    await expect(writer.save(conversation({ conversationId: id }))).rejects.toThrow(/Chat IDs/);
    await expect(
      writer.save(conversation({ messages: [{ id, role: "user", text: "x", createdAt: DAY1 }] })),
    ).rejects.toThrow(/Chat IDs/);
    expect(pod.writes).toEqual([]);
  });

  it("validates roots, owners, providers, roles, timestamps and page limits", async () => {
    const pod = new MemoryPod();
    for (const root of [
      "not-a-url",
      "file:///tmp/",
      `${ROOT}?query`,
      `${ROOT}#hash`,
      ROOT.slice(0, -1),
      "https://u:p@alice.example/",
    ]) {
      expect(() => new ChatWriter({ ...pod, root } as unknown as ChatPodPort)).toThrow();
    }
    expect(() => new ChatWriter({ ...pod, webId: "" } as unknown as ChatPodPort)).toThrow(/WebID/);
    const writer = new ChatWriter(pod);
    await expect(writer.save(conversation({ provider: "other" as "claude" }))).rejects.toThrow(
      /provider/,
    );
    for (const message of [
      { role: "bad", text: "x", createdAt: DAY1 },
      { role: "user", text: "x", createdAt: "bad" },
      { role: "user", text: "x", createdAt: "2026-10-24T12:00:00" },
    ])
      await expect(
        writer.save(conversation({ messages: [message as ChatConversation["messages"][number]] })),
      ).rejects.toThrow();
    for (const limit of [0, 101, 1.5, Number.NaN])
      await expect(writer.list({ limit })).rejects.toThrow(/limit/);
    await expect(writer.list({ since: "yesterday" })).rejects.toThrow(/timestamp/);
    expect(pod.writes).toEqual([]);
  });

  it("rejects remote-context formats and malformed stored resources", async () => {
    const pod = new MemoryPod();
    const writer = new ChatWriter(pod);
    const { url } = await writer.save(conversation());
    const resource = pod.resources.get(`${url}_conversation.ttl`);
    if (!resource) throw new Error("Missing metadata");
    resource.contentType = "application/ld+json";
    resource.body = new TextEncoder().encode('{"@context":"https://evil.example/context"}');
    await expect(writer.get("claude", "thread-1")).rejects.toThrow(/content type/);
    resource.contentType = "text/turtle";
    resource.body = new TextEncoder().encode("");
    await expect(writer.get("claude", "thread-1")).rejects.toThrow(/metadata/);
    pod.resources.delete(`${url}_conversation.ttl`);
    await writer.save(conversation());
    const message = pod.resources.get(`${url}m-msg-1.ttl`);
    if (!message) throw new Error("Missing message");
    message.body = new TextEncoder().encode("");
    await expect(writer.get("claude", "thread-1")).rejects.toThrow(/stored chat/);
  });

  it("handles empty conversations and excludes them from a since query", async () => {
    const writer = new ChatWriter(new MemoryPod());
    await writer.save(conversation({ messages: [] }));
    expect((await writer.list()).conversations[0]?.updatedAt).toBeUndefined();
    expect((await writer.list({ since: DAY1 })).conversations).toEqual([]);
  });
});

// AUTHORED-BY Codex GPT-6.1-Sol
it("exports the exact owner-only ACL used for every protected chat write", async () => {
  const pod = new MemoryPod();
  await new ChatWriter(pod).save(conversation());
  const writes = pod.writes.filter(({ url }) => url.endsWith(".acl"));
  expect(writes.length).toBeGreaterThan(0);
  for (const { url, body } of writes) {
    const target = url.slice(0, -4);
    const expected = ownerOnlyChatAcl(url, target, OWNER);
    expect(decoder.decode(body)).toBe(await storeToTurtle(expected));
    const auth = new Authorization(`${url}#owner`, expected, DataFactory);
    expect([...auth.agent]).toEqual([OWNER]);
    expect(auth.accessTo).toBe(target);
    expect(auth.default).toBe(target.endsWith("/") ? target : undefined);
    expect(auth.canRead && auth.canWrite && auth.canReadWriteAcl).toBe(true);
    expect(expected.size).toBe(target.endsWith("/") ? 7 : 6);
  }
});
