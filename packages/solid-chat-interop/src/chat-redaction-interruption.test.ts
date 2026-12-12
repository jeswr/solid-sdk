// AUTHORED-BY Claude Sonnet 5.5
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// Round 2 of the owner-run archive repair: an interrupted run, and messages whose stored
// order differs from the order they were submitted in, must never leave half a secret
// behind or report clean while one remains.
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { parseRdf } from "@jeswr/fetch-rdf";
import { serialize } from "@jeswr/rdf-serialize";
import { DataFactory } from "n3";
import { describe, expect, it, vi } from "vitest";
import {
  digest,
  planRepair,
  planReset,
  readRecoveryValue,
  recoveryTurtle,
} from "./archive-recovery.js";
import { As2MessageDoc } from "./as2.js";
import { type ChatConversation, type ChatPodPort, ChatWriter } from "./chat-writer.js";
import { ChatRepairPendingError } from "./index.js";
import { storeToTurtle } from "./reconcile.js";
import * as redaction from "./redact.js";
import { redactSecretFields } from "./redact.js";

const ROOT = "https://alice.example/pod/";
const OWNER = `${ROOT}profile/card#me`;
const CHAT = `${ROOT}private/chats/claude/thread-1/`;
const DAY1 = "2026-10-24T12:00:00.000Z";
const DAY2 = "2026-10-25T12:00:00.000Z";
const DAY3 = "2026-10-26T12:00:00.000Z";
const DAY4 = "2026-10-27T12:00:00.000Z";
const DAY5 = "2026-10-28T12:00:00.000Z";
const encoder = new TextEncoder();
const decoder = new TextDecoder();

type Message = { role: "user" | "assistant"; text: string; createdAt: string };

function httpError(status: number) {
  return Object.assign(new Error(`HTTP ${status}`), { status });
}
function etagOf(body: Uint8Array, epoch: number): string {
  let hash = 5381;
  for (const byte of body) hash = (hash * 33 + byte) >>> 0;
  return `"${epoch}-${body.length}-${hash.toString(16)}"`;
}
async function derivedId(role: string, text: string, createdAt: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(JSON.stringify([role, text, createdAt])),
  );
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Strong ETags and conditional writes; every write and delete is numbered, and may fail. */
class FaultPod implements ChatPodPort {
  root = ROOT;
  webId = OWNER;
  supportsConditionalAclCreate = true;
  epoch = 0;
  resources = new Map<string, { body: Uint8Array; contentType: string }>();
  /** Mutating requests seen so far. */
  operations = 0;
  /** Operation number that fails; with `crash`, it and every later one fail. */
  failAt: number | undefined;
  crash = false;
  /** Called after each successful write or delete, with its number. */
  after: ((operation: number) => void) | undefined;
  async discoverAcl(url: string) {
    return `${url}.acl`;
  }
  async read(url: string) {
    const resource = this.resources.get(url);
    if (!resource) throw httpError(404);
    return { ...resource, etag: etagOf(resource.body, this.epoch) };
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
  private fault(url: string, ifMatch?: string) {
    const operation = this.operations++;
    if (
      this.failAt !== undefined &&
      (operation === this.failAt || (this.crash && operation > this.failAt))
    )
      throw httpError(500);
    if (ifMatch === undefined) return;
    const current = this.resources.get(url);
    if (!current || etagOf(current.body, this.epoch) !== ifMatch) throw httpError(412);
  }
  async write(
    url: string,
    body: Uint8Array,
    contentType: string,
    cond: { ifMatch?: string; ifNoneMatch?: "*" },
  ) {
    this.fault(url, cond.ifMatch);
    if (cond.ifNoneMatch === "*" && this.resources.has(url)) throw httpError(412);
    this.resources.set(url, { body, contentType });
    this.after?.(this.operations - 1);
    return {};
  }
  async delete(url: string, cond: { ifMatch: string }) {
    if (!this.resources.has(url)) throw httpError(404);
    this.fault(url, cond.ifMatch);
    this.resources.delete(url);
    this.resources.delete(`${url}.acl`);
  }
  text(url: string): string {
    return decoder.decode((this.resources.get(url) as { body: Uint8Array }).body);
  }
  set(url: string, text: string) {
    this.resources.set(url, { body: encoder.encode(text), contentType: "text/turtle" });
  }
  everything(): string {
    return [...this.resources.values()].map((r) => decoder.decode(r.body)).join("\n");
  }
  /** Resource name to text, ignoring request counters and ETags. */
  snapshot(): [string, string][] {
    return [...this.resources.keys()]
      .map((url): [string, string] => [
        url,
        this.text(url).replace(/(generatedAtTime )"[^"]*"/g, '$1"<time>"'),
      ])
      .sort(([a], [b]) => a.localeCompare(b));
  }
}

async function swapLiteral(pod: FaultPod, url: string, from: string, to: string) {
  const dataset = await parseRdf(pod.text(url), "text/turtle", { baseIRI: url });
  const hits = [...dataset].filter(
    (q) => q.object.termType === "Literal" && q.object.value === from,
  );
  expect(hits.length).toBeGreaterThan(0);
  for (const q of hits) {
    dataset.delete(q);
    dataset.add(DataFactory.quad(q.subject, q.predicate, DataFactory.literal(to), q.graph));
  }
  pod.set(url, await storeToTurtle(dataset));
}

/** A chat as an older writer stored it: raw title and text, under `ids` (default: digests of
 * the raw text, as an ID-less message was named). */
async function seed(title: string, messages: Message[], ids?: string[]): Promise<FaultPod> {
  const pod = new FaultPod();
  const names =
    ids ?? (await Promise.all(messages.map((m) => derivedId(m.role, m.text, m.createdAt))));
  const conversation: ChatConversation = {
    provider: "claude",
    conversationId: "thread-1",
    title: "PLACEHOLDER-TITLE",
    channel: "mcp",
    messages: messages.map((m, i) => ({
      ...m,
      id: names[i] as string,
      text: `PLACEHOLDER-MESSAGE-${i}`,
    })),
  };
  await new ChatWriter(pod).save(conversation);
  await swapLiteral(pod, `${CHAT}_conversation.ttl`, "PLACEHOLDER-TITLE", title);
  for (const [i, id] of names.entries())
    await swapLiteral(
      pod,
      `${CHAT}m-${id}.ttl`,
      `PLACEHOLDER-MESSAGE-${i}`,
      (messages[i] as Message).text,
    );
  return pod;
}

const dirty = (report: { failed: number; conflicts: number }) =>
  report.failed + report.conflicts > 0;
const CLEAN = { titles: 0, messagesRewritten: 0, messagesReplaced: 0, conflicts: 0, failed: 0 };

const PEM_HEAD = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
const PEM_BODY = "MBQwXZ3sPEMBODYSECRETpart2";
const SCENARIOS: { name: string; title: string; messages: Message[]; fragments: string[] }[] = [
  {
    name: "a private key split over three messages",
    title: "Plain title",
    messages: [
      {
        role: "user",
        text: `Here is the key\n-----BEGIN PRIVATE KEY-----\n${PEM_HEAD}`,
        createdAt: DAY1,
      },
      { role: "user", text: PEM_BODY, createdAt: DAY2 },
      { role: "user", text: "-----END PRIVATE KEY-----\nthanks", createdAt: DAY3 },
    ],
    fragments: [PEM_HEAD.slice(0, 20), PEM_BODY],
  },
  {
    name: "a secret split across the title and the first message",
    title: 'password="sk-fixtureTitleHalf',
    messages: [
      { role: "user", text: 'fixtureMessageHalf"; x = 1', createdAt: DAY1 },
      { role: "assistant", text: "Noted", createdAt: DAY2 },
    ],
    fragments: ["fixtureTitleHalf", "fixtureMessageHalf"],
  },
  {
    name: "a private key split over two messages, with ordinary messages after it",
    title: "Plain title",
    messages: [
      {
        role: "user",
        text: "why does ssh reject this?\n-----BEGIN OPENSSH PRIVATE KEY-----\nHALFONEsecretkeybody",
        createdAt: DAY1,
      },
      {
        role: "user",
        text: "HALFTWOsecretkeybody\n-----END OPENSSH PRIVATE KEY-----\nit worked yesterday",
        createdAt: DAY2,
      },
      { role: "assistant", text: "ordinary reply three", createdAt: DAY3 },
      { role: "user", text: "ordinary question four", createdAt: DAY4 },
    ],
    fragments: ["HALFONEsecretkeybody", "HALFTWOsecretkeybody"],
  },
  {
    name: "a private key opened in the title and closed in the first message",
    title: "-----BEGIN PRIVATE KEY----- TITLEHALFsecretbody",
    messages: [
      { role: "user", text: "MSGHALFsecretbody -----END PRIVATE KEY----- after", createdAt: DAY1 },
      { role: "assistant", text: "ordinary reply two", createdAt: DAY2 },
      { role: "user", text: "ordinary question three", createdAt: DAY5 },
    ],
    fragments: ["TITLEHALFsecretbody", "MSGHALFsecretbody"],
  },
  {
    name: "a secret split across two adjacent messages",
    title: "Plain title",
    messages: [
      { role: "user", text: "before", createdAt: DAY1 },
      { role: "user", text: 'config password="sk-fixtureLeftHalf', createdAt: DAY2 },
      { role: "assistant", text: 'fixtureRightHalf"; y = 2', createdAt: DAY3 },
    ],
    fragments: ["fixtureLeftHalf", "fixtureRightHalf"],
  },
];

/** Run the repair uninterrupted, then again from every interruption point (one failing
 * request, and a crash that fails every later request); each resumed run must finish with the
 * uninterrupted result, leave no fragment, and no interrupted run may look clean. */
async function expectEveryInterruptionRecovers(
  build: () => Promise<FaultPod>,
  fragments: string[],
) {
  const uninterrupted = await build();
  uninterrupted.operations = 0;
  const first = await new ChatWriter(uninterrupted).migrateRedaction();
  expect(dirty(first)).toBe(false);
  for (const fragment of fragments) expect(uninterrupted.everything()).not.toContain(fragment);
  const operations = uninterrupted.operations;
  const expected = uninterrupted.snapshot();
  expect(operations).toBeGreaterThan(0);
  for (const crash of [false, true])
    for (let k = 0; k < operations; k++) {
      const label = `crash=${crash} k=${k}`;
      const pod = await build();
      pod.operations = 0;
      pod.failAt = k;
      pod.crash = crash;
      const interrupted = await new ChatWriter(pod).migrateRedaction();
      // Never clean while the run did not finish.
      expect(dirty(interrupted), label).toBe(true);
      pod.failAt = undefined;
      const resumed = await new ChatWriter(pod).migrateRedaction();
      expect(resumed, label).toMatchObject({ failed: 0, conflicts: 0 });
      for (const fragment of fragments) expect(pod.everything(), label).not.toContain(fragment);
      expect(pod.snapshot(), label).toEqual(expected);
      expect(await new ChatWriter(pod).migrateRedaction(), label).toMatchObject(CLEAN);
    }
}

describe("an interrupted archive repair (round 2, A1)", () => {
  for (const named of ["hash", "caller"] as const) {
    describe.each(SCENARIOS)(`$name, messages named by ${named}`, (scenario) => {
      it("finishes from every interruption point, to the uninterrupted result", async () => {
        await expectEveryInterruptionRecovers(
          () =>
            seed(
              scenario.title,
              scenario.messages,
              named === "hash" ? undefined : scenario.messages.map((_, i) => `msg-${i}`),
            ),
          scenario.fragments,
        );
      });
    });
  }

  it("writes the title last and the last message first when nothing depends on order", async () => {
    const pod = await seed(
      'password="sk-fixtureTitleHalf',
      [{ role: "user", text: 'fixtureMessageHalf"; x = 1', createdAt: DAY1 }],
      ["msg-0"],
    );
    pod.operations = 0;
    const writes: string[] = [];
    const write = pod.write.bind(pod);
    pod.write = async (url, ...rest) => {
      writes.push(url.slice(CHAT.length));
      return write(url, ...rest);
    };
    await new ChatWriter(pod).migrateRedaction();
    expect(writes).toEqual(["m-msg-0.ttl", "_conversation.ttl"]);
  });

  it("stops a conversation at its first failed write and counts what it left", async () => {
    const pod = await seed(
      "Plain title",
      [
        { role: "user", text: "token ghp_fixtureStopToken123456", createdAt: DAY1 },
        { role: "user", text: "token ghp_fixtureStopToken654321", createdAt: DAY2 },
        { role: "user", text: "token ghp_fixtureStopTokenabcdef", createdAt: DAY3 },
      ],
      ["a", "b", "c"],
    );
    pod.operations = 0;
    pod.failAt = 0;
    const report = await new ChatWriter(pod).migrateRedaction();
    // The last message's write failed; the two before it were not touched.
    expect(report).toMatchObject({ failed: 1, conflicts: 2, messagesRewritten: 0 });
    expect(pod.text(`${CHAT}m-a.ttl`)).toContain("ghp_fixtureStopToken123456");
    expect(pod.text(`${CHAT}m-b.ttl`)).toContain("ghp_fixtureStopToken654321");
  });

  it("redacts both of two identical tied messages that carry a marker, beside a cross-message secret (N5)", async () => {
    const pod = await seed(
      "Plain title",
      [
        { role: "user", text: "tailpart99 was [REDACTED]", createdAt: DAY1 },
        { role: "user", text: "tailpart99 was [REDACTED]", createdAt: DAY1 },
        { role: "user", text: "my token is sk-abcdefghij", createdAt: DAY1 },
      ],
      ["a", "b", "c"],
    );
    await new ChatWriter(pod).migrateRedaction();
    expect(pod.everything()).not.toContain("tailpart99");
    expect(pod.everything()).not.toContain("sk-abcdefghij");
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
  });

  describe("when no write order can be proven recoverable (N7)", () => {
    // A repeated unterminated quote: whichever line is written first changes how the other
    // one redacts, so an interruption of the run would not be provably recoverable.
    const repeated = (): Promise<FaultPod> =>
      seed(
        "Plain title",
        [
          { role: "user", text: 'password="sk-fixtureRepeatedLine', createdAt: DAY1 },
          { role: "user", text: 'password="sk-fixtureRepeatedLine', createdAt: DAY2 },
        ],
        ["a", "b"],
      );

    it("reports clean, like the dry run, when every write lands and nothing is left to change", async () => {
      const pod = await repeated();
      const dry = await new ChatWriter(pod).migrateRedaction({ dryRun: true });
      expect(dry).toMatchObject({ failed: 0, unverified: 0 });
      const report = await new ChatWriter(pod).migrateRedaction();
      expect(report).toMatchObject({ failed: 0, conflicts: 0, unverified: 0 });
      expect(report.messagesRewritten).toBeGreaterThan(0);
      expect(pod.everything()).not.toContain("fixtureRepeatedLine");
      expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
    });

    it.each([
      [
        "still changes",
        (text: string) =>
          text.replace(/as:content "[^"]*"/, 'as:content "ghp_fixtureLateToken123456"'),
      ],
      ["cannot be read", () => "not turtle at all {"],
    ])("reports failed when the stored result %s on a fresh read", async (_, change) => {
      const pod = await repeated();
      pod.operations = 0;
      // A concurrent writer disturbs a message after the run's last write.
      pod.after = (operation) => {
        if (operation === 1) pod.set(`${CHAT}m-a.ttl`, change(pod.text(`${CHAT}m-a.ttl`)));
      };
      expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 1 });
    });

    it("reports failed when a write fails", async () => {
      const pod = await repeated();
      pod.operations = 0;
      pod.failAt = 0;
      expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 1 });
    });

