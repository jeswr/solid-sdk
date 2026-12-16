// AUTHORED-BY Claude Opus 5.5
// Archive repair follow-ups: owner-only audit (sst-3aca), in-place rewrites that keep other
// triples, merged messages and located failures (sst-y39x), unreadable context (sst-0ruv N9).
import { parseRdf } from "@jeswr/fetch-rdf";
import { DataFactory } from "n3";
import { describe, expect, it } from "vitest";
import { As2MessageDoc } from "./as2.js";
import {
  type ChatPodPort,
  type ChatRedactionIssue,
  type ChatRedactionOptions,
  ChatWriter,
} from "./chat-writer.js";
import { storeToTurtle } from "./reconcile.js";
import { AS_NAME } from "./vocab.js";

const ROOT = "https://alice.example/pod/";
const OWNER = `${ROOT}profile/card#me`;
const CHAT = `${ROOT}private/chats/claude/thread-1/`;
const DAY1 = "2026-10-24T12:00:00.000Z";
const DAY2 = "2026-10-25T12:00:00.000Z";
const TOKEN = "ghp_fixtureMigrationToken123";
const OTHER_TOKEN = "ghp_fixtureMigrationToken456";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function httpError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}
function etagOf(body: Uint8Array): string {
  let hash = 5381;
  for (const byte of body) hash = (hash * 33 + byte) >>> 0;
  return `"${body.length}-${hash.toString(16)}"`;
}
async function derivedId(role: string, text: string, createdAt: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(JSON.stringify([role, text, createdAt])),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Strong ETags, conditional writes and deletes, and an optional owner-only verifier. */
class AuditPod implements ChatPodPort {
  root = ROOT;
  webId = OWNER;
  resources = new Map<string, { body: Uint8Array; contentType: string }>();
  fail = new Map<string, number>();
  failRead = new Map<string, number>();
  etags = true;
  audited: string[] = [];
  /** URLs whose access is shared; a URL mapped to "throw" cannot be verified. */
  shared = new Map<string, "shared" | "throw">();
  verifyOwnerOnly?: (url: string) => Promise<boolean> = async (url) => {
    this.audited.push(url);
    const state = this.shared.get(url);
    if (state === "throw") throw httpError(500);
    return state === undefined;
  };
  async discoverAcl(url: string) {
    return `${url}.acl`;
  }
  async read(url: string) {
    const status = this.failRead.get(url);
    if (status !== undefined) throw httpError(status);
    const resource = this.resources.get(url);
    if (!resource) throw httpError(404);
    return { ...resource, ...(this.etags ? { etag: etagOf(resource.body) } : {}) };
  }
  async list(container: string) {
    return [...this.resources.keys()]
      .filter(
        (url) =>
          url.startsWith(container) &&
          url !== container &&
          !url.slice(container.length).replace(/\/$/, "").includes("/"),
      )
      .map((url) => ({ url, isContainer: url.endsWith("/") }));
  }
  private check(url: string, ifMatch?: string) {
    const status = this.fail.get(url);
    if (status !== undefined) throw httpError(status);
    if (ifMatch === undefined) return;
    const current = this.resources.get(url);
    if (!current || etagOf(current.body) !== ifMatch) throw httpError(412);
  }
  async write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: { ifMatch?: string; ifNoneMatch?: "*" },
  ) {
    this.check(url, cond.ifMatch);
    if (cond.ifNoneMatch === "*" && this.resources.has(url)) throw httpError(412);
    this.resources.set(url, { body, contentType });
    return {};
  }
  async delete(url: string, cond: { ifMatch: string }) {
    if (!this.resources.has(url)) throw httpError(404);
    this.check(url, cond.ifMatch);
    this.resources.delete(url);
    this.resources.delete(`${url}.acl`);
  }
  text(url: string): string {
    const resource = this.resources.get(url);
    if (!resource) throw new Error(`missing ${url}`);
    return decoder.decode(resource.body);
  }
  set(url: string, text: string) {
    this.resources.set(url, { body: encoder.encode(text), contentType: "text/turtle" });
  }
  everything(): string {
    return [...this.resources.values()].map((r) => decoder.decode(r.body)).join("\n");
  }
}

