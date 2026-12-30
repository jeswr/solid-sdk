// AUTHORED-BY Codex GPT-6
/**
 * Phase-2 review items 1 and 2: provider transmission is an effect boundary.
 *  1. Authorisation and expiry are re-decided when the message is actually transmitted
 *     (revocation while queued, after restart; expiry; approvals), not taken from the
 *     signature on an old artefact.
 *  2. Provider sends have durable per-message records: a repeat transmits nothing, an
 *     uncertain send is never retried blindly, and a crash after provider acceptance is
 *     reconciled by the stable Message-ID.
 * All transports are local injected fakes; nothing is sent anywhere.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectBus } from "./bindings/direct.js";
import { emailDigest, emailMessageIdFor } from "./bindings/email.js";
import {
  createGmailRestTransport,
  GmailProviderAdapter,
  type GmailSearchResult,
  type GmailTransport,
  ProviderRejectedError,
} from "./bindings/gmail.js";
import { buildMeetingTerms, MEETING_MODEL, SCHEDULE_OP } from "./domains/scheduling.js";
import { CONFIG_ED25519 } from "./profile/configurations.js";
import type { OutboundMessage } from "./runtime/agent.js";
import { type TransmissionIo, wireDigest } from "./runtime/transmission.js";
import {
  ALICE,
  BOB,
  fixedClock,
  londonCalendar,
  newYorkCalendar,
  type PersonalAgent,
  provisionPair,
  startAgent,
} from "./scenarios/personal.js";
import { type ProcessedOutbound, prepareOutbound, ThreadStore } from "./service.js";
import { FileStateStore, type RuntimeState, type StateStore } from "./store/state.js";

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** A fake mailbox: records accepted messages; configurable failure modes. */
function mailbox() {
  const accepted: Array<{ id: string; messageId: string; raw: string }> = [];
  let mode: "ok" | "lose-response" | "fail-before" | "reject" = "ok";
  let lookupMode: "real" | "unknown" | "absent" = "real";
  let sends = 0;
  let onAccept: (() => void) | undefined;
  const transport: GmailTransport = {
    send: async ({ raw }) => {
      sends++;
      if (mode === "fail-before") throw new Error("connection refused");
      if (mode === "reject") throw new ProviderRejectedError("HTTP 400");
      const text = Buffer.from(raw, "base64url").toString("utf8");
      const messageId = /^Message-ID: (.+)\r$/m.exec(text)?.[1] ?? "";
      const id = `g${accepted.length + 1}`;
      accepted.push({ id, messageId, raw: text });
      onAccept?.();
      if (mode === "lose-response") throw new Error("socket closed before response");
      return { id };
    },
    getRaw: async (id) => {
      const m = accepted.find((a) => a.id === id);
      if (!m) throw new Error("HTTP 404");
      return { id, raw: Buffer.from(m.raw, "utf8").toString("base64url") };
    },
    findByMessageId: async (rfc822): Promise<GmailSearchResult> => {
      if (lookupMode === "unknown") return { outcome: "unknown", detail: "search unavailable" };
      if (lookupMode === "absent") return { outcome: "candidates", ids: [] };
      return {
        outcome: "candidates",
        ids: accepted.filter((m) => m.messageId === rfc822).map((m) => m.id),
      };
    },
  };
  return {
    transport,
    accepted,
    sends: () => sends,
    set: (m: typeof mode) => {
      mode = m;
    },
    lookup: (m: typeof lookupMode) => {
      lookupMode = m;
    },
    onAccept: (f: () => void) => {
      onAccept = f;
    },
  };
}

/** A file store whose writes can be made to fail, simulating process death mid-effect. */
class DyingStore implements StateStore {
  dead = false;
  constructor(readonly inner: FileStateStore) {}
  load(): RuntimeState {
    return this.inner.load();
  }
  save(state: RuntimeState): void {
    if (this.dead) throw new Error("process died");
    this.inner.save(state);
  }
  close(): void {
    this.inner.close();
  }
}

async function world(opts: { dir?: boolean } = {}) {
  const clock = fixedClock();
  const dir = opts.dir ? mkdtempSync(join(tmpdir(), "awp-tx-")) : undefined;
  if (dir) dirs.push(dir);
  const { alice: pa, bob: pb } = await provisionPair({ now: clock.now, ...(dir ? { dir } : {}) });
  const open = async (store?: StateStore, provisioned = pa) =>
    startAgent(provisioned, londonCalendar(), {
      now: clock.now,
      accepted: [CONFIG_ED25519],
      ...(dir ? { dir } : {}),
      ...(store ? { store } : {}),
      runtime: { effectTimeoutMs: 200 },
    });
  const alice = await open();
  const bob = await startAgent(pb, newYorkCalendar(), {
    now: clock.now,
    accepted: [CONFIG_ED25519],
    ...(dir ? { dir } : {}),
  });
  return { clock, dir, alice, bob, open, pa };
}