    it("reports clean past the order-check budget of a tied conversation once it completes", async () => {
      const messages: Message[] = Array.from({ length: 49 }, (_, i) => ({
        role: "user",
        text: `note ${i} ghp_fixtureBudgetToken${String(i).padStart(6, "0")} end.`,
        createdAt: DAY1,
      }));
      const pod = await seed(
        "Plain title",
        messages,
        messages.map((_, i) => `m${String(i).padStart(3, "0")}`),
      );
      expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
        failed: 0,
        unverified: 0,
      });
      expect(pod.everything()).not.toContain("ghp_fixtureBudgetToken");
    });
  });
});

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]];
  return items.flatMap((item, at) =>
    permutations([...items.slice(0, at), ...items.slice(at + 1)]).map((rest) => [item, ...rest]),
  );
}

describe("messages whose stored order differs from the order they were submitted in (round 2, A2)", () => {
  const Submitted: Message[] = [
    {
      role: "user",
      text: `Here is the key\n-----BEGIN PRIVATE KEY-----\n${PEM_HEAD}`,
      createdAt: DAY1,
    },
    { role: "user", text: PEM_BODY, createdAt: DAY1 },
    { role: "user", text: "-----END PRIVATE KEY-----\nthanks", createdAt: DAY1 },
  ];
  const Fragments = [PEM_HEAD.slice(0, 20), PEM_BODY];

  it("is a real gap: ordinary redaction leaks the body when it is stored before its BEGIN line", () => {
    const leaks = permutations(Submitted).filter((stored) =>
      redactSecretFields(["Plain title", ...stored.map((m) => m.text)])
        .join("\n")
        .includes(PEM_BODY),
    );
    expect(leaks.length).toBeGreaterThan(0);
  });

  it.each(
    permutations([0, 1, 2]),
  )("redacts a private key split over equal-timestamp messages stored in order %j", async (...order) => {
    const stored = order.map((at) => Submitted[at] as Message);
    const pod = await seed("Plain title", stored, ["a", "b", "c"]);
    const report = await new ChatWriter(pod).migrateRedaction();
    expect(report).toMatchObject({ failed: 0, conflicts: 0 });
    for (const fragment of Fragments) expect(pod.everything()).not.toContain(fragment);
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
  });

  it.each(
    permutations([0, 1, 2]),
  )("recovers from every interruption with equal-timestamp messages stored in order %j", async (...order) => {
    const stored = order.map((at) => Submitted[at] as Message);
    await expectEveryInterruptionRecovers(
      () => seed("Plain title", stored, ["a", "b", "c"]),
      Fragments,
    );
  });

  it("recovers from every interruption when equal-timestamp messages are named by digest", async () => {
    await expectEveryInterruptionRecovers(() => seed("Plain title", Submitted), Fragments);
  });

  it.each([
    ["left", "right"],
    ["right", "left"],
  ])("redacts a secret split over two equal-timestamp messages stored %s first", async (...order) => {
    const halves: Record<string, Message> = {
      left: { role: "user", text: 'config password="sk-fixtureTieLeft', createdAt: DAY2 },
      right: { role: "user", text: 'fixtureTieRight"; y = 2', createdAt: DAY2 },
    };
    const pod = await seed(
      "Plain title",
      order.map((name) => halves[name] as Message),
      ["a", "b"],
    );
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 0, conflicts: 0 });
    expect(pod.everything()).not.toContain("fixtureTieLeft");
    expect(pod.everything()).not.toContain("fixtureTieRight");
  });

  it("leaves unrelated equal-timestamp messages alone", async () => {
    const pod = await seed(
      "Plain title",
      [
        { role: "user", text: "hello there", createdAt: DAY1 },
        { role: "assistant", text: "general kenobi", createdAt: DAY1 },
      ],
      ["a", "b"],
    );
    pod.operations = 0;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
    expect(pod.operations).toBe(0);
  });

  it("keeps an already-redacted sibling that is not a copy, and collapses identical redacted duplicates", async () => {
    const pod = await seed(
      "Plain title",
      [
        { role: "user", text: "token ghp_fixtureSiblingToken123456 end.", createdAt: DAY1 },
        { role: "assistant", text: "noted [REDACTED] thanks", createdAt: DAY1 },
        { role: "assistant", text: "noted [REDACTED] thanks", createdAt: DAY1 },
      ],
      ["a", "b", "c"],
    );
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 0, conflicts: 0 });
    expect(pod.everything()).not.toContain("ghp_fixtureSiblingToken123456");
    expect(pod.text(`${CHAT}m-b.ttl`)).toContain("noted [REDACTED] thanks");
    expect(pod.text(`${CHAT}m-c.ttl`)).toContain("noted [REDACTED] thanks");
  });

  it.each([
    70, 500,
  ])("leaves %i tied messages with no secret byte-identical, but reports them unverified", async (count) => {
    const pod = new FaultPod();
    const names = Array.from({ length: count }, (_, i) => `m${String(i).padStart(4, "0")}`);
    await new ChatWriter(pod).save({
      provider: "claude",
      conversationId: "thread-1",
      title: "Plain title",
      channel: "mcp",
      messages: names.map((id, i) => ({
        id,
        role: i % 2 ? "assistant" : "user",
        text: `plain note ${i}`,
        createdAt: DAY1,
      })),
    });
    const before = pod.snapshot();
    pod.operations = 0;
    const report = await new ChatWriter(pod).migrateRedaction();
    expect(pod.operations).toBe(0);
    expect(pod.snapshot()).toEqual(before);
    // Not proven for every stored order: never clean, on every run, until checked by hand.
    expect(report).toMatchObject({ failed: 1, unverified: 1, conflicts: 0, titles: 0 });
    expect(await new ChatWriter(pod).migrateRedaction()).toEqual(report);
    expect(await new ChatWriter(pod).migrateRedaction({ dryRun: true })).toMatchObject({
      failed: 1,
      unverified: 1,
    });
  });

  it("redacts a key block split over three of 70 tied messages and touches only what lies between", async () => {
    const messages: Message[] = Array.from({ length: 70 }, (_, i) => ({
      role: "user",
      text: `plain note ${i}`,
      createdAt: DAY1,
    }));
    (messages[10] as Message).text = `Key:\n-----BEGIN PRIVATE KEY-----\n${PEM_HEAD}`;
    (messages[40] as Message).text = PEM_BODY;
    (messages[60] as Message).text = "-----END PRIVATE KEY-----\nthanks";
    const ids = messages.map((_, i) => `m${String(i).padStart(3, "0")}`);
    const pod = await seed("Plain title", messages, ids);
    const before = new Map(pod.snapshot());
    const report = await new ChatWriter(pod).migrateRedaction();
    expect(report).toMatchObject({ failed: 1, unverified: 1, conflicts: 0 });
    expect(pod.everything()).not.toContain(PEM_BODY);
    expect(pod.everything()).not.toContain(PEM_HEAD.slice(0, 20));
    const after = new Map(pod.snapshot());
    const changed = ids.flatMap((id, i) =>
      before.get(`${CHAT}m-${id}.ttl`) === after.get(`${CHAT}m-${id}.ttl`) ? [] : [i],
    );
    expect(changed).toEqual(Array.from({ length: 51 }, (_, i) => i + 10));
    for (const i of [0, 9, 61, 69])
      expect(pod.text(`${CHAT}m-${ids[i]}.ttl`)).toContain(`plain note ${i}`);
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      unverified: 1,
    });
  });
});