interface Legacy {
  role: "user" | "assistant";
  text: string;
  createdAt: string;
  /** A source ID; otherwise the message is named by the digest of its raw text. */
  id?: string;
}
/** Store messages as a writer before redaction did: raw text, digest names for ID-less ones. */
async function seed(pod: AuditPod, title: string, messages: Legacy[]) {
  const placeholders = messages.map((_, i) => `XXPLACEHOLDER${i}XX`);
  const ids = await Promise.all(
    messages.map((m) => m.id ?? derivedId(m.role, m.text, m.createdAt)),
  );
  await new ChatWriter(pod).save({
    provider: "claude",
    conversationId: "thread-1",
    title: "XXTITLEXX",
    channel: "mcp",
    messages: messages.map((m, i) => ({
      id: ids[i] as string,
      role: m.role,
      text: placeholders[i] as string,
      createdAt: m.createdAt,
    })),
  });
  // Swap the raw values back in through the RDF model, as the writer stored them before.
  const swap = async (url: string, from: string, to: string) => {
    const dataset = await parseRdf(pod.text(url), "text/turtle", { baseIRI: url });
    for (const q of [...dataset].filter((q) => q.object.value === from)) {
      dataset.delete(q);
      dataset.add(DataFactory.quad(q.subject, q.predicate, DataFactory.literal(to), q.graph));
    }
    pod.set(url, await storeToTurtle(dataset));
  };
  await swap(`${CHAT}_conversation.ttl`, "XXTITLEXX", title);
  const urls = ids.map((id) => `${CHAT}m-${id}.ttl`);
  for (const [i, url] of urls.entries())
    await swap(url, placeholders[i] as string, messages[i]?.text as string);
  return urls;
}

async function run(pod: AuditPod, options: ChatRedactionOptions = {}) {
  const issues: { url: string; issue: ChatRedactionIssue }[] = [];
  const report = await new ChatWriter(pod).migrateRedaction({
    ...options,
    onIssue: (issue) => issues.push(issue),
  });
  return { report, issues };
}

describe("owner-only audit of the archive repair (sst-3aca)", () => {
  it("checks the container and every resource it rewrites or keeps, and reports none when private", async () => {
    const pod = new AuditPod();
    const [moved, rewritten] = await seed(pod, `Deploy with ${TOKEN}`, [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { id: "msg-2", role: "assistant", text: `Saved ${TOKEN} later`, createdAt: DAY2 },
    ]);
    const { report, issues } = await run(pod);
    expect(report).toMatchObject({ titles: 1, messagesRewritten: 1, messagesReplaced: 1 });
    expect(report).not.toHaveProperty("notOwnerOnly");
    expect(issues).toEqual([]);
    const chat = await new ChatWriter(pod).get("claude", "thread-1");
    const replay = `${CHAT}m-${chat.messages.find((m) => m.role === "user")?.id}.ttl`;
    expect(replay).not.toBe(moved);
    expect(pod.audited.sort()).toEqual(
      [CHAT, `${CHAT}_conversation.ttl`, rewritten, replay].sort(),
    );
    expect(pod.audited).not.toContain(moved);
    // Nothing left to change: no audit either.
    pod.audited = [];
    await run(pod);
    expect(pod.audited).toEqual([]);
  });

  it("counts a conversation once when any of its resources is shared or unprovable", async () => {
    const pod = new AuditPod();
    const [, rewritten] = await seed(pod, `Deploy with ${TOKEN}`, [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { id: "msg-2", role: "assistant", text: `Saved ${TOKEN} later`, createdAt: DAY2 },
    ]);
    pod.shared.set(CHAT, "shared");
    pod.shared.set(rewritten as string, "throw");
    const { report, issues } = await run(pod, { dryRun: true });
    expect(report).toMatchObject({ notOwnerOnly: 1, failed: 0 });
    expect(issues).toEqual([
      { url: CHAT, issue: "not-owner-only" },
      { url: rewritten, issue: "not-owner-only" },
    ]);
    // The repair still redacts: it never changes access, and redacting narrows exposure.
    const real = await run(pod);
    expect(real.report).toMatchObject({ notOwnerOnly: 1, messagesRewritten: 1, failed: 0 });
    expect(pod.everything()).not.toContain(TOKEN);
  });

  it("does not audit through a port without a verifier", async () => {
    const pod = new AuditPod();
    pod.verifyOwnerOnly = undefined;
    await seed(pod, `Deploy with ${TOKEN}`, []);
    const { report } = await run(pod);
    expect(report).toMatchObject({ titles: 1 });
    expect(report).not.toHaveProperty("notOwnerOnly");
  });
});