/** Drive normal discovery until Alice emits her `propose`; stop it in transit. */
async function alicePropose(alice: PersonalAgent, bob: PersonalAgent, now: Date) {
  const start = await alice.runtime.startNegotiation({
    peer: { actor: BOB.actor, party: BOB.party },
    operation: SCHEDULE_OP,
    terms: buildMeetingTerms({
      calendar: alice.calendar,
      title: "catch-up",
      durationMinutes: 30,
      window: { start: "2026-10-20T13:00:00Z", end: "2026-10-20T17:00:00Z" },
      now: now.toISOString(),
    }) as never,
    models: [MEETING_MODEL],
  });
  let propose: OutboundMessage | undefined;
  await new DirectBus()
    .register(alice.runtime, bob.runtime)
    .send(alice.runtime, start)
    .run(({ from, out }) => {
      if (from === alice.runtime && out.kind === "propose") {
        propose = out;
        return "drop";
      }
      return undefined;
    });
  if (!propose) throw new Error("no propose emitted");
  return { propose, describe: start.outbound[0] as OutboundMessage };
}

async function item(alice: PersonalAgent, out: OutboundMessage, now: Date) {
  const [i] = await prepareOutbound(
    alice.runtime,
    [out],
    { selfAddress: ALICE.email },
    new ThreadStore(),
    now,
  );
  return i as ProcessedOutbound;
}

function adapter(alice: PersonalAgent, transport: GmailTransport, dryRun = false) {
  return new GmailProviderAdapter(transport, {
    allowedRecipients: [BOB.email as string],
    sourceAccount: ALICE.email as string,
    verifier: alice.runtime.outboundVerifier(),
    dryRun,
  });
}

describe("review item 1 — authorisation and expiry are re-decided at transmission", () => {
  it("reports an unexpected waiting transmission as unsent without retrying", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const reviewed = await item(alice, propose, clock.now());
    const mb = mailbox();
    const send = vi.spyOn(alice.runtime, "transmit").mockResolvedValueOnce({
      status: "waiting",
      reason: "pending-agreement",
      detail: "Unresolved agreement.",
    });
    try {
      expect(await adapter(alice, mb.transport).sendReviewed(reviewed)).toEqual({
        status: "not-sent",
        reason: "Unresolved agreement.",
      });
      expect(send).toHaveBeenCalledOnce();
      expect(mb.sends()).toBe(0);
    } finally {
      send.mockRestore();
    }
  });

  it("refuses an agent whose agreement rules send a message twice", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const mb = mailbox();
    const gmail = new GmailProviderAdapter(mb.transport, {
      allowedRecipients: [BOB.email as string],
      sourceAccount: ALICE.email as string,
      verifier: { ...alice.runtime.outboundVerifier(), holdsForAgreement: true },
      dryRun: false,
    });
    expect(await gmail.sendReviewed(await item(alice, propose, clock.now()))).toMatchObject({
      status: "refused",
      reason: expect.stringContaining("signed-offer-acceptance"),
    });
    expect(mb.sends()).toBe(0);
  });

  it("reproduction: a propose prepared before revocation is not transmitted after it", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const mb = mailbox();
    // Dry run before revocation: would be allowed.
    const dry = new GmailProviderAdapter(mb.transport, {
      allowedRecipients: [BOB.email as string],
      sourceAccount: ALICE.email as string,
      verifier: alice.runtime.outboundVerifier(),
    });
    expect((await dry.sendReviewed(i)).status).toBe("dry-run");
    await alice.runtime.revokeMandate();
    const r = await adapter(alice, mb.transport).sendReviewed(i);
    expect(r.status).toBe("refused");
    expect((r as { reason: string }).reason).toMatch(/^not-authorised: .*mandate-withdrawn/);
    // Two days later: still refused (now also expired) — and nothing ever reached the provider.
    clock.advance(2 * 86_400_000);
    const later = await adapter(alice, mb.transport).sendReviewed(i);
    expect(later.status).toBe("refused");
    expect(mb.sends()).toBe(0);
    const types = alice.ledger.entries().map((e) => e.record.type);
    expect(types).toContain("transmission-refused");
  });

  it("an unrevoked message expires in the queue", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const mb = mailbox();
    clock.advance(2 * 86_400_000);
    const r = await adapter(alice, mb.transport).sendReviewed(i);
    expect(r).toMatchObject({ status: "refused" });
    expect((r as { reason: string }).reason).toMatch(/^expired: /);
    expect(mb.sends()).toBe(0);
  });

  it("revocation while queued survives a restart; the gate reads the persisted state", async () => {
    const { alice, bob, clock, open } = await world({ dir: true });
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    await alice.runtime.revokeMandate();
    alice.runtime.close();
    const reopened = await open();
    const mb = mailbox();
    const r = await adapter(reopened, mb.transport).sendReviewed(i);
    expect((r as { reason: string }).reason).toMatch(/^not-authorised: /);
    expect(mb.sends()).toBe(0);
    reopened.runtime.close();
  });

  it("metadata-only messages follow the declared rule: authentic and unexpired, no mandate re-check", async () => {
    const { alice, bob, clock } = await world();
    const { describe: d } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, d, clock.now());
    await alice.runtime.revokeMandate();
    const mb = mailbox();
    expect((await adapter(alice, mb.transport).sendReviewed(i)).status).toBe("sent");
    // A message not in this runtime's outbox (another state for the same keys) is refused.
    const { alice: other } = await world();
    const r = await adapter(other, mb.transport).sendReviewed(i);
    expect((r as { reason: string }).reason).toMatch(/not signed by this agent|unknown-message/);
  });

  it("a Message-ID not derived from the signed message id is refused", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const email = i.email as NonNullable<ProcessedOutbound["email"]>;
    const raw = email.raw.replace(
      /^Message-ID: .+\r$/m,
      "Message-ID: <forged@awp-pilot.invalid>\r",
    );
    const forged: ProcessedOutbound = {
      ...i,
      email: {
        ...email,
        raw,
        gmailSend: { ...email.gmailSend, raw: Buffer.from(raw, "utf8").toString("base64url") },
      },
    };
    const mb = mailbox();
    const r = await adapter(alice, mb.transport).sendReviewed(forged);
    expect((r as { reason: string }).reason).toMatch(/Message-ID is not the one derived/);
    expect(i.email?.raw).toContain(`Message-ID: ${emailMessageIdFor(propose.id)}`);
  });
});