// sst-jhvu. Seed once and fork identical bytes, including provenance and ACLs.
function fork(source: FaultPod): FaultPod {
  const pod = new FaultPod();
  pod.resources = new Map(source.resources);
  pod.epoch = source.epoch;
  return pod;
}

const RECOVERY = `${CHAT}_redaction.ttl`;

function large(changes: number, tie: boolean) {
  const messages: Message[] = Array.from({ length: changes }, (_, i) => ({
    role: "user",
    text: `note ${i} ghp_fixtureBudgetToken${i} safe suffix ${i}.`,
    createdAt: tie ? DAY1 : new Date(Date.parse(DAY1) + i).toISOString(),
  }));
  return seed(
    "Ordinary title",
    messages,
    messages.map((_, i) => `m${String(i).padStart(4, "0")}`),
  );
}

async function splitKey(changes: number, tie: boolean) {
  const pod = await large(changes + 2, false);
  const url = (i: number) => `${CHAT}m-m${String(i).padStart(4, "0")}.ttl`;
  for (const [i, text] of [
    [0, `Key follows\n-----BEGIN PRIVATE KEY-----\n${PEM_HEAD}`],
    [1, `${PEM_BODY}\n-----END PRIVATE KEY-----\nKeep this line`],
    [changes, "Unrelated question"],
    [changes + 1, "Unrelated answer"],
  ] as const) {
    const target = url(i);
    const dataset = await parseRdf(pod.text(target), "text/turtle", { baseIRI: target });
    const doc = new As2MessageDoc(`${target}#it`, dataset, DataFactory);
    doc.content = text;
    if (i === 1) doc.inReplyTo = `${url(0)}#it`;
    if (tie && i >= changes) doc.published = new Date(DAY5);
    pod.set(target, await storeToTurtle(dataset));
  }
  return pod;
}

function equalResources(actual: FaultPod, expected: FaultPod) {
  expect(actual.resources.size).toBe(expected.resources.size);
  for (const [url, { body, contentType }] of expected.resources) {
    const resource = actual.resources.get(url);
    expect(resource?.contentType, url).toBe(contentType);
    expect(resource && Buffer.compare(resource.body, body), url).toBe(0);
  }
}

async function checkAllWrites(source: FaultPod) {
  const complete = fork(source);
  const dry = await new ChatWriter(complete).migrateRedaction({ dryRun: true });
  expect(complete.operations).toBe(0);
  const result = await new ChatWriter(complete).migrateRedaction();
  expect(result).toEqual({ ...dry, dryRun: false, failed: 0, conflicts: 0 });
  expect(complete.operations).toBeGreaterThan(1);
  for (let k = 0; k < complete.operations; k++) {
    const pod = fork(source);
    pod.failAt = k;
    const issues: unknown[] = [];
    const interrupted = await new ChatWriter(pod).migrateRedaction({
      onIssue: (i) => issues.push(i),
    });
    expect(pod.operations, `operation ${k}`).toBe(k + 1);
    expect(dirty(interrupted), `operation ${k}`).toBe(true);
    expect(JSON.stringify([interrupted, issues])).not.toMatch(/fixture|HALF|PEMBODY|abc123/);
    pod.failAt = undefined;
    const again = await new ChatWriter(pod).migrateRedaction();
    expect(again, `resuming after ${k}`).toMatchObject({ failed: 0, conflicts: 0 });
    equalResources(pod, complete);
    const writes = pod.operations;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
    expect(pod.operations).toBe(writes);
  }
  return complete;
}

