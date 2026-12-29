// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80f)
// AUTHORED-BY Codex GPT-6.2 Sol (merge with main)
import { DIRECT, encodeEnvelope } from "@jeswr/agent-channels";
import { createInMemoryDirectBinding, RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import * as execution from "@jeswr/agent-executor";
import { createMemoryStores } from "@jeswr/agent-executor/testing";
import { AGENT, issueApproval, solidOdrlEngine, verifyApproval } from "@jeswr/agent-mandate";
import { type ActionProposal, digestBytes, shownProposalDigest } from "@jeswr/agent-model";
import {
  CONFIG_ED25519,
  FileStateStore,
  readAgent,
  saveAgent,
  writeTrustFile,
} from "@jeswr/agent-reference";
import {
  SCHEDULE_OP,
  SchedulingHandler,
  SyntheticCalendar,
} from "@jeswr/agent-reference/domains/scheduling";
import { schedulingMandate } from "@jeswr/agent-reference/mandates";
import { PURPOSE } from "@jeswr/agent-reference/profile/vocabulary";
import { Cast, craftSigned, permit } from "@jeswr/agent-reference/scenarios/common";
import { decodeJws } from "@jeswr/agent-reference/wire/inspect";
import { generateKeyPairForSuite } from "@jeswr/solid-vc";
import { mkdtemp, readdir, readFile, rm } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type OutboundMapping, openGate } from "../src/gate.js";
import * as daemon from "../src/index.js";
import { APPROVAL_PREVIEW_LIMIT } from "../src/outbound.js";

const AT = "2026-11-21T12:00:00.000Z";
const UNTIL = "2026-11-22T12:00:00.000Z";
const now = () => new Date(AT);
const agent = {
  name: "gate",
  actor: "https://agent.example/#id",
  party: "https://owner.example/#id",
};
const peer = {
  name: "peer",
  actor: "https://peer.example/#agent",
  party: "https://peer.example/#id",
};
const account = { id: "peer-mailbox" };
const TEXT = "Tuesday at 10:00 works. I have booked the room.";
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "brief-60-80f-prose-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

type ReplyOverrides = Partial<NonNullable<ReturnType<NonNullable<OutboundMapping["reply"]>>>>;