describe("review item 2 — durable provider-send records", () => {
  it("starts a new attempt with newly reviewed MIME after a definitive Gmail refusal", async () => {
    const { alice, bob, clock, open, pa } = await world({ dir: true });
    const { propose } = await alicePropose(alice, bob, clock.now());
    const original = await item(alice, propose, clock.now());
    const mb = mailbox();
    mb.set("reject");
    expect(await adapter(alice, mb.transport).sendReviewed(original)).toEqual({
      status: "not-sent",
      reason: "HTTP 400",
    });
    expect(mb.sends()).toBe(1);
    alice.runtime.close();

    const descriptionUrl = "https://fictional.example/alice/new-description";
    const restarted = await open(undefined, {
      ...pa,
      identity: { ...pa.identity, descriptionUrl },
    });
    const revised = await item(restarted, propose, clock.now());
    const raw = revised.email?.raw;
    if (!raw) throw new Error("No revised email");
    expect(raw).toContain(`Agent-Description: ${descriptionUrl}\r\n`);
    const gmail = adapter(restarted, mb.transport);
    const dryRun = adapter(restarted, mb.transport, true);
    for (const binding of [dryRun, gmail]) {
      expect(await binding.sendReviewed(original)).toMatchObject({
        status: "refused",
        reason: expect.stringContaining("Agent-Description differs"),
      });
    }
    expect(await dryRun.sendReviewed(revised)).toMatchObject({ status: "dry-run" });
    expect(restarted.runtime.transmissions()).toMatchObject([{ status: "not-sent", attempts: 1 }]);
    expect(mb.sends()).toBe(1);

    mb.set("ok");
    mb.onAccept(() => {
      expect(restarted.runtime.transmissions()).toMatchObject([
        { status: "attempting", attempts: 2, mimeDigest: emailDigest(raw) },
      ]);
    });
    expect(await gmail.sendReviewed(revised)).toEqual({
      status: "sent",
      providerId: "g1",
      reconciled: false,
    });
    expect(mb.accepted).toMatchObject([{ raw }]);
    expect(mb.sends()).toBe(2);
    restarted.runtime.close();
  });

  it("a repeated send of a sent message transmits nothing", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const mb = mailbox();
    const a = adapter(alice, mb.transport);
    expect(await a.sendReviewed(i)).toEqual({
      status: "sent",
      providerId: "g1",
      reconciled: false,
    });
    expect(await a.sendReviewed(i)).toEqual({ status: "duplicate", providerId: "g1" });
    expect(mb.sends()).toBe(1);
    expect(alice.runtime.transmissions()).toMatchObject([
      {
        messageId: propose.id,
        status: "sent",
        attempts: 1,
        externalId: emailMessageIdFor(propose.id),
      },
    ]);
  });

  it("an uncertain send is not retried blindly; a lookup resolves it", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const mb = mailbox();
    const a = adapter(alice, mb.transport);
    mb.set("lose-response");
    expect((await a.sendReviewed(i)).status).toBe("uncertain");
    // Lookup unavailable: stays uncertain, provider NOT called again.
    mb.set("ok");
    mb.lookup("unknown");
    expect((await a.sendReviewed(i)).status).toBe("uncertain");
    expect(mb.sends()).toBe(1);
    // Lookup finds it by Message-ID: sent, reconciled, still one provider message.
    mb.lookup("real");
    expect(await a.sendReviewed(i)).toEqual({ status: "sent", providerId: "g1", reconciled: true });
    expect(mb.accepted).toHaveLength(1);
    expect(mb.sends()).toBe(1);
  });

  it.each([
    "header",
    "footer",
  ] as const)("refuses a replacement review with a different %s after restart", async (part) => {
    const { alice, bob, clock, open } = await world({ dir: true });
    const { propose } = await alicePropose(alice, bob, clock.now());
    const reviewed = await item(alice, propose, clock.now());
    if (!reviewed.email) throw new Error("No reviewed email");
    const original = reviewed.email.raw;
    const replacement =
      part === "header"
        ? original.replace(/^Subject: .*\r$/m, "Subject: A different review\r")
        : historicalEmail(original);
    expect(replacement).not.toBe(original);
    const mb = mailbox();
    mb.set("lose-response");
    expect((await adapter(alice, mb.transport).sendReviewed(reviewed)).status).toBe("uncertain");
    alice.runtime.close();
    const restarted = await open();
    const gmail = adapter(restarted, mb.transport);
    const copy = mb.accepted[0];
    if (!copy) throw new Error("Provider did not record the original send");
    copy.raw = replacement;
    const revised = {
      ...reviewed,
      email: {
        ...reviewed.email,
        raw: replacement,
        gmailSend: { raw: Buffer.from(replacement).toString("base64url") },
      },
    };
    expect(await gmail.sendReviewed(revised)).toMatchObject({
      status: "refused",
      reason: expect.stringContaining("different payload"),
    });
    expect(restarted.runtime.transmissions()).toMatchObject([
      { status: "uncertain", mimeDigest: emailDigest(original) },
    ]);
    copy.raw = original;
    expect(await gmail.sendReviewed(reviewed)).toEqual({
      status: "sent",
      providerId: "g1",
      reconciled: true,
    });
    expect(mb.sends()).toBe(1);
    restarted.runtime.close();
  });

  it.each([
    { label: "with a footer", historical: false },
    { label: "before the footer existed", historical: true },
  ])("reconciles a headerless email reviewed $label", async ({ historical }) => {
    const { alice, bob, clock, open } = await world({ dir: true });
    const { propose } = await alicePropose(alice, bob, clock.now());
    const reviewed = await item(alice, propose, clock.now());
    if (!reviewed.email) throw new Error("No reviewed email");
    const headerless = reviewed.email.raw.replace(/^Agent-Description: [^\r\n]+\r\n/im, "");
    const raw = historical ? historicalEmail(headerless) : headerless;
    const legacy = {
      ...reviewed,
      email: { ...reviewed.email, raw, gmailSend: { raw: Buffer.from(raw).toString("base64url") } },
    };
    const mb = mailbox();
    const verifier = alice.runtime.outboundVerifier();
    const gmail = (runtime: PersonalAgent["runtime"], agentDescription?: string) =>
      new GmailProviderAdapter(mb.transport, {
        allowedRecipients: [BOB.email as string],
        sourceAccount: ALICE.email as string,
        verifier: {
          ...runtime.outboundVerifier(),
          emailDescriptionAddress: () => agentDescription,
        },
        dryRun: false,
      });
    const url = "https://descriptions.example/alice/v2";
    expect(await gmail(alice.runtime, url).sendReviewed(legacy)).toMatchObject({
      status: "refused",
      reason: expect.stringContaining("Agent-Description differs"),
    });
    expect(alice.runtime.transmissions()).toEqual([]);
    mb.set("lose-response");
    const attempt = await verifier.transmit(
      {
        messageId: propose.id,
        binding: "gmail-api",
        externalId: emailMessageIdFor(propose.id),
        wireDigest: wireDigest(propose.wire),
      },
      {
        send: async () => {
          const accepted = await mb.transport.send(legacy.email.gmailSend);
          return { outcome: "accepted", providerRef: accepted.id };
        },
      },
    );
    expect(attempt).toMatchObject({ status: "uncertain" });
    alice.runtime.close();
    const restarted = await open();
    const current = gmail(restarted.runtime, url);
    expect(restarted.runtime.transmissions()[0]).not.toHaveProperty("mimeDigest");
    const copy = mb.accepted[0];
    if (!copy) throw new Error("Provider did not record the original send");
    expect(copy.raw).toBe(raw);
    copy.raw = `Agent-Description: ${url}\r\n${raw}`;
    expect(await current.sendReviewed(legacy)).toMatchObject({ status: "uncertain" });
    if (historical) {
      copy.raw = headerless;
      expect(await current.sendReviewed(legacy)).toMatchObject({ status: "uncertain" });
    }
    copy.raw = raw;
    expect(await current.sendReviewed(legacy)).toEqual({
      status: "sent",
      providerId: "g1",
      reconciled: true,
    });
    expect(mb.sends()).toBe(1);
    expect(restarted.runtime.transmissions()[0]).not.toHaveProperty("mimeDigest");
    restarted.runtime.close();
  });

  it("process death after provider acceptance is reconciled after restart without a duplicate", async () => {
    const { alice: first, bob, clock, open, dir } = await world({ dir: true });
    const { propose } = await alicePropose(first, bob, clock.now());
    const i = await item(first, propose, clock.now());
    first.runtime.close();
    const dying = new DyingStore(new FileStateStore(join(dir as string, "alice-state.json")));
    const alice = await open(dying);
    const mb = mailbox();
    mb.onAccept(() => {
      dying.dead = true; // the process dies right after the provider accepted
    });
    await expect(adapter(alice, mb.transport).sendReviewed(i)).rejects.toThrow(/process died/);
    dying.inner.close();
    expect(mb.accepted).toHaveLength(1);
    // Restart: the durable record says `attempting`; reconcile by Message-ID, never resend.
    const restarted = await open();
    expect(restarted.runtime.transmissions()[0]).toMatchObject({
      status: "attempting",
      attempts: 1,
    });
    const r = await adapter(restarted, mb.transport).sendReviewed(i);
    expect(r).toEqual({ status: "sent", providerId: "g1", reconciled: true });
    expect(mb.sends()).toBe(1);
    restarted.runtime.close();
  });

  it("a Gmail search miss never permits another send; a definitive 400 is not-sent", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const mb = mailbox();
    const a = adapter(alice, mb.transport);
    mb.set("fail-before");
    expect((await a.sendReviewed(i)).status).toBe("uncertain");
    mb.lookup("absent");
    mb.set("ok");
    for (let n = 0; n < 3; n++) {
      const r = await a.sendReviewed(i);
      expect(r.status).toBe("uncertain");
      expect((r as { reason: string }).reason).toMatch(/search miss does not show/);
    }
    expect(mb.sends()).toBe(1);
    mb.set("reject");
    const { propose: p2 } = await alicePropose(alice, bob, clock.now());
    const r2 = await a.sendReviewed(await item(alice, p2, clock.now()));
    expect(r2).toEqual({ status: "not-sent", reason: "HTTP 400" });
  });
});