describe("recovering large and mutually dependent archive repairs (sst-jhvu)", () => {
  it("plans and resumes 1001 kilobyte-sized messages in a bounded V8 heap", async () => {
    // Child asserts both the active heap ceiling and the exact replay result.
    // CLI flags override larger NODE_OPTIONS inherited by the test runner.
    await promisify(execFile)(process.execPath, [
      "--max-old-space-size=48",
      "--max-semi-space-size=4",
      fileURLToPath(new URL("../test/repair-memory.mjs", import.meta.url)),
    ]);
  });

  it.each([
    true,
    false,
  ])("recovers every write around a split PEM, unrelated tie = %s", async (tie) => {
    const changes = tie ? 49 : 7;
    const source = await splitKey(changes, tie);
    const complete = await checkAllWrites(source);
    const text = complete.everything();
    expect(text).not.toContain(PEM_HEAD);
    expect(text).not.toContain(PEM_BODY);
    expect(text).not.toContain("ghp_fixture");
    expect(text).toContain("Keep this line");
    expect(text).toContain("safe suffix 2.");
    expect(text).toContain("Unrelated question");
    expect(text).toContain("Unrelated answer");
    expect(complete.text(`${CHAT}m-m0001.ttl`)).toContain("m-m0000.ttl#it");
  });

  it("recovers the repeated quote for which neither write can go first", async () => {
    const raw = 'password="sk-fixtureRepeatedLine';
    const desired = redactSecretFields([raw, raw]);
    expect(redactSecretFields([desired[0] as string, raw])).not.toEqual(desired);
    expect(redactSecretFields([raw, desired[1] as string])).not.toEqual(desired);
    const complete = await checkAllWrites(
      await seed(
        "Title",
        [
          { role: "user", text: raw, createdAt: DAY1 },
          { role: "user", text: raw, createdAt: DAY2 },
        ],
        ["a", "b"],
      ),
    );
    const chat = await new ChatWriter(complete).get("claude", "thread-1");
    expect(chat.messages.map((m) => m.text)).toEqual(desired);
  });

  it.each([
    "hash",
    "caller",
  ])("keeps both ends of a cyclic tied redaction covered (%s)", async (kind) => {
    const messages: Message[] = ["first", "second"].map((word) => ({
      role: "user",
      text: `abc123def456 ${word} use sk-fixtureToken`,
      createdAt: DAY1,
    }));
    const complete = await checkAllWrites(
      await seed("Title", messages, kind === "hash" ? undefined : ["a", "b"]),
    );
    const chat = await new ChatWriter(complete).get("claude", "thread-1");
    expect(chat.messages.map((m) => m.text).sort()).toEqual([
      "[REDACTED] first use [REDACTED TOKEN]",
      "[REDACTED] second use [REDACTED TOKEN]",
    ]);
  });

  it("checks the join between identical marked twins (D3)", async () => {
    const twin: Message = {
      role: "user",
      text: "bob@example.org [REDACTED] see https://host:8080",
      createdAt: DAY1,
    };
    const pod = await checkAllWrites(await seed("Title", [twin, twin], ["a", "b"]));
    expect(pod.everything()).not.toMatch(/bob@|8080/);
  });

  it.each([
    48, 49, 1000, 1001,
  ])("bounds redaction work and recovery storage for %i changes", async (n) => {
    const tied = n < 100;
    const pod = tied ? await large(n, true) : await splitKey(n, false);
    const original = redaction.redactSecretFields;
    let passes = 0;
    let fields = 0;
    const spy = vi.spyOn(redaction, "redactSecretFields").mockImplementation((input, groups) => {
      passes++;
      fields += input.length;
      if (passes > 4) throw new Error("Whole-conversation pass budget exceeded");
      return original(input, groups);
    });
    let peak = 0;
    let partial: FaultPod | undefined;
    const write = pod.write.bind(pod);
    pod.write = async (url, body, type, condition) => {
      if (url === RECOVERY) {
        peak = Math.max(peak, body.length);
        expect(decoder.decode(body)).not.toMatch(
          /fixture|safe suffix|PEMBODY|note |Ordinary title/,
        );
      }
      const result = await write(url, body, type, condition);
      // Keep a single checkpoint, either halfway through the tied run or
      // immediately after losing the END delimiter in the untied one.
      if (url === `${CHAT}m-m${tied ? "0024" : "0001"}.ttl`) partial = fork(pod);
      return result;
    };
    let report: Awaited<ReturnType<ChatWriter["migrateRedaction"]>>;
    try {
      report = await new ChatWriter(pod).migrateRedaction();
    } finally {
      spy.mockRestore();
    }
    expect(report).toMatchObject({ messagesRewritten: n, failed: 0, conflicts: 0 });
    expect(passes).toBeGreaterThan(0);
    expect(fields).toBeGreaterThanOrEqual(n);
    expect(fields).toBeLessThanOrEqual(4 * (n + 3));
    if (tied)
      expect(peak).toBe(0); // Independent changes need no record.
    else expect(peak).toBeGreaterThan(64 * n);
    expect(peak).toBeLessThan(1024 + 160 * n);
    expect(pod.everything()).not.toContain("ghp_fixture");
    expect(pod.everything()).toContain(`safe suffix ${n - 1}.`);
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
    if (!partial) throw new Error("Missing interruption point");
    expect(await new ChatWriter(partial).migrateRedaction()).toMatchObject({
      failed: 0,
      conflicts: 0,
      messagesRewritten: tied ? 24 : 1,
    });
    equalResources(partial, pod);
  });
});