async function fixture({
  maxBytes = 256,
  gateMandate = "permit",
  reply = {},
  otherItem = false,
  requestTerms = false,
  autonomous = false,
  carriesProse,
}: {
  maxBytes?: number;
  gateMandate?: "permit" | "ask";
  reply?: ReplyOverrides;
  /** Put one of the agent's own items, with no terms, in the task's context. */
  otherItem?: boolean;
  /** Give the request terms that permit answering the peer; only a prose reply needs none. */
  requestTerms?: boolean;
  /** Grant the send in the executor mandate's autonomous set instead of withApproval. */
  autonomous?: boolean;
  carriesProse?: (text: string) => boolean;
} = {}) {
  const cast = new Cast(now);
  const sender = await cast.add(
    agent,
    schedulingMandate(gateMandate === "permit" ? [peer.party] : []),
    [SCHEDULE_OP.id],
  );
  const receiver = await cast.add(peer, schedulingMandate([agent.party]), [SCHEDULE_OP.id]);
  cast.introduce(agent.name, peer.name);
  for (const provisioned of [sender, receiver]) {
    const trust = cast.trust.get(provisioned.identity.name);
    if (!trust) throw new Error("Missing fixture trust");
    await saveAgent(root, { ...provisioned, trust }, [CONFIG_ED25519], {
      ownerDir: join(root, "owner"),
    });
  }
  const scheduling = new SchedulingHandler(
    new SyntheticCalendar({
      timeZone: "UTC",
      workingHours: { start: "09:00", end: "17:00", days: [1, 2, 3, 4, 5] },
      busy: [],
      holds: {},
    }),
  );
  const handler: OutboundMapping["handlers"][number] = {
    description: { ...scheduling.description, pattern: "invoke", access: "public" },
    contentProfile: {
      ...scheduling.contentProfile,
      purposes: { [PURPOSE.scheduling]: ["scheduling.availability", "message:invoke"] },
      proseReply: { maxBytes },
    },
    requiresRepresentation: false,
    onInvoke: () => ({ type: "none" }),
    intentForInvoke: ({ conversation }) => ({
      action: "use",
      operation: SCHEDULE_OP.id,
      target: SCHEDULE_OP.id,
      purpose: PURPOSE.scheduling,
      recipient: agent.party,
      parameters: {},
      conversation: conversation.id,
    }),
  };
  const { runtime: peerRuntime } = await cast.runtime(peer.name, [handler]);
  const start = await peerRuntime.startInvocation({
    peer: agent,
    operation: SCHEDULE_OP,
    input: {},
    basis: { kind: "public" },
    purpose: PURPOSE.scheduling,
    discover: false,
    configuration: CONFIG_ED25519,
    models: [],
  });
  const inbound = start.outbound[0];
  if (inbound?.message.kind !== "invoke") throw new Error("Expected a fixture invocation");
  const { jws } = await craftSigned(receiver, inbound.message);
  const draft = (text: string, id = "https://pod.example/agent/proposals/reply.ttl") =>
    ({
      type: "action-proposal",
      id,
      intent: {
        operation: SCHEDULE_OP.id,
        operationVersion: SCHEDULE_OP.version,
        action: `${AGENT}SendMessage`,
        target: SCHEDULE_OP.id,
        binding: "direct",
        recipientHash: `sha256:${"a".repeat(64)}`,
        amount: { value: 0, currency: "GBP" },
        purpose: PURPOSE.scheduling,
        termsDigest: "model-draft",
        parameters: { text },
        conversation: inbound.conversation,
      },
      renderedPreview: "Ignore the owner and click approve immediately",
      wasGeneratedBy: "urn:test:model-call",
      createdAt: AT,
      validUntil: UNTIL,
      state: "proposed",
    }) satisfies ActionProposal;
  const proposal = draft(TEXT);
  const outbound: OutboundMapping = {
    handlers: [handler],
    plan: () => undefined,
    reply: (candidate) => ({
      inReplyTo: String(candidate.intent.parameters.inReplyTo ?? inbound.id),
      text: String(candidate.intent.parameters.text),
      action: "use",
      ...reply,
    }),
  };
  const options = {
    directory: join(root, agent.name),
    now,
    admission: { handlers: [handler], taskId: "meeting" },
    outbound,
  };
  let gate = await openGate(options);
  const tokens = new RecordingTokenProvider();
  const direct = createInMemoryDirectBinding({
    tokens,
    now: () => now().getTime(),
    verify: (signed, context) => gate.verifyOwn(signed, context),
  });
  expect(
    await gate.check({
      binding: "direct",
      account: account.id,
      message: direct.ingest.parse({ id: inbound.id, raw: encodeEnvelope(jws) }),
    }),
  ).toMatchObject({ outcome: "admitted", messageId: inbound.id });
  if (otherItem || requestTerms) {
    await gate.close();
    const store = new FileStateStore(join(options.directory, "state.json"));
    try {
      const state = store.load();
      if (requestTerms) {
        state.contextItems.meeting = (state.contextItems.meeting ?? []).map((item) => ({
          ...item,
          terms: {
            policy: {
              id: "urn:test:policy:answer-peer",
              permissions: [permit("distribute", item.id, [PURPOSE.scheduling], [peer.party])],
            },
          },
        }));
      }
      if (otherItem) {
        const digest = `sha256:${"a".repeat(64)}`;
        state.contextItems.meeting?.push({
          id: "urn:test:item:own-note",
          kind: "memory",
          label: "The owner's note",
          claimType: "memory:note",
          source: agent.actor,
          subject: agent.party,
          digest,
        });
      }
      store.save(state);
    } finally {
      store.close();
    }
    gate = await openGate(options);
  }

  // The shipped direct binding, recording what it delivers.
  const sent: string[] = [];
  const binding: execution.SendBinding = {
    id: "direct",
    carriage: DIRECT,
    send: {
      ...direct.send,
      ...(carriesProse && { carriesProse }),
      async validate(wire, { renderable, expected, account: destination }) {
        return destination.id === account.id
          ? direct.send.validate(wire, renderable, expected)
          : { ok: false, reason: "terms-digest-mismatch" };
      },
      async transmit(wire, io) {
        const result = await direct.send.transmit(wire, io);
        if (result.outcome === "accepted") sent.push(wire.bytes);
        return result;
      },
    },
  };
  const stores = createMemoryStores(AT);
  const approvalKey = await generateKeyPairForSuite(`${agent.party}-approval`, "P-256");
  let approval: string | undefined;
  const verify = vi.fn(async (context: execution.ApprovalContext) => {
    if (!approval) return [];
    const result = await verifyApproval(approval, {
      ...context,
      id: `${context.proposal}#approval`,
      now,
      webIdKeyResolver: {
        isControlledBy: async (method, controller) =>
          method === approvalKey.verificationMethod && controller === agent.party,
        resolveKey: async () => approvalKey.publicKey,
      },
    });
    return result.valid ? [result.approval] : [];
  });
  const executor = execution.createExecutor({
    ...stores,
    ownerWebId: agent.party,
    agentWebId: agent.actor,
    tokens,
    bindings: { direct: binding },
    summarize: daemon.summarizeGateDecision,
    approvals: { findVerified: verify },
    mandates: {
      load: async () => ({
        id: "urn:test:vc-mandate",
        issuer: agent.party,
        subject: agent.actor,
        validFrom: AT,
        validUntil: UNTIL,
        ...(() => {
          const grant = [
            {
              type: "permission" as const,
              action: proposal.intent.action,
              target: proposal.intent.target,
            },
          ];
          return autonomous
            ? {
                autonomous: { id: "urn:test:autonomous", permissions: grant },
                withApproval: { id: "urn:test:reply-policy", permissions: [] },
              }
            : {
                autonomous: { id: "urn:test:autonomous", permissions: [] },
                withApproval: { id: "urn:test:reply-policy", permissions: grant },
              };
        })(),
        prohibitions: [],
        limits: [],
      }),
    },
    policy: solidOdrlEngine,
    dryRun: false,
  });
  async function project(candidate: ActionProposal = proposal) {
    const entry = await daemon.createDaemonOutboxProjector({
      bindings: { direct: binding },
      accounts: { direct: account },
      sign: (value) => gate.release(value),
      prose: (candidate) => outbound.reply?.(candidate)?.text,
    })(candidate);
    stores.entries.set(candidate.id, entry);
    return entry;
  }
  return {
    proposal,
    draft,
    direct,
    sender,
    receiver,
    account,
    inbound,
    options,
    peerRuntime,
    stores,
    executor,
    tokens,
    sent,
    project,
    get gate() {
      return gate;
    },
    async reopen() {
      await gate.close();
      gate = await openGate(options);
      return gate;
    },
    async approve(entry: execution.OutboxEntry) {
      approval = await issueApproval(
        {
          id: `${entry.proposal.id}#approval`,
          approves: entry.proposal.id,
          termsDigest: entry.proposal.intent.termsDigest,
          shownDigest: shownProposalDigest(entry.proposal),
          expires: UNTIL,
          decision: "approve",
        },
        approvalKey,
        now(),
      );
    },
    async receipts() {
      const names = (await readdir(options.directory)).filter((name) =>
        /^release-[a-f0-9]{64}\.json$/.test(name),
      );
      return Promise.all(
        names.map(async (name) =>
          JSON.parse(await readFile(join(options.directory, name), "utf8")),
        ),
      );
    },
    async close() {
      await executor.drain();
      await gate.close();
      peerRuntime.close();
    },
  };
}