function historicalEmail(raw: string): string {
  return raw
    .replace(/^Agent-Description: [^\r\n]+\r\n/im, "")
    .replace(
      /(Content-Type: text\/(?:plain|html); charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n)([A-Za-z0-9+/=\r\n]+?)(?=\r\n--)/g,
      (_, head: string, body: string) => {
        const text = Buffer.from(body, "base64").toString("utf8");
        const oldRendering = text.replace(/\n\nSent by [\s\S]+$|<p>Sent by [\s\S]+?<\/p>/, "");
        expect(oldRendering).not.toBe(text);
        return head + Buffer.from(oldRendering).toString("base64");
      },
    );
}

/** A deferred value, resolved by the test. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

type FetchInit = { method: string; headers: Record<string, string>; body?: string };
type FetchResult = { ok: boolean; status: number; json(): Promise<unknown> };

/**
 * An injected REST provider behind `createGmailRestTransport`: the send is ACCEPTED (stored)
 * but its HTTP response is held back past the effect timeout; list/get answers are scripted.
 */
function slowRestProvider() {
  const stored = new Map<string, string>();
  const response = deferred<FetchResult>();
  let sends = 0;
  let listBody: unknown = {};
  let listStatus = 200;
  let copyEdit: (raw: string) => string = (raw) => raw;
  const json = (status: number, body: unknown): FetchResult => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  });
  const authorizedFetch = async (url: string, init: FetchInit): Promise<FetchResult> => {
    const u = new URL(url);
    if (init.method === "POST" && u.pathname.endsWith("/messages/send")) {
      sends++;
      const { raw } = JSON.parse(init.body as string) as { raw: string };
      stored.set("m1", Buffer.from(raw, "base64url").toString("utf8"));
      return response.promise; // accepted, but the response arrives late (or never)
    }
    if (init.method === "GET" && u.pathname.endsWith("/messages"))
      return json(listStatus, listBody);
    const id = /\/messages\/([A-Za-z0-9]+)$/.exec(u.pathname)?.[1] as string;
    const copy = stored.get(id);
    if (!copy) return json(404, { error: { code: 404 } });
    return json(200, {
      id,
      threadId: "t1",
      raw: Buffer.from(copyEdit(copy), "utf8").toString("base64url"),
    });
  };
  return {
    transport: createGmailRestTransport({ authorizedFetch }),
    sends: () => sends,
    list: (body: unknown, status = 200) => {
      listBody = body;
      listStatus = status;
    },
    editCopy: (f: (raw: string) => string) => {
      copyEdit = f;
    },
    respondLate: () => response.resolve(json(200, { id: "m1", threadId: "t1" })),
  };
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("phase-3 review — recovery never infers absence from a Gmail search", () => {
  /** List bodies that must never be read as "nothing was sent". */
  const inconclusive: Array<[string, unknown, number?]> = [
    ["empty object", {}],
    ["empty messages", { messages: [], resultSizeEstimate: 0 }],
    ["estimate only", { resultSizeEstimate: 0 }],
    ["messages not a list", { messages: "none" }],
    ["entry without id", { messages: [{ threadId: "t1" }] }],
    ["null entry", { messages: [null] }],
    ["unexpected member", { messages: [], error: "partial" }],
    ["malformed page token", { messages: [], nextPageToken: 7 }],
    ["null body", null],
    ["array body", []],
    ["server error", { error: { code: 500 } }, 500],
    ["only an unrelated id", { messages: [{ id: "m9", threadId: "t9" }] }],
  ];

  it("an accepted send whose response times out stays uncertain across retries and a restart; one send", async () => {
    const { alice: first, bob, clock, open } = await world({ dir: true });
    const { propose } = await alicePropose(first, bob, clock.now());
    const i = await item(first, propose, clock.now());
    const p = slowRestProvider();
    expect((await adapter(first, p.transport).sendReviewed(i)).status).toBe("uncertain");
    expect(p.sends()).toBe(1);
    for (const [label, body, status] of inconclusive) {
      p.list(body, status);
      const r = await adapter(first, p.transport).sendReviewed(i);
      expect(r.status, label).toBe("uncertain");
    }
    first.runtime.close();
    // Restart: the persisted record is unresolved; the old request is still pending.
    const restarted = await open();
    expect(restarted.runtime.transmissions()[0]?.status).toBe("uncertain");
    for (const [label, body, status] of inconclusive) {
      p.list(body, status);
      const r = await adapter(restarted, p.transport).sendReviewed(i);
      expect(r.status, `${label} after restart`).toBe("uncertain");
    }
    // The old process's response finally arrives: the closed runtime writes nothing.
    p.respondLate();
    await wait(20);
    expect(restarted.runtime.transmissions()[0]?.status).toBe("uncertain");
    expect(p.sends()).toBe(1);
    restarted.runtime.close();
  });

  it("a candidate is evidence only if its stored copy is the exact signed message to the pinned recipient", async () => {
    const { alice, bob, clock } = await world();
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const p = slowRestProvider();
    const a = adapter(alice, p.transport);
    expect((await a.sendReviewed(i)).status).toBe("uncertain");
    p.list({ messages: [{ id: "m1", threadId: "t1" }], resultSizeEstimate: 1 });
    const tampered: Array<[string, (raw: string) => string]> = [
      ["other recipient", (r) => r.replace(/^To: .+\r$/m, "To: mallory@example.org\r")],
      ["added Cc", (r) => r.replace(/^To: (.+)\r$/m, "To: $1\r\nCc: mallory@example.org\r")],
      ["other sender", (r) => r.replace(/^From: .+\r$/m, "From: mallory@example.org\r")],
      ["other Message-ID", (r) => r.replace(/^Message-ID: .+\r$/m, "Message-ID: <x@y.invalid>\r")],
      ["altered subject", (r) => r.replace(/^Subject: (.+)\r$/m, "Subject: $1!\r")],
      [
        "altered text part",
        (r) =>
          r.replace(
            /(Content-Transfer-Encoding: base64\r\n\r\n)[A-Za-z0-9+/=]+/,
            `$1${Buffer.from("Different text").toString("base64")}`,
          ),
      ],
      ["not MIME", () => "garbage"],
    ];
    for (const [label, edit] of tampered) {
      p.editCopy(edit);
      const r = await a.sendReviewed(i);
      expect(r.status, label).toBe("uncertain");
      expect((r as { reason: string }).reason, label).toMatch(/no verified provider copy/);
    }
    // The verified copy (a provider may add headers) reconciles without another send.
    p.editCopy((r) => `X-Provider-Trace: synthetic\r\n${r}`);
    expect(await a.sendReviewed(i)).toEqual({ status: "sent", providerId: "m1", reconciled: true });
    expect(await a.sendReviewed(i)).toEqual({ status: "duplicate", providerId: "m1" });
    expect(p.sends()).toBe(1);
  });
});