describe("archive repair follow-ups (sst-y39x, sst-0ruv)", () => {
  it("rewrites a message in place without dropping its other triples (F7)", async () => {
    const pod = new AuditPod();
    const [url] = await seed(pod, "Plain title", [
      { id: "msg-1", role: "user", text: `Saved ${TOKEN} later`, createdAt: DAY1 },
    ]);
    const target = url as string;
    const dataset = await parseRdf(pod.text(target), "text/turtle", { baseIRI: target });
    const doc = new As2MessageDoc(`${target}#it`, dataset, DataFactory);
    doc.inReplyTo = `${CHAT}m-earlier.ttl#it`;
    doc.author = "https://someone.example/profile#me";
    pod.set(target, await storeToTurtle(dataset));
    expect((await run(pod)).report).toMatchObject({ messagesRewritten: 1, failed: 0 });
    const after = new As2MessageDoc(
      `${target}#it`,
      await parseRdf(pod.text(target), "text/turtle", { baseIRI: target }),
      DataFactory,
    );
    expect(after.content).toBe("Saved [REDACTED TOKEN] later");
    expect(after.inReplyTo).toBe(`${CHAT}m-earlier.ttl#it`);
    expect(after.author).toBe("https://someone.example/profile#me");
    expect(after.identifier).toBe("msg-1");
  });

  it("refuses a message whose other literals redaction would not see (r4 M2)", async () => {
    /** Add a literal the writer never saves: a task title, or an unknown one. */
    const extra = async (pod: AuditPod, url: string, text: string, unknown = false) => {
      const dataset = await parseRdf(pod.text(url), "text/turtle", { baseIRI: url });
      if (unknown)
        dataset.add(
          DataFactory.quad(
            DataFactory.namedNode(`${url}#it`),
            DataFactory.namedNode(AS_NAME),
            DataFactory.literal(text),
          ),
        );
      else new As2MessageDoc(`${url}#it`, dataset, DataFactory).taskTitle = text;
      pod.set(url, await storeToTurtle(dataset));
    };
    const pod = new AuditPod();
    const [replaced, rewritten] = (await seed(pod, "Plain title", [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { id: "msg-2", role: "user", text: `Saved ${TOKEN} later`, createdAt: DAY2 },
    ])) as [string, string];
    // The replaced (digest-named) message and the in-place one: neither path may keep the
    // other literal unredacted or drop it, so both refuse.
    await extra(pod, replaced, `Rotate ${OTHER_TOKEN}`);
    await extra(pod, rewritten, `Key ${OTHER_TOKEN}`, true);
    const snapshot = pod.everything();
    for (const dryRun of [true, false]) {
      const { report, issues } = await run(pod, { dryRun });
      expect(report).toMatchObject({ messagesRewritten: 0, messagesReplaced: 0, failed: 2 });
      expect(issues).toEqual([
        { url: replaced, issue: "invalid" },
        { url: rewritten, issue: "invalid" },
      ]);
    }
    expect(pod.everything()).toBe(snapshot);
    // A message needing no change is still refused when its extra literal holds a secret...
    const lone = new AuditPod();
    const [only] = (await seed(lone, "Plain title", [
      { id: "msg-1", role: "user", text: "Nothing secret", createdAt: DAY1 },
    ])) as [string];
    await extra(lone, only, `Rotate ${TOKEN}`);
    expect((await run(lone)).issues).toEqual([{ url: only, issue: "invalid" }]);
    // ...and left alone when it holds none.
    const tidy = new AuditPod();
    const [kept] = (await seed(tidy, "Plain title", [
      { id: "msg-1", role: "user", text: "Nothing secret", createdAt: DAY1 },
    ])) as [string];
    await extra(tidy, kept, "Ship it");
    expect(await run(tidy)).toMatchObject({ report: { failed: 0 }, issues: [] });
  });

  // AUTHORED-BY Claude Opus 5.5
  it("rewrites a deleted message in place despite its typed tombstone literal (sst-666d)", async () => {
    const Xsd = "http://www.w3.org/2001/XMLSchema#";
    const Deleted = "http://schema.org/dateDeleted";
    const withLiteral = async (
      object: ReturnType<typeof DataFactory.literal> | "accessor",
    ): Promise<{ pod: AuditPod; target: string }> => {
      const pod = new AuditPod();
      const [url] = await seed(pod, "Plain title", [
        { id: "msg-1", role: "user", text: `Saved ${TOKEN} later`, createdAt: DAY1 },
      ]);
      const target = url as string;
      const dataset = await parseRdf(pod.text(target), "text/turtle", { baseIRI: target });
      if (object === "accessor")
        new As2MessageDoc(`${target}#it`, dataset, DataFactory).deletedAt = new Date(DAY2);
      else
        dataset.add(
          DataFactory.quad(
            DataFactory.namedNode(`${target}#it`),
            DataFactory.namedNode(Deleted),
            object,
          ),
        );
      pod.set(target, await storeToTurtle(dataset));
      return { pod, target };
    };
    // Another writer's soft delete, written through the typed accessor (xsd:dateTime).
    const { pod, target } = await withLiteral("accessor");
    expect(pod.text(target)).toContain("dateTime");
    const { report, issues } = await run(pod);
    expect(issues).toEqual([]);
    expect(report).toMatchObject({ messagesRewritten: 1, messagesReplaced: 0, failed: 0 });
    expect(pod.text(target)).not.toContain(TOKEN);
    const after = new As2MessageDoc(
      `${target}#it`,
      await parseRdf(pod.text(target), "text/turtle", { baseIRI: target }),
      DataFactory,
    );
    expect(after.content).toBe("Saved [REDACTED TOKEN] later");
    expect(after.deletedAt?.toISOString()).toBe(DAY2);
    // Other well-typed structural values are excluded too.
    for (const literal of [
      DataFactory.literal("true", DataFactory.namedNode(`${Xsd}boolean`)),
      DataFactory.literal("42", DataFactory.namedNode(`${Xsd}integer`)),
      DataFactory.literal("2026-10-25", DataFactory.namedNode(`${Xsd}date`)),
    ]) {
      const typed = await withLiteral(literal);
      expect((await run(typed.pod)).report).toMatchObject({ messagesRewritten: 1, failed: 0 });
    }
    // Strings, language strings, ill-typed, over-long and unknown-datatype values still refuse.
    for (const literal of [
      DataFactory.literal(DAY2),
      DataFactory.literal(DAY2, DataFactory.namedNode(`${Xsd}string`)),
      DataFactory.literal(DAY2, "en"),
      DataFactory.literal(`${DAY2} ${OTHER_TOKEN}`, DataFactory.namedNode(`${Xsd}dateTime`)),
      DataFactory.literal("not a date", DataFactory.namedNode(`${Xsd}dateTime`)),
      DataFactory.literal("1".repeat(64), DataFactory.namedNode(`${Xsd}integer`)),
      DataFactory.literal(DAY2, DataFactory.namedNode("https://example.org/when")),
    ]) {
      const refused = await withLiteral(literal);
      const snapshot = refused.pod.everything();
      expect((await run(refused.pod)).issues).toEqual([{ url: refused.target, issue: "invalid" }]);
      expect(refused.pod.everything()).toBe(snapshot);
    }
  });

  // AUTHORED-BY Claude Opus 5.5
  it("counts and names fields over-redacted because of a timestamp tie (sst-0ruv N3)", async () => {
    const pod = new AuditPod();
    const Day3 = "2026-10-26T12:00:00.000Z";
    const [first, opener, later] = (await seed(pod, "Plain title", [
      { id: "a", role: "user", text: "Thanks, an unrelated question", createdAt: DAY1 },
      {
        id: "b",
        role: "assistant",
        text: "PEM files start with -----BEGIN RSA PRIVATE KEY-----",
        createdAt: DAY1,
      },
      { id: "c", role: "user", text: "And a later follow-up", createdAt: Day3 },
    ])) as [string, string, string];
    // Stored order (a, b, c) covers b from its BEGIN and all of c. Tied, "a" could follow
    // "b", so it is covered too: that one field is the over-redaction to report.
    for (const dryRun of [true, false]) {
      const { report, issues } = await run(pod, { dryRun });
      expect(report).toMatchObject({ tieRedacted: 1, failed: 0, messagesRewritten: 3 });
      expect(issues).toEqual([{ url: first, issue: "tie-redacted" }]);
    }
    expect(pod.text(first)).not.toContain("unrelated");
    expect(pod.text(opener)).toContain("PEM files start with");
    expect(pod.text(later)).not.toContain("follow-up");
    expect((await run(pod)).report).not.toHaveProperty("tieRedacted");
    // Without a tie, cross-field redaction is never counted.
    const plain = new AuditPod();
    await seed(plain, `Deploy with ${TOKEN}`, [
      { id: "m1", role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { id: "m2", role: "assistant", text: `Saved ${TOKEN} later`, createdAt: DAY2 },
    ]);
    const result = await run(plain);
    expect(result.report).toMatchObject({ messagesRewritten: 2, failed: 0 });
    expect(result.report).not.toHaveProperty("tieRedacted");
  });

  // AUTHORED-BY Claude Opus 5.5
  it("reports progress before each conversation (sst-0ruv N4)", async () => {
    const pod = new AuditPod();
    await seed(pod, "Plain title", [
      { id: "m1", role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
    ]);
    const progress: unknown[] = [];
    const report = await new ChatWriter(pod).migrateRedaction({
      dryRun: true,
      onProgress: (p) => progress.push(p),
    });
    expect(report.conversations).toBe(1);
    expect(progress).toEqual([{ conversation: 1, of: 1 }]);
  });

  // AUTHORED-BY Claude Opus 5.5
  it("derives replay IDs from the canonical instant of a non-canonical stored timestamp (F13)", async () => {
    const pod = new AuditPod();
    const [legacy] = (await seed(pod, "Plain title", [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
    ])) as [string];
    // Another writer stored the same instant in a different lexical form.
    const local = "2026-10-24T13:00:00+01:00";
    const dataset = await parseRdf(pod.text(legacy), "text/turtle", { baseIRI: legacy });
    const published = [...dataset].find((q) => q.predicate.value.endsWith("#published"));
    if (!published || published.object.termType !== "Literal") throw new Error("no published");
    dataset.delete(published);
    dataset.add(
      DataFactory.quad(
        published.subject,
        published.predicate,
        DataFactory.literal(local, published.object.datatype),
      ),
    );
    pod.set(legacy, await storeToTurtle(dataset));
    expect(pod.text(legacy)).toContain(local);
    expect((await run(pod)).report).toMatchObject({ messagesReplaced: 1, failed: 0 });
    const replay = `${CHAT}m-${await derivedId("user", "Use [REDACTED TOKEN] now", DAY1)}.ttl`;
    expect(pod.resources.has(replay)).toBe(true);
    expect(pod.resources.has(legacy)).toBe(false);
    // A replay of the original, in either lexical form, adds no duplicate.
    for (const createdAt of [local, DAY1]) {
      const saved = await new ChatWriter(pod).save({
        provider: "claude",
        conversationId: "thread-1",
        title: "Plain title",
        channel: "mcp",
        messages: [{ role: "user", text: `Use ${TOKEN} now`, createdAt }],
      });
      expect(saved).toMatchObject({ saved: 0, skipped: 1 });
    }
  });

  it("counts two legacy messages that differ only in a secret as merged (F8)", async () => {
    const pod = new AuditPod();
    const urls = await seed(pod, "Plain title", [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { role: "user", text: `Use ${OTHER_TOKEN} now`, createdAt: DAY1 },
    ]);
    const dry = await run(pod, { dryRun: true });
    expect(dry.report).toMatchObject({ messagesReplaced: 2, messagesMerged: 1, failed: 0 });
    const real = await run(pod);
    expect(real.report).toMatchObject({ messagesReplaced: 2, messagesMerged: 1, failed: 0 });
    for (const url of urls) expect(pod.resources.has(url)).toBe(false);
    const chat = await new ChatWriter(pod).get("claude", "thread-1");
    expect(chat.messages.map((m) => m.text)).toEqual(["Use [REDACTED TOKEN] now"]);
    expect((await run(pod)).report).not.toHaveProperty("messagesMerged");
  });

  it("names the resource and cause of each failure, without changing the counts (F12)", async () => {
    const pod = new AuditPod();
    const [moved, rewritten] = await seed(pod, "Plain title", [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
      { id: "msg-2", role: "assistant", text: `Saved ${TOKEN} later`, createdAt: DAY2 },
    ]);
    // A request the port rejects.
    pod.fail.set(rewritten as string, 403);
    let result = await run(pod);
    expect(result.report).toMatchObject({ failed: 1 });
    expect(result.issues).toEqual([{ url: rewritten, issue: "request-failed" }]);
    pod.fail.clear();
    // No ETag: no conditional write is possible.
    pod.etags = false;
    result = await run(pod);
    expect(result.issues).toEqual([{ url: rewritten, issue: "missing-etag" }]);
    pod.etags = true;
    // A replay copy that does not match.
    const replay = `${CHAT}m-${await derivedId("user", "Use [REDACTED TOKEN] now", DAY1)}.ttl`;
    pod.set(
      `${CHAT}_conversation.ttl`,
      pod.text(`${CHAT}_conversation.ttl`).replace('"thread-1"', '"other"'),
    );
    result = await run(pod);
    expect(result.issues).toEqual([{ url: `${CHAT}_conversation.ttl`, issue: "invalid" }]);
    expect(pod.resources.has(moved as string)).toBe(false);
    expect(pod.resources.has(replay)).toBe(true);
    // Unreadable metadata, and a malformed message.
    pod.failRead.set(`${CHAT}_conversation.ttl`, 500);
    pod.set(rewritten as string, "not turtle <");
    result = await run(pod, { dryRun: true });
    expect(result.report).toMatchObject({ failed: 2 });
    expect(result.issues).toEqual([
      { url: rewritten, issue: "invalid" },
      { url: `${CHAT}_conversation.ttl`, issue: "unreadable" },
    ]);
  });

  it("reports a redacted copy that does not match as copy-mismatch", async () => {
    const pod = new AuditPod();
    const [moved] = await seed(pod, "Plain title", [
      { role: "user", text: `Use ${TOKEN} now`, createdAt: DAY1 },
    ]);
    const replayId = await derivedId("user", "Use [REDACTED TOKEN] now", DAY1);
    const replay = `${CHAT}m-${replayId}.ttl`;
    pod.set(
      replay,
      pod
        .text(moved as string)
        .replaceAll(moved?.slice(`${CHAT}m-`.length, -4) as string, replayId)
        .replace(TOKEN, "something else"),
    );
    const { report, issues } = await run(pod);
    expect(report).toMatchObject({ failed: 1, messagesReplaced: 0 });
    expect(issues).toEqual([{ url: moved, issue: "copy-mismatch" }]);
    expect(pod.resources.has(moved as string)).toBe(true);
  });

  it("leaves a conversation alone while one of its messages cannot be read (N9)", async () => {
    const pod = new AuditPod();
    const [first, second] = await seed(pod, "Plain title", [
      {
        id: "msg-1",
        role: "user",
        text: "Key:\n-----BEGIN PRIVATE KEY-----\nMIIEvQIBADAN",
        createdAt: DAY1,
      },
      {
        id: "msg-2",
        role: "user",
        text: "BgkqhkiG9w0BAQEFAASC\n-----END PRIVATE KEY-----\nok",
        createdAt: DAY2,
      },
      {
        id: "msg-3",
        role: "assistant",
        text: "Thanks, noted.",
        createdAt: "2026-10-26T12:00:00.000Z",
      },
    ]);
    const before = new Map(pod.resources);
    pod.failRead.set(second as string, 503);
    const { report, issues } = await run(pod);
    expect(report).toMatchObject({ failed: 1, messagesRewritten: 0, conflicts: 0 });
    expect(issues).toEqual([{ url: second, issue: "unreadable" }]);
    // Without the END the BEGIN would wipe everything after it; nothing is written.
    expect(pod.resources).toEqual(before);
    pod.failRead.clear();
    expect((await run(pod)).report).toMatchObject({ failed: 0, messagesRewritten: 2 });
    expect(pod.text(first as string)).not.toContain("MIIEvQIBADAN");
    expect(pod.everything()).toContain("Thanks, noted.");
  });
});