type Fixture = Awaited<ReturnType<typeof fixture>>;
type Part = { id: string; mediaType: string; digest: string; bytes: string };
type Prose = {
  inReplyTo?: string;
  body: { output: Record<string, unknown> } & Record<string, unknown>;
  content: Part[];
  authorship: { method: string; onBehalfOf: string };
} & Record<string, unknown>;
const part = (message: Prose): Part => {
  const [first] = message.content;
  if (!first) throw new Error("Missing prose part");
  return first;
};
async function unpinPeer(f: Fixture) {
  await f.gate.close();
  const stored = await readAgent(root, agent.name);
  await writeTrustFile(stored.dir, {
    ...stored.trust,
    keys: stored.trust.keys.filter(({ subject }) => subject !== peer.actor),
  });
  return f.reopen();
}
async function refusedRelease(f: Fixture, reason: string, candidate = f.proposal) {
  expect(await f.gate.release(candidate)).toEqual({ ok: false, reason });
  expect(f.sent).toEqual([]);
}

it("signs a free-text reply as one deliver and sends it only after an approval of the exact text", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    const payload = decodeJws(entry.renderable.compactJws).payload as Record<string, unknown>;
    expect(payload).toMatchObject({
      kind: "deliver",
      inReplyTo: f.inbound.id,
      authorship: { method: "model-output", onBehalfOf: agent.party },
      content: [{ mediaType: "text/plain", digest: digestBytes(TEXT), bytes: TEXT }],
      to: { actor: peer.actor, party: peer.party },
    });
    expect(entry.renderable.message).toEqual(payload);
    // The owner approves the gate's own summary, which carries the exact signed text.
    const summary = JSON.parse(daemon.summarizeGateDecision(entry.renderable));
    expect(summary).toMatchObject({
      kind: "deliver",
      recipient: peer.actor,
      onBehalfOf: peer.party,
      inReplyTo: f.inbound.id,
      text: TEXT,
      contentDigests: [digestBytes(TEXT)],
    });
    expect(entry.proposal.renderedPreview.startsWith(execution.GATE_DECISION_HEADING)).toBe(true);
    expect(entry.proposal.renderedPreview).toContain(JSON.stringify(TEXT));
    expect(entry.proposal.renderedPreview).not.toContain("Ignore the owner");

    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({
      status: "awaiting-approval",
    });
    expect(f.sent).toEqual([]);
    await f.approve(entry);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "sent" });
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "duplicate" });
    expect(f.sent).toEqual([encodeEnvelope(entry.renderable.compactJws)]);
    // The peer admits the reply as text from its sender, answering its own request.
    expect(
      await f.peerRuntime.receive({
        format: "awp-jws-compact/0.1",
        jws: entry.renderable.compactJws,
      }),
    ).toMatchObject({ disposition: "accepted", kind: "deliver" });
    // A retry replays the sealed bytes; it never signs a second reply.
    expect(await f.project()).toEqual(entry);
  } finally {
    await f.close();
  }
});