describe("phase-3 review — the generic transmission contract", () => {
  async function gate(opts: { dir?: boolean } = {}) {
    const { alice, bob, clock, open } = await world(opts);
    const { propose } = await alicePropose(alice, bob, clock.now());
    const i = await item(alice, propose, clock.now());
    const checked = await adapter(alice, mailbox().transport).revalidate(i);
    if (!checked.ok) throw new Error(checked.reason);
    let sends = 0;
    const transmit = (io: {
      send?: () => Promise<unknown>;
      lookup?: () => Promise<unknown>;
      finalAbsence?: true;
      idempotentResend?: true;
      maxAttempts?: number;
    }) =>
      alice.runtime.transmit(checked.request, {
        ...io,
        send: async () => {
          sends++;
          return (io.send ?? (async () => ({ outcome: "accepted", providerRef: "p1" })))();
        },
      } as TransmissionIo);
    const check = (maxAttempts?: number) =>
      alice.runtime.checkTransmission(checked.request, maxAttempts);
    return { alice, transmit, check, sends: () => sends, open };
  }
  const fail = async () => {
    throw new Error("connection reset");
  };
  const absent = async () => ({ outcome: "absent" });

  it("keeps a definitive rejection when an overlapping provider lookup comes back unknown", async () => {
    const g = await gate();
    const sending = deferred<void>();
    const response = deferred<unknown>();
    const first = g.transmit({
      send: () => {
        sending.resolve(undefined);
        return response.promise;
      },
    });
    await sending.promise;
    const lookingUp = deferred<void>();
    const search = deferred<unknown>();
    const second = g.transmit({
      lookup: () => {
        lookingUp.resolve(undefined);
        return search.promise;
      },
    });
    await lookingUp.promise;
    response.resolve({ outcome: "rejected", detail: "HTTP 400" });
    expect(await first).toMatchObject({ status: "not-sent" });
    search.resolve({ outcome: "unknown", detail: "search unavailable" });
    expect(await second).toMatchObject({ status: "not-sent" });
    expect(g.alice.runtime.transmissions()).toMatchObject([{ status: "not-sent", attempts: 1 }]);
    expect(g.sends()).toBe(1);
  });

  it("does not report a newer attempt's provider reference to an overlapping lookup (sst-ans.22)", async () => {
    const g = await gate();
    const sending = deferred<void>();
    const response = deferred<unknown>();
    const first = g.transmit({
      send: () => {
        sending.resolve(undefined);
        return response.promise;
      },
    });
    await sending.promise;
    const lookingUp = deferred<void>();
    const search = deferred<unknown>();
    const second = g.transmit({
      lookup: () => {
        lookingUp.resolve(undefined);
        return search.promise;
      },
    });
    await lookingUp.promise;
    response.resolve({ outcome: "rejected", detail: "HTTP 400" });
    expect(await first).toMatchObject({ status: "not-sent" });
    expect(await g.transmit({})).toMatchObject({ status: "sent", providerRef: "p1" });
    search.resolve({ outcome: "unknown", detail: "search unavailable" });
    expect(await second).toEqual({
      status: "uncertain",
      detail: "the attempt changed during provider lookup",
    });
    expect(g.alice.runtime.transmissions()).toMatchObject([{ status: "sent", attempts: 2 }]);
  });

  it.each([
    [
      "is rejected",
      (d: ReturnType<typeof deferred<unknown>>) =>
        d.resolve({ outcome: "rejected", detail: "HTTP 400" }),
      "rejected",
    ],
    [
      "fails",
      (d: ReturnType<typeof deferred<unknown>>) =>
        d.resolve(Promise.reject(new Error("socket closed"))),
      "unknown",
    ],
  ])("keeps a message that an overlapping lookup found when the send %s (sst-ans.22)", async (_, settle, outcome) => {
    const g = await gate();
    const sending = deferred<void>();
    const response = deferred<unknown>();
    const first = g.transmit({
      send: () => {
        sending.resolve(undefined);
        return response.promise;
      },
    });
    await sending.promise;
    expect(
      await g.transmit({ lookup: async () => ({ outcome: "found", providerRef: "found-1" }) }),
    ).toMatchObject({ status: "sent", providerRef: "found-1" });
    settle(response);
    expect(await first).toEqual({ status: "sent", providerRef: "found-1", reconciled: true });
    expect(g.alice.runtime.transmissions()).toMatchObject([
      { status: "sent", attempts: 1, providerRef: "found-1" },
    ]);
    expect(await g.transmit({})).toMatchObject({ status: "duplicate" });
    expect(g.sends()).toBe(1);
    expect(g.alice.ledger.entries().map(({ record }) => record)).toContainEqual(
      expect.objectContaining({ type: "transmission-late-response", attempt: 1, outcome }),
    );
  });

  it("applies a binding's attempt bound to the dry run (sst-ans.24)", async () => {
    const g = await gate();
    const reject = async () => ({ outcome: "rejected", detail: "HTTP 400" });
    for (let n = 0; n < 3; n++)
      expect(await g.transmit({ send: reject, maxAttempts: 5 })).toMatchObject({
        status: "not-sent",
      });
    expect(await g.check()).toMatchObject({ status: "refused", reason: "attempt-limit" });
    expect(await g.check(5)).toEqual({ ok: true });
    expect(await g.transmit({ maxAttempts: 5 })).toMatchObject({ status: "sent" });
  });

  it("phase-7 review: a LATE refusal of an idempotent resend keeps the earlier uncertainty (and across a restart)", async () => {
    const g = await gate({ dir: true });
    // Attempt 1 may have been delivered (error after possible acceptance) → uncertain.
    expect((await g.transmit({ idempotentResend: true, send: fail })).status).toBe("uncertain");
    // Attempt 2, an identical resend, times out; its request is still pending.
    const late = deferred<unknown>();
    const second = await g.transmit({ idempotentResend: true, send: () => late.promise });
    expect(second).toMatchObject({ status: "uncertain" });
    // Its late REFUSAL says nothing about attempt 1: the record must stay uncertain.
    late.resolve({ outcome: "rejected", detail: "HTTP 400" });
    await wait(20);
    const rec = g.alice.runtime.transmissions()[0];
    expect(rec).toMatchObject({ status: "uncertain", attempts: 2 });
    expect(rec?.detail).toMatch(/earlier request remains unresolved/);
    // Restart: still uncertain (never "not-sent").
    g.alice.runtime.close();
    const again = await g.open();
    expect(again.runtime.transmissions()[0]).toMatchObject({ status: "uncertain" });
    again.runtime.close();
  });

  it("phase-7 review: a LATE acceptance of an idempotent resend resolves it as sent", async () => {
    const g = await gate();
    expect((await g.transmit({ idempotentResend: true, send: fail })).status).toBe("uncertain");
    const late = deferred<unknown>();
    await g.transmit({ idempotentResend: true, send: () => late.promise });
    late.resolve({ outcome: "accepted", providerRef: "late-2" });
    await wait(20);
    expect(g.alice.runtime.transmissions()[0]).toMatchObject({
      status: "sent",
      providerRef: "late-2",
    });
  });

  it("unchanged Gmail semantics: a late refusal of a FIRST attempt is not-sent", async () => {
    const g = await gate();
    const late = deferred<unknown>();
    expect((await g.transmit({ send: () => late.promise })).status).toBe("uncertain");
    late.resolve({ outcome: "rejected", detail: "HTTP 400" });
    await wait(20);
    expect(g.alice.runtime.transmissions()[0]).toMatchObject({ status: "not-sent" });
  });

  it("absence without declared finality is unknown: no second send", async () => {
    const g = await gate();
    expect((await g.transmit({ send: fail })).status).toBe("uncertain");
    const r = await g.transmit({ lookup: absent });
    expect(r).toMatchObject({ status: "uncertain" });
    expect((r as { detail: string }).detail).toMatch(/does not declare it final/);
    expect(g.sends()).toBe(1);
  });

  it("declared-final absence permits a bounded re-attempt", async () => {
    const g = await gate();
    expect((await g.transmit({ send: fail })).status).toBe("uncertain");
    for (let n = 0; n < 2; n++)
      expect((await g.transmit({ lookup: absent, finalAbsence: true, send: fail })).status).toBe(
        "uncertain",
      );
    const r = await g.transmit({ lookup: absent, finalAbsence: true, send: fail });
    expect((r as { reason: string }).reason).toBe("attempt-limit");
    expect(g.sends()).toBe(3);
  });

  it("a timed-out request still in flight blocks re-attempts, and its late acceptance is recorded", async () => {
    const g = await gate();
    const late = deferred<unknown>();
    const first = await g.transmit({ send: () => late.promise }); // effect timeout 200 ms
    expect(first).toMatchObject({ status: "uncertain" });
    // Even a provider declaring final absence cannot license a resend while ours is pending.
    const r = await g.transmit({ lookup: absent, finalAbsence: true });
    expect((r as { detail: string }).detail).toMatch(/still in flight/);
    expect(g.sends()).toBe(1);
    late.resolve({ outcome: "accepted", providerRef: "late-1" });
    await wait(20);
    expect(g.alice.runtime.transmissions()[0]).toMatchObject({
      status: "sent",
      providerRef: "late-1",
    });
    expect(await g.transmit({})).toEqual({ status: "duplicate", providerRef: "late-1" });
    expect(g.sends()).toBe(1);
  });

  it.each([
    { outcome: "acepted", providerRef: "p1" },
    { outcome: "accepted" },
    { outcome: "accepted", providerRef: "p 1\n" },
    { outcome: "accepted", providerRef: "p1", extra: true },
    { outcome: "rejected" },
    null,
    "accepted",
  ])("a malformed send result (%#) is uncertain, never sent", async (bad) => {
    const g = await gate();
    const r = await g.transmit({ send: async () => bad });
    expect(r, JSON.stringify(bad)).toEqual({
      status: "uncertain",
      detail: "malformed provider send result",
    });
    expect(g.alice.runtime.transmissions()[0]?.status).toBe("uncertain");
  });

  it("a malformed lookup result is unknown: no reconciliation and no resend", async () => {
    const g = await gate();
    expect((await g.transmit({ send: fail })).status).toBe("uncertain");
    for (const bad of [
      { outcome: "found" },
      { outcome: "found", providerRef: 7 },
      { outcome: "absent", why: "x" },
      { outcome: "gone" },
      undefined,
    ]) {
      const r = await g.transmit({ lookup: async () => bad, finalAbsence: true });
      expect(r, JSON.stringify(bad)).toEqual({
        status: "uncertain",
        detail: "malformed provider lookup result",
      });
    }
    expect(g.sends()).toBe(1);
  });
});

it("Gmail checks immediately before transport.send after the runtime's first check", async () => {
  const { alice, bob, clock } = await world();
  const { propose } = await alicePropose(alice, bob, clock.now());
  const reviewed = await item(alice, propose, clock.now());
  const mb = mailbox();
  const verifier = alice.runtime.outboundVerifier();
  const transmit = verifier.transmit;
  verifier.transmit = (req, io) =>
    transmit(req, {
      ...io,
      send: (out, lastCheck) => {
        clock.advance(Date.parse(out.message.expiresAt) - clock.now().getTime());
        return io.send(out, lastCheck);
      },
    });
  const gmail = new GmailProviderAdapter(mb.transport, {
    allowedRecipients: [BOB.email as string],
    sourceAccount: ALICE.email as string,
    verifier,
    dryRun: false,
  });
  expect(await gmail.sendReviewed(reviewed)).toMatchObject({
    status: "refused",
    reason: expect.stringMatching(/^expired:/),
  });
  expect(mb.sends()).toBe(0);
  expect(alice.runtime.transmissions()).toMatchObject([{ status: "not-sent" }]);
  alice.runtime.close();
  bob.runtime.close();
});