describe("archive repair preflight and recovery records (sst-jhvu)", () => {
  const first = `${CHAT}m-a.ttl`;
  const meta = `${CHAT}_conversation.ttl`;
  const cycle = () =>
    seed(
      "Plain title",
      [
        { role: "user", text: 'password="sk-fixtureRepeatedLine', createdAt: DAY1 },
        { role: "user", text: 'password="sk-fixtureRepeatedLine', createdAt: DAY2 },
      ],
      ["a", "b"],
    );

  async function refused(pod: FaultPod, issue: string) {
    const before = new Map(pod.resources);
    pod.operations = 0;
    for (const dryRun of [true, false]) {
      const issues: { url: string; issue: string }[] = [];
      const report = await new ChatWriter(pod).migrateRedaction({
        dryRun,
        onIssue: (i) => issues.push(i),
      });
      expect(report).toMatchObject({
        dryRun,
        failed: 1,
        messagesRewritten: 0,
        messagesReplaced: 0,
        titles: 0,
      });
      expect(issues.map((i) => i.issue)).toEqual([issue]);
      expect(JSON.stringify([report, issues])).not.toMatch(/fixture|secret|password|PRIVATE KEY/);
      expect(pod.operations).toBe(0);
      expect(pod.resources).toEqual(before);
    }
  }

  it("preserves reply and author triples during a digest move at every interruption", async () => {
    const message: Message = {
      role: "user",
      text: "use ghp_fixtureMoveDigest then stop",
      createdAt: DAY1,
    };
    const pod = await seed("Title", [message]);
    const from = `${CHAT}m-${await derivedId("user", message.text, DAY1)}.ttl`;
    const reply = `${CHAT}m-earlier.ttl#it`;
    const author = "https://friend.example/profile#me";
    const dataset = await parseRdf(pod.text(from), "text/turtle", { baseIRI: from });
    const note = new As2MessageDoc(`${from}#it`, dataset, DataFactory);
    note.inReplyTo = reply;
    note.author = author;
    pod.set(from, await storeToTurtle(dataset));
    const complete = await checkAllWrites(pod);
    const to = `${CHAT}m-${await derivedId("user", "use [REDACTED TOKEN] then stop", DAY1)}.ttl`;
    expect(complete.resources.has(from)).toBe(false);
    const moved = new As2MessageDoc(
      `${to}#it`,
      await parseRdf(complete.text(to), "text/turtle", { baseIRI: to }),
      DataFactory,
    );
    expect(moved.content).toBe("use [REDACTED TOKEN] then stop");
    expect(moved.inReplyTo).toBe(reply);
    expect(moved.author).toBe(author);
    // A replay with matching text but missing the reply is insufficient to delete the original.
    moved.inReplyTo = undefined;
    pod.set(to, await storeToTurtle(moved.dataset as typeof dataset));
    await refused(pod, "copy-mismatch");
  });

  it("keeps unrelated blank-node triples byte-stable on rewrites and digest moves", async () => {
    const raw = "use ghp_fixtureTestBlank then stop";
    const hash = await derivedId("user", raw, DAY1);
    const source = await seed(
      "Title",
      [
        { role: "user", text: raw, createdAt: DAY1 },
        { role: "assistant", text: raw, createdAt: DAY2 },
      ],
      [hash, "a"],
    );
    const relation = DataFactory.namedNode("https://example.org/related");
    for (const url of [first, `${CHAT}m-${hash}.ttl`]) {
      const dataset = await parseRdf(source.text(url), "text/turtle", { baseIRI: url });
      const blank = DataFactory.blankNode();
      dataset.add(DataFactory.quad(DataFactory.namedNode(`${url}#it`), relation, blank));
      dataset.add(DataFactory.quad(blank, relation, DataFactory.namedNode(OWNER)));
      source.set(url, await storeToTurtle(dataset));
    }
    const complete = await checkAllWrites(source);
    const moved = await derivedId("user", "use [REDACTED TOKEN] then stop", DAY1);
    for (const url of [first, `${CHAT}m-${moved}.ttl`]) {
      const dataset = await parseRdf(complete.text(url), "text/turtle", { baseIRI: url });
      const link = [...dataset.match(DataFactory.namedNode(`${url}#it`), relation)][0];
      expect(link?.object.termType).toBe("BlankNode");
      expect(
        dataset.match(
          DataFactory.blankNode(link?.object.value),
          relation,
          DataFactory.namedNode(OWNER),
        ).size,
      ).toBe(1);
    }
  });

  it("refuses a rewrite that would discard an unrelated named graph", async () => {
    const pod = await cycle();
    const dataset = await parseRdf(pod.text(first), "text/turtle", { baseIRI: first });
    dataset.add(
      DataFactory.quad(
        DataFactory.namedNode(`${first}#it`),
        DataFactory.namedNode("https://example.org/related"),
        DataFactory.namedNode(OWNER),
        DataFactory.namedNode(`${first}#annotation`),
      ),
    );
    const contentType = "application/trig";
    const body = encoder.encode(await serialize([...dataset], { format: contentType }));
    pod.resources.set(first, { body, contentType });
    await refused(pod, "invalid");
  });

  it("does not vacate a mismatched destination before checking an earlier digest", async () => {
    const raw = "use ghp_fixtureMoveDigest then stop";
    const pod = await seed(
      "Title",
      [
        { role: "user", text: raw, createdAt: DAY1 },
        { role: "user", text: "other ghp_fixtureOtherToken here", createdAt: DAY2 },
      ],
      [
        await derivedId("user", raw, DAY1),
        await derivedId("user", "use [REDACTED TOKEN] then stop", DAY1),
      ],
    );
    await refused(pod, "copy-mismatch");
  });

  it.each([
    'W/"weak"',
    "*",
    "",
    '"one", "two"',
  ])("refuses a bad ETag on the last resource (%s) before starting", async (etag) => {
    const pod = await cycle();
    const read = pod.read.bind(pod);
    pod.read = async (url) => (url === first ? { ...(await read(url)), etag } : read(url));
    await refused(pod, "missing-etag");
  });

  it("refuses before the first ACL or data write if the recovery program cannot fit", async () => {
    const messages: Message[] = Array.from({ length: 5 }, (_, i) => ({
      role: "user",
      text: `--- ${"Use ghp_fixtureLongProgram end. ".repeat(2300)}`,
      createdAt: new Date(Date.parse(DAY1) + i).toISOString(),
    }));
    const pod = await seed("Title", messages, ["a", "b", "c", "d", "e"]);
    await refused(pod, "unconverged");
  });

  it("rejects a shared or foreign recovery ACL before writing anything", async () => {
    const pod = await cycle();
    pod.set(`${RECOVERY}.acl`, pod.text(`${first}.acl`));
    await refused(pod, "unconverged");
  });

  it("preflights an incompatible copy ACL before earlier rewrites or journal creation", async () => {
    const raw = "use ghp_fixtureMoveDigest then stop";
    const pod = await seed(
      "Title",
      [
        { role: "user", text: raw, createdAt: DAY1 },
        { role: "user", text: "other ghp_fixtureOtherToken here", createdAt: DAY2 },
      ],
      [await derivedId("user", raw, DAY1), "a"],
    );
    const to = `${CHAT}m-${await derivedId("user", "use [REDACTED TOKEN] then stop", DAY1)}.ttl`;
    pod.set(`${to}.acl`, pod.text(`${first}.acl`));
    await refused(pod, "request-failed");
  });

  it("reports unavailable metadata only once after a guarded repair (D4)", async () => {
    const pod = await cycle();
    pod.set(meta, "invalid Turtle {");
    const problems: unknown[] = [];
    const report = await new ChatWriter(pod).migrateRedaction({ onIssue: (i) => problems.push(i) });
    expect(report).toMatchObject({ failed: 1, messagesRewritten: 2 });
    expect(problems).toEqual([{ url: meta, issue: "invalid" }]);
    expect(pod.everything()).not.toContain("fixtureRepeatedLine");
  });

  async function interrupted() {
    const pod = await cycle();
    pod.operations = 0;
    pod.failAt = 3;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 1,
    });
    expect(pod.text(RECOVERY)).toContain("archive-redaction-v2");
    expect(pod.text(RECOVERY)).not.toMatch(/password|fixture|Plain title/);
    pod.failAt = undefined;
    return pod;
  }

  const append: ChatConversation = {
    provider: "claude",
    conversationId: "thread-1",
    channel: "mcp",
    title: "Plain title",
    messages: [{ id: "c", role: "user", createdAt: DAY3, text: "ordinary follow-up" }],
  };

  it("blocks save before any writes during a pending repair, then allows it after retry", async () => {
    const pod = await interrupted();
    const before = fork(pod);
    pod.operations = 0;
    const writer = new ChatWriter(pod);
    const attempt = writer.save(append);
    await expect(attempt).rejects.toBeInstanceOf(ChatRepairPendingError);
    await expect(attempt).rejects.toMatchObject({
      code: "CHAT_REPAIR_PENDING",
      reason: "repair-required",
      message: expect.stringContaining("migrateRedaction"),
    });
    expect(pod.operations).toBe(0);
    equalResources(pod, before);
    expect(await writer.save({ ...append, conversationId: "other" })).toMatchObject({ saved: 1 });
    expect(await writer.migrateRedaction()).toMatchObject({ messagesRewritten: 1, failed: 0 });
    expect(pod.text(first)).toContain("password=[REDACTED]");
    expect(await writer.save(append)).toMatchObject({ saved: 1 });
    expect(pod.text(`${CHAT}m-c.ttl`)).toContain("ordinary follow-up");
    expect(await writer.migrateRedaction()).toMatchObject(CLEAN);
  });

  describe("explicit owner recovery reset", () => {
    const inspect = (writer: ChatWriter) => writer.inspectRedactionRecovery("claude", "thread-1");
    const reset = (writer: ChatWriter, ifMatch: string) =>
      writer.resetRedactionRecovery("claude", "thread-1", { ifMatch });

    function owner(pod: FaultPod, verify: ChatPodPort["verifyOwnerOnly"] = async () => true) {
      const port: ChatPodPort = pod;
      port.verifyOwnerOnly = verify;
      return new ChatWriter(port);
    }

    async function stale() {
      const pod = await interrupted();
      await swapLiteral(
        pod,
        first,
        'password="sk-fixtureRepeatedLine',
        "keep ghp_fixtureFreshToken done",
      );
      pod.operations = 0;
      return pod;
    }

    it("distinguishes a stale repair and atomically records a private, durable reset", async () => {
      const pod = await stale();
      const writer = owner(pod);
      const attempt = writer.save(append);
      await expect(attempt).rejects.toBeInstanceOf(ChatRepairPendingError);
      await expect(attempt).rejects.toMatchObject({
        code: "CHAT_REPAIR_PENDING",
        reason: "reset-required",
        message: expect.stringContaining("resetRedactionRecovery"),
      });
      const status = await inspect(writer);
      const tag = (await pod.read(RECOVERY)).etag;
      expect(status).toEqual({ state: "reset-required", etag: tag, audit: [] });
      expect(pod.operations).toBe(0);
      if (status.state !== "reset-required") throw new Error("Expected stale repair");
      const original = fork(pod);
      const write = vi.spyOn(pod, "write");
      const entry = await reset(writer, status.etag);
      expect(entry).toMatchObject({
        action: "reset",
        at: expect.stringMatching(/^\d{4}-.+Z$/),
        ownerHash: await digest(OWNER),
        previousHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        sourceHash: expect.stringMatching(/^[a-f0-9]{64}$/),
      });
      expect(write).toHaveBeenCalledExactlyOnceWith(
        RECOVERY,
        expect.any(Uint8Array),
        "text/turtle",
        { ifMatch: tag },
      );
      expect(pod.operations).toBe(1);
      original.set(RECOVERY, pod.text(RECOVERY));
      equalResources(pod, original);
      expect(JSON.stringify(entry)).not.toMatch(/fixture|secret|password|https:|thread-1/);
      expect(JSON.stringify(entry)).not.toContain(tag);
      expect(pod.text(RECOVERY)).not.toMatch(/fixture|secret|password|Plain title/);
      expect(await inspect(new ChatWriter(pod))).toMatchObject({
        state: "repair-required",
        audit: [entry],
      });
      await expect(writer.save(append)).rejects.toMatchObject({ reason: "repair-required" });
      expect(await writer.migrateRedaction({ dryRun: true })).toMatchObject({
        messagesRewritten: 1,
        failed: 0,
      });
      expect(pod.operations).toBe(1);
      expect(await writer.migrateRedaction()).toMatchObject({ messagesRewritten: 1, failed: 0 });
      expect(pod.text(first)).toContain("keep [REDACTED TOKEN] done");
      expect(await inspect(writer)).toEqual({ state: "idle", audit: [entry] });
      expect(await writer.save(append)).toMatchObject({ saved: 1 });
      expect(await writer.migrateRedaction()).toMatchObject(CLEAN);
      expect(await inspect(writer)).toEqual({ state: "idle", audit: [entry] });
    });

    it("requires exact, strong consent and never retries a conflict against the newer validator", async () => {
      const pod = await stale();
      const writer = owner(pod);
      const original = fork(pod);
      const tag = (await pod.read(RECOVERY)).etag;
      for (const invalid of ["", "*", 'W/"weak"', '"secret"', `${tag}\n`, `${tag}, ${tag}`]) {
        await expect(reset(writer, invalid)).rejects.toThrow();
      }
      pod.epoch++;
      await expect(reset(writer, tag)).rejects.toThrow();
      expect(pod.operations).toBe(0);
      const fresh = (await pod.read(RECOVERY)).etag;
      const put = pod.write.bind(pod);
      pod.write = async (...args) => {
        pod.epoch++;
        return put(...args);
      };
      await expect(reset(writer, fresh)).rejects.toThrow();
      expect(pod.operations).toBe(1);
      equalResources(pod, original);
      expect(await inspect(writer)).toMatchObject({ state: "reset-required", audit: [] });
    });

    it("never discards a resumable, absent, completed or unknown record", async () => {
      const pod = await interrupted();
      const writer = owner(pod);
      const tag = (await pod.read(RECOVERY)).etag;
      pod.operations = 0;
      expect(await inspect(writer)).toEqual({ state: "repair-required", etag: tag, audit: [] });
      await expect(reset(writer, tag)).rejects.toThrow();
      expect(pod.operations).toBe(0);
      expect(await writer.migrateRedaction()).toMatchObject({ failed: 0 });
      pod.operations = 0;
      await expect(reset(writer, (await pod.read(RECOVERY)).etag)).rejects.toThrow();
      pod.set(RECOVERY, await recoveryTurtle(RECOVERY, '["foreign", "fixture"]'));
      await expect(reset(writer, (await pod.read(RECOVERY)).etag)).rejects.toThrow();
      pod.resources.delete(RECOVERY);
      await expect(reset(writer, tag)).rejects.toThrow();
      expect(pod.operations).toBe(0);
    });

    it("requires effective owner-only access, the dedicated ACL and readable current inputs", async () => {
      const pod = await stale();
      const tag = (await pod.read(RECOVERY)).etag;
      await expect(inspect(new ChatWriter(pod))).rejects.toThrow();
      await expect(reset(new ChatWriter(pod), tag)).rejects.toThrow();
      for (const denied of [CHAT, RECOVERY, first, meta]) {
        const writer = owner(pod, async (url) => url !== denied);
        await expect(reset(writer, tag)).rejects.toThrow();
      }
      const fail = owner(pod, async () => {
        throw new Error("fixture private verifier");
      });
      await expect(reset(fail, tag)).rejects.toThrow(/^((?!fixture|https:).)*$/);
      const writer = owner(pod);
      const read = pod.read.bind(pod);
      pod.read = async (url) => {
        if (url === first) throw new Error("fixture private input");
        return read(url);
      };
      await expect(reset(writer, tag)).rejects.toThrow(/^((?!fixture|https:).)*$/);
      for (const missing of [first, meta]) {
        pod.read = async (url) => {
          if (url === missing) throw httpError(404);
          return read(url);
        };
        await expect(inspect(writer)).rejects.toThrow();
        await expect(reset(writer, tag)).rejects.toThrow();
      }
      pod.read = read;
      pod.set(`${RECOVERY}.acl`, pod.text(`${first}.acl`));
      await expect(reset(writer, tag)).rejects.toThrow();
      expect(pod.operations).toBe(0);
    });

    it("keeps the old record on audit failure and a single audit on a lost acknowledgement", async () => {
      const pod = await stale();
      const writer = owner(pod);
      const tag = (await pod.read(RECOVERY)).etag;
      const before = fork(pod);
      pod.failAt = 0;
      await expect(reset(writer, tag)).rejects.toThrow();
      equalResources(pod, before);
      pod.after = () => {
        throw new Error("fixture response lost");
      };
      await expect(reset(writer, tag)).rejects.toThrow(/^((?!fixture|https:).)*$/);
      pod.after = undefined;
      await expect(reset(writer, tag)).rejects.toThrow();
      const status = await inspect(writer);
      expect(status.state).toBe("repair-required");
      expect(status.audit).toHaveLength(1);
      const complete = await checkAllWrites(pod);
      expect(await inspect(owner(complete))).toEqual({ state: "idle", audit: status.audit });
    });

    it("verifies completion even if deletion left no current edits to make", async () => {
      const pod = await interrupted();
      pod.resources.delete(first);
      const writer = owner(pod);
      const entry = await reset(writer, (await pod.read(RECOVERY)).etag);
      await expect(writer.save(append)).rejects.toMatchObject({ reason: "repair-required" });
      pod.operations = 0;
      expect(await writer.migrateRedaction()).toMatchObject(CLEAN);
      expect(pod.operations).toBe(1);
      expect(await inspect(writer)).toEqual({ state: "idle", audit: [entry] });
    });

    it("recovers legacy edits after a validator rotation with explicit owner consent", async () => {
      const pod = await legacyPending();
      const writer = owner(pod);
      expect(await inspect(writer)).toMatchObject({ state: "repair-required" });
      pod.epoch++;
      await refused(pod, "unconverged");
      await expect(writer.save(append)).rejects.toMatchObject({ reason: "reset-required" });
      const entry = await reset(writer, (await pod.read(RECOVERY)).etag);
      expect(await writer.migrateRedaction()).toMatchObject({ failed: 0, messagesRewritten: 1 });
      expect(pod.everything()).not.toContain("fixtureRepeatedLine");
      expect(await inspect(writer)).toEqual({ state: "idle", audit: [entry] });
    });

    it("keeps the stale plan if fresh preflight or the last owner check fails", async () => {
      const pod = await stale();
      const before = fork(pod);
      const tag = (await pod.read(RECOVERY)).etag;
      const read = pod.read.bind(pod);
      pod.read = async (url) =>
        url === first ? { ...(await read(url)), etag: 'W/"weak"' } : read(url);
      await expect(reset(owner(pod), tag)).rejects.toThrow();
      pod.read = read;
      let checks = 0;
      const writer = owner(pod, async (url) => url !== RECOVERY || ++checks === 1);
      await expect(reset(writer, tag)).rejects.toThrow();
      expect(checks).toBe(2);
      expect(pod.operations).toBe(0);
      equalResources(pod, before);
    });

    it("cannot clear a reset when a later listing hides an approved input", async () => {
      const pod = await stale();
      const writer = owner(pod);
      const entry = await reset(writer, (await pod.read(RECOVERY)).etag);
      const list = pod.list.bind(pod);
      pod.list = async (url) => (await list(url)).filter((row) => row.url !== first);
      await refused(pod, "unconverged");
      expect(pod.text(first)).toContain("fixtureFreshToken");
      pod.list = list;
      expect(await inspect(writer)).toMatchObject({ state: "repair-required", audit: [entry] });
      expect(await writer.migrateRedaction()).toMatchObject({ failed: 0, messagesRewritten: 1 });
    });

    it("retains both audits through another rebaseline, append, interruption and completion", async () => {
      const pod = await stale();
      const writer = owner(pod);
      const earlier = await reset(writer, (await pod.read(RECOVERY)).etag);
      const repeated = 'password="sk-fixtureRepeatedLine';
      await swapLiteral(pod, first, "keep ghp_fixtureFreshToken done", repeated);
      await swapLiteral(pod, `${CHAT}m-b.ttl`, "[REDACTED]", repeated);
      const later = await reset(writer, (await pod.read(RECOVERY)).etag);
      expect(later.previousHash).not.toBe(earlier.previousHash);
      expect(later.sourceHash).not.toBe(earlier.sourceHash);
      const audit = [earlier, later];
      const value = readRecoveryValue(
        RECOVERY,
        await parseRdf(pod.text(RECOVERY), "text/turtle", { baseIRI: RECOVERY }),
      );
      expect(JSON.parse(value)[5]).toBe(false);
      await addMessages(
        pod,
        [{ role: "user", text: "another ghp_fixtureAppendedToken then stop", createdAt: DAY3 }],
        ["c"],
      );
      const complete = await checkAllWrites(pod);
      expect(complete.everything()).not.toMatch(/fixtureAppendedToken|fixtureRepeatedLine/);
      expect(await inspect(owner(complete))).toEqual({ state: "idle", audit });
      pod.set(
        RECOVERY,
        await recoveryTurtle(RECOVERY, value, [{ ...earlier, sourceHash: "invalid" }]),
      );
      await refused(pod, "unconverged");
      await expect(reset(writer, (await pod.read(RECOVERY)).etag)).rejects.toThrow();
      expect(pod.operations).toBe(0);
    });

    it("reports even a small tie for owner review after context was discarded", async () => {
      const pod = await stale();
      await addMessages(pod, [{ role: "user", text: "ordinary reply", createdAt: DAY2 }], ["c"]);
      const writer = owner(pod);
      const entry = await reset(writer, (await pod.read(RECOVERY)).etag);
      for (const dryRun of [true, false]) {
        expect(await writer.migrateRedaction({ dryRun })).toMatchObject({
          failed: 1,
          unverified: 1,
          messagesRewritten: 1,
        });
      }
      expect(pod.text(first)).not.toContain("fixtureFreshToken");
      expect(await inspect(writer)).toEqual({ state: "idle", audit: [entry] });
    });

    it("can commit a proven direct result beyond the membership budget", async () => {
      const rows = Array.from({ length: 16385 }, (_, i) => ({
        id: i ? `m${i}` : "",
        role: i ? "user" : "",
        createdAt: i ? new Date(i).toISOString() : "",
        text: i === 1 ? "use ghp_fixtureCompactToken then stop" : "ok",
      }));
      const fresh = await planReset(CHAT, CHAT, rows, false, []);
      expect(fresh.changes).toEqual([1]);
      expect(fresh.value.length).toBeLessThan(128);
      const resumed = await planRepair(CHAT, CHAT, rows, false, fresh.value);
      expect(resumed.targets[1]?.text).toBe("use [REDACTED TOKEN] then stop");
      rows.pop();
      await expect(planRepair(CHAT, CHAT, rows, false, fresh.value)).rejects.toMatchObject({
        issue: "unconverged",
      });
    }, 30000);

    it("overlaps access checks and still verifies the idle ACL on every save", async () => {
      const pod = await interrupted();
      expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 0 });
      let verified = false;
      let checkedBeforeAclRead = false;
      const writer = owner(pod, async (url) => {
        if (url === RECOVERY) verified = true;
        return true;
      });
      const read = pod.read.bind(pod);
      pod.read = async (url) => {
        if (url === `${RECOVERY}.acl`) checkedBeforeAclRead = verified;
        return read(url);
      };
      expect(await writer.save(append)).toMatchObject({ saved: 1 });
      expect(checkedBeforeAclRead).toBe(true);
      pod.set(`${RECOVERY}.acl`, pod.text(`${first}.acl`));
      pod.operations = 0;
      await expect(writer.save(append)).rejects.toThrow(/could not be verified/);
      expect(pod.operations).toBe(0);
    });
  });

  it("fails closed and sanitizes save errors when the recovery check fails", async () => {
    const pod = await interrupted();
    const read = pod.read.bind(pod);
    pod.read = async (url) => {
      if (url === RECOVERY) throw new Error("fixture sensitive diagnostic");
      return read(url);
    };
    pod.operations = 0;
    const attempt = new ChatWriter(pod).save(append);
    await expect(attempt).rejects.toThrow(/repair status could not be verified/);
    await expect(attempt).rejects.toSatisfy(
      (error) => !/fixture|sensitive|thread-1|https:/.test(String(error) + JSON.stringify(error)),
    );
    expect(pod.operations).toBe(0);
  });

  it("resumes byte-identical sources under rotated validators with fresh If-Match", async () => {
    const pod = await interrupted();
    const expected = fork(pod);
    expect(await new ChatWriter(expected).migrateRedaction()).toMatchObject({ failed: 0 });
    const previous = (await pod.read(first)).etag;
    pod.epoch++;
    const current = (await pod.read(first)).etag;
    const record = (await pod.read(RECOVERY)).etag;
    expect(current).not.toBe(previous);
    const write = vi.spyOn(pod, "write");
    const writer = new ChatWriter(pod);
    const dry = await writer.migrateRedaction({ dryRun: true });
    expect(dry).toMatchObject({ messagesRewritten: 1, failed: 0 });
    expect(write).not.toHaveBeenCalled();
    expect(await writer.migrateRedaction()).toEqual({ ...dry, dryRun: false });
    expect(write.mock.calls.map(([url, , , condition]) => [url, condition])).toEqual([
      [first, { ifMatch: current }],
      [RECOVERY, { ifMatch: record }],
    ]);
    equalResources(pod, expected);
  });

  // An older writer or one already in flight can still add messages.
  async function addMessages(pod: FaultPod, messages: Message[], ids: string[]) {
    const added = await seed("Plain title", messages, ids);
    for (const [url, data] of added.resources)
      if (url.startsWith(`${CHAT}m-`)) pod.resources.set(url, data);
  }

  async function withAdditions() {
    const pod = await interrupted();
    await addMessages(
      pod,
      [
        { role: "user", text: "ordinary follow-up", createdAt: DAY2 },
        { role: "user", text: 'config password="sk-fixtureLeftHalf', createdAt: DAY3 },
        { role: "assistant", text: 'fixtureRightHalf"; keep this line', createdAt: DAY4 },
      ],
      ["aa", "c", "d"],
    );
    pod.epoch++;
    return pod;
  }

  it("checks a continuation appended before the first secret has been rewritten", async () => {
    const pod = await cycle();
    pod.operations = 0;
    pod.failAt = 2;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(pod.text(RECOVERY)).toContain("archive-redaction-v2");
    await addMessages(
      pod,
      [{ role: "user", text: 'fixtureMoreSecret"; unrelated', createdAt: DAY3 }],
      ["c"],
    );
    const complete = await checkAllWrites(pod);
    expect(complete.everything()).not.toMatch(/fixtureMoreSecret|fixtureRepeatedLine/);
    expect(complete.text(`${CHAT}m-c.ttl`)).toContain("unrelated");
  });

  it("covers both halves when an append makes a previously clean suffix sensitive", async () => {
    const pod = await cycle();
    await addMessages(pod, [{ role: "user", text: "\nplain suffix sk-", createdAt: DAY3 }], ["c"]);
    pod.operations = 0;
    pod.failAt = 2;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(pod.text(RECOVERY)).toContain("archive-redaction-v2");
    await addMessages(
      pod,
      [{ role: "user", text: "fixtureMoreSecret then stop", createdAt: DAY4 }],
      ["d"],
    );
    const complete = await checkAllWrites(pod);
    expect(complete.text(`${CHAT}m-c.ttl`)).toContain("plain suffix [REDACTED]");
    expect(complete.text(`${CHAT}m-d.ttl`)).toContain("[REDACTED] then stop");
  });

  it("resumes an append with a pending digest deletion and its existing copy", async () => {
    const messages: Message[] = ["first", "second"].map((word) => ({
      role: "user",
      text: `abc123def456 ${word} use sk-fixtureToken`,
      createdAt: DAY1,
    }));
    const pod = await seed("Title", messages);
    const expected = fork(pod);
    expect(await new ChatWriter(expected).migrateRedaction()).toMatchObject({
      failed: 0,
      messagesReplaced: 2,
    });
    pod.operations = 0;
    pod.failAt = 4; // record ACL, record, copy ACL, copy, then DELETE fails
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesReplaced: 0,
    });
    expect([...pod.resources.keys()].filter((url) => /m-.*\.ttl$/.test(url))).toHaveLength(3);
    for (const target of [pod, expected])
      await addMessages(target, [{ role: "user", text: " new reply", createdAt: DAY3 }], ["c"]);
    equalResources(await checkAllWrites(pod), expected);
  });

  it("finishes an already applied record after a clean append at the completion check", async () => {
    const pod = await interrupted();
    const more = await seed("Title", [{ role: "user", text: "new reply", createdAt: DAY3 }], ["c"]);
    pod.after = () => {
      for (const [url, data] of more.resources)
        if (url.startsWith(`${CHAT}m-`)) pod.resources.set(url, data);
    };
    const writer = new ChatWriter(pod);
    expect(await writer.migrateRedaction()).toMatchObject({ failed: 1, messagesRewritten: 1 });
    expect(pod.text(RECOVERY)).not.toContain("complete");
    pod.after = undefined;
    pod.operations = 0;
    expect(await writer.migrateRedaction()).toMatchObject(CLEAN);
    expect(pod.operations).toBe(1);
    expect(pod.text(RECOVERY)).toContain("complete");
    expect(pod.text(`${CHAT}m-c.ttl`)).toContain("new reply");
  });

  it("remembers a missing PEM end across a second interrupted replan", async () => {
    const pod = await splitKey(5, false);
    pod.operations = 0;
    pod.failAt = 6; // the opener remains, but the END has already been redacted
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 4,
    });
    expect(pod.everything()).toContain(PEM_HEAD);
    expect(pod.everything()).not.toContain(PEM_BODY);
    await addMessages(pod, [{ role: "user", text: "first follow-up", createdAt: DAY4 }], ["c"]);
    pod.operations = 0;
    pod.failAt = 1;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(pod.operations).toBe(2);
    await addMessages(pod, [{ role: "user", text: "second follow-up", createdAt: DAY5 }], ["d"]);
    const complete = await checkAllWrites(pod);
    expect(complete.everything()).not.toContain(PEM_HEAD);
    for (const id of ["c", "d"]) {
      const url = `${CHAT}m-${id}.ttl`;
      expect(complete.text(url)).toBe(pod.text(url));
    }
  });

  async function legacyPending() {
    const pod = await interrupted();
    const record = JSON.parse(
      readRecoveryValue(
        RECOVERY,
        await parseRdf(pod.text(RECOVERY), "text/turtle", { baseIRI: RECOVERY }),
      ),
    );
    const source = await digest(
      JSON.stringify([
        "a",
        "user",
        DAY1,
        'password="sk-fixtureRepeatedLine',
        (await pod.read(first)).etag,
      ]),
    );
    pod.set(
      RECOVERY,
      await recoveryTurtle(
        RECOVERY,
        JSON.stringify(["archive-redaction-v1", record[1], false, [[source, [0, 9, -1]]]]),
      ),
    );
    return pod;
  }

  it("retains exact resume for v1 records with the original validator", async () => {
    const pod = await legacyPending();
    await expect(new ChatWriter(pod).save(append)).rejects.toBeInstanceOf(ChatRepairPendingError);
    const complete = await checkAllWrites(pod);
    expect(complete.text(first)).toContain("password=[REDACTED]");
  });

  it("replans for additions, including ties and split secrets, before any data writes", async () => {
    const pod = await withAdditions();
    const complete = await checkAllWrites(pod);
    expect(complete.text(first)).toContain("password=[REDACTED]");
    expect(complete.text(`${CHAT}m-aa.ttl`)).toBe(pod.text(`${CHAT}m-aa.ttl`));
    expect(complete.text(`${CHAT}m-d.ttl`)).toContain("keep this line");
    expect(complete.everything()).not.toMatch(
      /fixtureRepeatedLine|fixtureLeftHalf|fixtureRightHalf/,
    );
    const tag = (await pod.read(RECOVERY)).etag;
    const write = vi.spyOn(pod, "write").mockRejectedValueOnce(httpError(412));
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(write).toHaveBeenCalledExactlyOnceWith(RECOVERY, expect.any(Uint8Array), "text/turtle", {
      ifMatch: tag,
    });
    expect(pod.text(first)).toContain("fixtureRepeatedLine");
  });

  it("does not let an append mask a changed source, rewritten sibling or deletion", async () => {
    const pod = await withAdditions();
    const sibling = `${CHAT}m-b.ttl`;
    const modified = fork(pod);
    modified.set(first, `${pod.text(first)}\n# different bytes\n`);
    await refused(modified, "unconverged");
    const edited = fork(pod);
    await swapLiteral(edited, sibling, "[REDACTED]", "changed after repair");
    await refused(edited, "unconverged");
    pod.resources.delete(sibling);
    await refused(pod, "unconverged");
  });

  it("checks new validators and membership before any writes during replan", async () => {
    const pod = await withAdditions();
    const read = pod.read.bind(pod);
    pod.read = async (url) =>
      url === first ? { ...(await read(url)), etag: 'W/"weak"' } : read(url);
    await refused(pod, "missing-etag");
    pod.read = read;
    const record = JSON.parse(
      readRecoveryValue(
        RECOVERY,
        await parseRdf(pod.text(RECOVERY), "text/turtle", { baseIRI: RECOVERY }),
      ),
    );
    for (const invalid of [null, [], "", "a", "x".repeat(16), "a".repeat(16)]) {
      record[4] = invalid;
      pod.set(RECOVERY, await recoveryTurtle(RECOVERY, JSON.stringify(record)));
      await refused(pod, "unconverged");
    }
  });

  it("refuses stale inputs even when the altered field looks clean", async () => {
    const pod = await interrupted();
    pod.set(first, pod.text(first).replace("sk-fixtureRepeatedLine", "unrelated text"));
    await refused(pod, "unconverged");
  });

  it("will not accept a plan after losing owner-only access", async () => {
    const pod = await interrupted();
    const chat: ChatPodPort = pod;
    chat.verifyOwnerOnly = async (url) => url !== RECOVERY;
    await refused(pod, "unconverged");
  });

  it("refuses a malformed, oversized or unreadable record instead of recomputing on a partial state", async () => {
    const pod = await interrupted();
    const real = pod.text(RECOVERY);
    for (const text of [
      "invalid Turtle {",
      real.replace(/archive-redaction-v\d+/, "invalid"),
      " ".repeat(256 * 1024 + 1),
    ]) {
      pod.set(RECOVERY, text);
      await refused(pod, "unconverged");
    }
    pod.set(RECOVERY, real);
    const read = pod.read.bind(pod);
    pod.read = async (url) => {
      if (url === RECOVERY) throw Object.assign(new Error("fixture secret"), { status: 403 });
      return read(url);
    };
    await refused(pod, "unreadable");
  });

  it("rejects malformed edits, including edits for a step that already landed", async () => {
    const pod = await interrupted();
    const record = readRecoveryValue(
      RECOVERY,
      await parseRdf(pod.text(RECOVERY), "text/turtle", { baseIRI: RECOVERY }),
    );
    for (const invalid of [[-99], [4], [0, 4, 2, 3], ["fixture"], [0, 1.5]]) {
      const changed = JSON.parse(record);
      changed[3][0][1] = invalid;
      pod.set(RECOVERY, await recoveryTurtle(RECOVERY, JSON.stringify(changed)));
      await refused(pod, "unconverged");
    }
  });

  it("verifies a newly written recovery ACL before storing the program", async () => {
    const pod = await cycle();
    pod.operations = 0;
    pod.after = (operation) => {
      if (operation === 0) pod.set(`${RECOVERY}.acl`, pod.text(`${first}.acl`));
    };
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(pod.operations).toBe(1);
    expect(pod.resources.has(RECOVERY)).toBe(false);
    expect(pod.text(first)).toContain("fixtureRepeatedLine");
  });

  it("does not overwrite a racing ACL or retry without the precondition", async () => {
    const pod = await cycle();
    const acl = `${RECOVERY}.acl`;
    const other = pod.text(`${first}.acl`);
    const put = pod.write.bind(pod);
    pod.write = async (...args) => {
      if (args[0] === acl) pod.set(acl, other);
      return put(...args);
    };
    pod.operations = 0;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 1,
      messagesRewritten: 0,
    });
    expect(pod.operations).toBe(1);
    expect(pod.text(acl)).toBe(other);
    expect(pod.resources.has(RECOVERY)).toBe(false);
  });

  it("delegates conditions to adapters that require control of ACL writes", async () => {
    const pod = await cycle();
    pod.supportsConditionalAclCreate = false;
    const write = vi.spyOn(pod, "write");
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({ failed: 0 });
    expect(write.mock.calls[0]?.[3]).toEqual({});
  });

  it("recovers even when the listing omits the private record", async () => {
    const pod = await interrupted();
    const list = pod.list.bind(pod);
    pod.list = async (url) => (await list(url)).filter((child) => child.url !== RECOVERY);
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject({
      failed: 0,
      messagesRewritten: 1,
    });
    expect(pod.text(first)).toContain("password=[REDACTED]");
    expect(pod.text(RECOVERY)).toContain("archive-redaction-v1 complete");
  });

  it("detects newly unreadable metadata on the final read, even if it was absent at first", async () => {
    const pod = await cycle();
    pod.resources.delete(meta);
    pod.operations = 0;
    pod.after = (operation) => {
      if (operation === 3) pod.set(meta, "invalid Turtle {");
    };
    const report = await new ChatWriter(pod).migrateRedaction();
    expect(report).toMatchObject({ failed: 1, messagesRewritten: 2 });
    expect(pod.text(RECOVERY)).not.toContain("complete");
  });

  it("can retry a lost response after each successful write, move and deletion", async () => {
    const source = await seed("title ghp_fixtureTitle end.", [
      { role: "user", text: "abc123def456 first use sk-fixtureToken", createdAt: DAY1 },
      { role: "user", text: "abc123def456 second use sk-fixtureToken", createdAt: DAY1 },
      { role: "user", text: "after ghp_fixtureEndToken end.", createdAt: DAY2 },
    ]);
    const complete = fork(source);
    expect(await new ChatWriter(complete).migrateRedaction()).toMatchObject({
      titles: 1,
      messagesReplaced: 3,
      failed: 0,
      conflicts: 0,
    });
    expect(complete.operations).toBe(13); // 3 ACL/copy/delete sequences, title, record ACL/create/clear.
    for (let k = 0; k < complete.operations; k++) {
      const pod = fork(source);
      const put = pod.write.bind(pod);
      const remove = pod.delete.bind(pod);
      const lost = () => {
        if (pod.operations === k + 1) throw new Error("fixture response unavailable");
      };
      pod.write = async (...args) => {
        const result = await put(...args);
        lost();
        return result;
      };
      pod.delete = async (...args) => {
        await remove(...args);
        lost();
      };
      const report = await new ChatWriter(pod).migrateRedaction();
      expect(report.failed, `lost acknowledgement ${k}`).toBe(1);
      expect(pod.operations).toBe(k + 1);
      const retry = await new ChatWriter(pod).migrateRedaction();
      expect(retry).toMatchObject({ failed: 0, conflicts: 0 });
      equalResources(pod, complete);
    }
  });

  it("keeps the pending record on cleanup conflict and retries without rewriting messages", async () => {
    const pod = await interrupted();
    const write = pod.write.bind(pod);
    pod.write = async (url, ...args) => {
      if (url === RECOVERY) throw httpError(412);
      return write(url, ...args);
    };
    const report = await new ChatWriter(pod).migrateRedaction();
    expect(report).toMatchObject({ failed: 1, messagesRewritten: 1 });
    expect(pod.text(RECOVERY)).not.toContain("complete");
    pod.write = write;
    pod.operations = 0;
    expect(await new ChatWriter(pod).migrateRedaction()).toMatchObject(CLEAN);
    expect(pod.operations).toBe(1);
    expect(pod.text(RECOVERY)).toContain("complete");
  });

  it("writes the record owner-only first, conditionally clears and reuses it", async () => {
    const pod = await cycle();
    const writes: [string, { ifMatch?: string; ifNoneMatch?: "*" }][] = [];
    const write = pod.write.bind(pod);
    pod.write = async (url, body, type, cond) => {
      writes.push([url, cond]);
      return write(url, body, type, cond);
    };
    const source = fork(pod);
    const writer = new ChatWriter(pod);
    expect(await writer.migrateRedaction()).toMatchObject({ failed: 0, messagesRewritten: 2 });
    expect(writes[0]).toEqual([`${RECOVERY}.acl`, { ifNoneMatch: "*" }]);
    expect(pod.text(`${RECOVERY}.acl`)).toContain(OWNER);
    expect(writes[1]).toEqual([RECOVERY, { ifNoneMatch: "*" }]);
    expect(writes.at(-1)).toEqual([RECOVERY, { ifMatch: expect.stringMatching(/^"/) }]);
    expect(pod.text(RECOVERY)).toContain("archive-redaction-v1 complete");
    const clean = fork(pod);
    writes.length = 0;
    for (const [url, r] of source.resources) pod.resources.set(url, r);
    expect(await writer.migrateRedaction()).toMatchObject({ failed: 0, messagesRewritten: 2 });
    expect(writes[0]).toEqual([RECOVERY, { ifMatch: expect.stringMatching(/^"/) }]);
    expect(pod.resources).toEqual(clean.resources);
  });
});