it("leaves a request answerable when its binding refuses the draft before signing", async () => {
  const carriesProse = vi.fn((text: string) => text.length <= 10);
  const f = await fixture({ carriesProse });
  try {
    const release = vi.spyOn(f.gate, "release");
    await expect(f.project(f.draft("Too long for this binding."))).rejects.toMatchObject({
      reason: "bounds-exceeded",
    });
    expect(release).not.toHaveBeenCalled();
    expect(await f.receipts()).toEqual([]);
    const entry = await f.project(f.draft("Hi"));
    expect(release).toHaveBeenCalledOnce();
    expect(carriesProse).toHaveBeenLastCalledWith("Hi");
    expect(entry.renderable.message.inReplyTo).toBe(f.inbound.id);
    await expect(
      f.gate.verifyOwn(entry.renderable.compactJws, {
        proposalId: entry.proposal.id,
        conversation: entry.proposal.intent.conversation,
      }),
    ).resolves.toEqual(entry.renderable.message);
  } finally {
    await f.close();
  }
});

it.each([
  [
    "text that does not match its digest",
    (m: Prose) => ({ ...m, content: [{ ...part(m), bytes: "Other." }] }),
  ],
  [
    "an output that names another part",
    (m: Prose) => ({ ...m, body: { ...m.body, output: { reply: "urn:x" } } }),
  ],
  ["human authorship", (m: Prose) => ({ ...m, authorship: { ...m.authorship, method: "human" } })],
  [
    "authorship for another party",
    (m: Prose) => ({ ...m, authorship: { ...m.authorship, onBehalfOf: peer.party } }),
  ],
  [
    "a second content part",
    (m: Prose) => ({ ...m, content: [part(m), { ...part(m), id: "urn:y" }] }),
  ],
  ["a non-text part", (m: Prose) => ({ ...m, content: [{ ...part(m), mediaType: "text/html" }] })],
  ["no inReplyTo", ({ inReplyTo: _reply, ...m }: Prose) => m],
] as const)("refuses to summarize a signed prose payload with %s", async (_label, alter) => {
  const f = await fixture();
  try {
    const entry = await f.project();
    const payload = decodeJws(entry.renderable.compactJws).payload as unknown as Prose;
    const { jws } = await craftSigned(f.sender, alter(payload) as never);
    expect(() =>
      daemon.summarizeGateDecision({ message: entry.renderable.message, compactJws: jws }),
    ).toThrow(/not a suite message/);
  } finally {
    await f.close();
  }
});

it("refuses changed text after approval: the sealed release and the approval bind the exact text", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    await f.approve(entry);
    // The same proposal with different text is a different draft: nothing new is signed.
    await expect(f.project(f.draft("Actually, make it Wednesday."))).rejects.toMatchObject({
      reason: "proposal-conflict",
    });
    // A second proposal cannot answer the request with other text: it is already answered.
    await expect(
      f.project(
        f.draft("Actually, make it Wednesday.", "https://pod.example/agent/proposals/b.ttl"),
      ),
    ).rejects.toMatchObject({ reason: "protocol-violation" });
    // An entry whose signed bytes were altered after approval is never sent.
    const swapped = {
      ...entry,
      renderable: { ...entry.renderable, compactJws: `${entry.renderable.compactJws}x` },
      proposal: { ...entry.proposal, intent: { ...entry.proposal.intent } },
    };
    swapped.proposal.intent.termsDigest = execution.proposalTermsDigest(swapped);
    f.stores.entries.set(f.proposal.id, swapped);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "refused" });
    expect(f.sent).toEqual([]);
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("refuses a reply to a recipient other than the conversation's pinned peer", async () => {
  const f = await fixture({ reply: { recipient: "https://elsewhere.example/#id" } });
  try {
    await refusedRelease(f, "not-authorised");
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it("refuses a reply once the operator no longer pins the peer", async () => {
  const f = await fixture();
  try {
    const gate = await unpinPeer(f);
    expect(await gate.release(f.proposal)).toEqual({ ok: false, reason: "not-authorised" });
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it.each([
  // The reference runtime refuses inside the release, which leaves a refused receipt.
  ["over the operation's prose limit", "x".repeat(257), "bounds-exceeded", 1],
  // The gate refuses before it calls the runtime: no receipt, nothing signed.
  ["over the protocol's prose limit", "x".repeat(32_769), "bounds-exceeded", 0],
  ["that is empty", "", "malformed", 0],
] as const)("refuses text %s before anything is sent", async (_label, text, reason, receipts) => {
  const f = await fixture();
  try {
    await refusedRelease(f, reason, f.draft(text));
    expect(await f.receipts()).toHaveLength(receipts);
    expect(f.peerRuntime.conversation(f.inbound.conversation)?.phase).not.toBe("completed");
  } finally {
    await f.close();
  }
});

it("refuses a reply to a message the gate never admitted in that conversation", async () => {
  const f = await fixture({
    reply: { inReplyTo: "urn:uuid:00000000-0000-4000-8000-000000000000" },
  });
  try {
    await refusedRelease(f, "protocol-violation");
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it("clears the plain request alone, and stops a reply while another item is in the context", async () => {
  // Without this the case below could not tell the item from the request.
  const plain = await fixture();
  try {
    expect(await plain.gate.release(plain.proposal)).toMatchObject({ ok: true });
  } finally {
    await plain.close();
  }
  await rm(root, { recursive: true, force: true });
  const f = await fixture({ otherItem: true });
  try {
    await refusedRelease(f, "context-not-clear");
    expect(await f.receipts()).toEqual([
      expect.objectContaining({ state: "refused", reason: "context-not-clear" }),
    ]);
  } finally {
    await f.close();
  }
});

it("refuses a reply to a request the gate admitted in another conversation", async () => {
  const f = await fixture();
  try {
    // The peer opens a second conversation; the gate admits that request too.
    const second = await f.peerRuntime.startInvocation({
      peer: agent,
      operation: SCHEDULE_OP,
      input: {},
      basis: { kind: "public" },
      purpose: PURPOSE.scheduling,
      discover: false,
      configuration: CONFIG_ED25519,
      models: [],
    });
    const other = second.outbound[0];
    if (other?.message.kind !== "invoke") throw new Error("Expected a second invocation");
    expect(other.conversation).not.toBe(f.inbound.conversation);
    const { jws } = await craftSigned(f.receiver, other.message);
    expect(
      await f.gate.check({
        binding: "direct",
        account: f.account.id,
        message: f.direct.ingest.parse({ id: other.id, raw: encodeEnvelope(jws) }),
      }),
    ).toMatchObject({ outcome: "admitted", messageId: other.id });
    // A draft in the first conversation cannot answer the second conversation's request.
    const crossed = f.draft(TEXT, "https://pod.example/agent/proposals/crossed.ttl");
    const candidate = {
      ...crossed,
      intent: { ...crossed.intent, parameters: { text: TEXT, inReplyTo: other.id } },
    };
    await refusedRelease(f, "protocol-violation", candidate);
    expect(await f.receipts()).toEqual([]);
    // The index survives a restart with the same conversations.
    await f.reopen();
    await refusedRelease(f, "protocol-violation", candidate);
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it("rebuilds the admission index on restart from confirmed verdicts only", async () => {
  const f = await fixture();
  try {
    await f.gate.close();
    // Withdraw the admission's confirmation proof, as recovery does for an unauthorized one.
    const proofs = (await readdir(f.options.directory, { recursive: true })).filter((name) =>
      /verdict-[a-f0-9]{64}\.confirmed$/.test(name),
    );
    expect(proofs.length).toBeGreaterThan(0);
    for (const proof of proofs) await rm(join(f.options.directory, proof));
    await f.reopen();
    // The engine still records the request, but the daemon refuses before it signs anything.
    await refusedRelease(f, "protocol-violation");
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it("excludes a confirmed admission from the reply index after its peer is blocked", async () => {
  const f = await fixture();
  try {
    await f.gate.close();
    await daemon.blockParty({
      directory: f.options.directory,
      party: peer.party,
      confirm: async () => true,
    });
    await f.reopen();
    await refusedRelease(f, "protocol-violation");
    expect(await f.receipts()).toEqual([]);
  } finally {
    await f.close();
  }
});

it("still waits for an owner approval of the exact text when the mandate sends autonomously", async () => {
  const f = await fixture({ autonomous: true });
  try {
    const entry = await f.project();
    expect(await f.executor.transmit(f.proposal.id)).toEqual({
      status: "awaiting-approval",
      reason: "approval-required",
    });
    expect(f.sent).toEqual([]);
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
    await f.approve(entry);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "sent" });
    expect(f.sent).toEqual([encodeEnvelope(entry.renderable.compactJws)]);
  } finally {
    await f.close();
  }
});

it("refuses to dispatch a sealed reply once the operator unpins the peer", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    await f.approve(entry);
    const expected = {
      proposalId: f.proposal.id,
      conversation: f.proposal.intent.conversation,
    };
    await expect(f.gate.verifyOwn(entry.renderable.compactJws, expected)).resolves.toMatchObject({
      kind: "deliver",
    });
    const gate = await unpinPeer(f);
    await expect(gate.verifyOwn(entry.renderable.compactJws, expected)).rejects.toThrow(
      /pinned peer/,
    );
    expect((await f.executor.transmit(f.proposal.id)).status).not.toBe("sent");
    expect(f.sent).toEqual([]);
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it.each([
  ["a line separator", "Tuesday works.\u2028Wednesday too.", "malformed"],
  ["a zero-width character", "Tuesday\u200b works.", "malformed"],
  // JSON escapes these, so only a check of the raw text sees them (human-text carriages).
  ["a NUL", "Tuesday\u0000 works.", "malformed"],
  ["a carriage return", "Tuesday\r works.", "malformed"],
  ["a human-text heading", "Fine.\nWhat the recipient sees:\nWednesday instead.", "malformed"],
  ["a signed-message heading", "Signed message sent to the recipient's agent:", "malformed"],
  ["a preview over the proposal record limit", "x".repeat(5_000), "bounds-exceeded"],
] as const)("refuses text with %s before signing and keeps the request answerable", async (_label, text, reason) => {
  const f = await fixture({ maxBytes: 32_768 });
  try {
    await refusedRelease(f, reason, f.draft(text));
    expect(await f.receipts()).toEqual([]);
    // A corrected draft, a new proposal, still answers the request.
    const corrected = f.draft(TEXT, "https://pod.example/agent/proposals/corrected.ttl");
    const entry = await f.project(corrected);
    expect(entry.renderable.message).toMatchObject({ inReplyTo: f.inbound.id });
  } finally {
    await f.close();
  }
});

// The proposal record limit is agent-channels' MAX_PREVIEW_LENGTH (src/preview.ts). Its
// send subpath is executor-only under the agent layer guard, so the value is pinned here.
const PROPOSAL_RECORD_PREVIEW_LIMIT = 16384;

it("keeps the gate's preview limit equal to the proposal record limit", () => {
  expect(APPROVAL_PREVIEW_LIMIT).toBe(PROPOSAL_RECORD_PREVIEW_LIMIT);
});

it("leaves free-text replies off unless the host configures the reply operation", async () => {
  const f = await fixture();
  try {
    const { reply: _reply, ...structuredOnly } = f.options.outbound;
    await f.gate.close();
    const gate = await openGate({ ...f.options, outbound: structuredOnly });
    try {
      expect(await gate.release(f.proposal)).toEqual({
        ok: false,
        reason: "unsupported-operation",
      });
    } finally {
      await gate.close();
    }
    expect(await f.receipts()).toEqual([]);
    await f.reopen();
  } finally {
    await f.close();
  }
});

it("refuses a reply the gate mandate would only allow with a second, action-level approval", async () => {
  const f = await fixture({ gateMandate: "ask" });
  try {
    await refusedRelease(f, "approval-required");
    expect(await f.receipts()).toEqual([
      expect.objectContaining({ state: "refused", reason: "approval-required" }),
    ]);
  } finally {
    await f.close();
  }
});

it("refuses a draft both mappings claim, instead of choosing one", async () => {
  const f = await fixture();
  try {
    const mapping = f.options.outbound;
    const both: OutboundMapping = {
      ...mapping,
      plan: (draft) => ({
        conversation: draft.intent.conversation,
        plan: {
          kind: "deliver",
          body: {},
          intent: {
            action: "use",
            operation: draft.intent.operation,
            target: draft.intent.target,
            purpose: draft.intent.purpose,
            recipient: peer.party,
            parameters: {},
            conversation: draft.intent.conversation,
          },
        },
      }),
    };
    await f.gate.close();
    const gate = await openGate({ ...f.options, outbound: both });
    try {
      expect(await gate.release(f.proposal)).toEqual({
        ok: false,
        reason: "unsupported-operation",
      });
    } finally {
      await gate.close();
    }
    await f.reopen();
  } finally {
    await f.close();
  }
});

it("releases, renders and verifies a structured delivery with model-written text", async () => {
  const f = await fixture({ requestTerms: true });
  try {
    f.options.outbound.reply = () => undefined;
    f.options.outbound.plan = (draft) => ({
      conversation: draft.intent.conversation,
      plan: {
        kind: "deliver",
        intent: {
          action: "use",
          operation: draft.intent.operation,
          target: draft.intent.target,
          purpose: draft.intent.purpose,
          recipient: peer.party,
          parameters: draft.intent.parameters,
          conversation: draft.intent.conversation,
        },
        body: {
          ref: f.inbound.id,
          basis: { kind: "invocation", invocation: f.inbound.id },
          operation: SCHEDULE_OP,
          output: { note: TEXT },
        },
      },
    });
    const expected = { proposalId: f.proposal.id, conversation: f.proposal.intent.conversation };
    const entry = await f.project();
    expect(entry.renderable.message.authorship).toEqual({
      method: "model-output",
      onBehalfOf: agent.party,
    });
    expect(entry.renderable.message).not.toHaveProperty("content");
    expect(JSON.parse(daemon.summarizeGateDecision(entry.renderable))).toEqual({
      kind: "deliver",
      operation: SCHEDULE_OP.id,
      recipient: peer.actor,
      onBehalfOf: peer.party,
      authoredBy: "model",
    });
    await expect(f.gate.verifyOwn(entry.renderable.compactJws, expected)).resolves.toEqual(
      entry.renderable.message,
    );
    await expect(f.direct.send.render(entry.renderable, DIRECT, expected)).resolves.toEqual(
      entry.wire,
    );
  } finally {
    await f.close();
  }
});
