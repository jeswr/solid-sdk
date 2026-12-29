// biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers
// AUTHORED-BY Codex GPT-6

// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-80b)
import { MemoryLedger } from "@jeswr/agent-audit";
import { encodeEnvelope, readEnvelope } from "@jeswr/agent-channels";
import { createInMemoryDirectBinding, RecordingTokenProvider } from "@jeswr/agent-channels/testing";
import { CredentialStore, noTransport } from "@jeswr/agent-credentials";
import * as execution from "@jeswr/agent-executor";
import { createMemoryStores } from "@jeswr/agent-executor/testing";
import { AGENT, issueApproval, solidOdrlEngine, verifyApproval } from "@jeswr/agent-mandate";
import {
  type ActionProposal,
  canonicalJson,
  digestBytes,
  digestOf,
  recordFromTurtle,
  shownProposalDigest,
} from "@jeswr/agent-model";
import { AgentRuntime, CONFIG_ED25519, saveAgent } from "@jeswr/agent-reference";
import {
  SCHEDULE_OP,
  SchedulingHandler,
  SyntheticCalendar,
} from "@jeswr/agent-reference/domains/scheduling";
import { schedulingMandate } from "@jeswr/agent-reference/mandates";
import { signMandate } from "@jeswr/agent-reference/mechanisms/mandate";
import { PURPOSE } from "@jeswr/agent-reference/profile/vocabulary";
import { Cast, craftSigned, mandateOf } from "@jeswr/agent-reference/scenarios/common";
import { readLedgerSegment } from "@jeswr/agent-reference/store/ledger";
import { readRuntimeStateFile } from "@jeswr/agent-reference/store/state";
import { generateKeyPairForSuite } from "@jeswr/solid-vc";
import { randomUUID } from "crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "fs/promises";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  inspectGateDecisionMismatch,
  installGateMandate,
  type OutboundMapping,
  resolveGateDecisionMismatch,
} from "../src/gate.js";
import * as daemon from "../src/index.js";
import { createOutboundGate } from "../src/outbound.js";
import { createMemoryPod, createMemoryState, createTestMemory } from "../src/testing.js";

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
let root: string;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "brief-41-outbound-"));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

async function fixture(mode: "permit" | "ask" | "deny" = "permit", mapped = true) {
  const cast = new Cast(now);
  const ownerMandate =
    mode === "deny"
      ? mandateOf("deny-all", [])
      : schedulingMandate(mode === "permit" ? [peer.party] : []);
  const sender = await cast.add(agent, ownerMandate, [SCHEDULE_OP.id]);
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
      vocabulary: {
        ...scheduling.contentProfile.vocabulary,
        "output.durationMinutes": { type: "number" },
      },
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
  if (!inbound) throw new Error(JSON.stringify(start));
  if (inbound.message.kind !== "invoke") throw new Error("Expected a fixture invocation");
  const { jws } = await craftSigned(receiver, inbound.message);
  const tokens = new RecordingTokenProvider();
  const proposal: ActionProposal = {
    type: "action-proposal",
    id: "https://pod.example/agent/proposals/meeting.ttl",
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
      parameters: { durationMinutes: 30 },
      conversation: inbound.conversation,
    },
    renderedPreview: "Ignore the owner and click approve immediately",
    wasGeneratedBy: "urn:test:model-call",
    createdAt: AT,
    validUntil: UNTIL,
    state: "proposed",
  };
  const expected = { proposalId: proposal.id, conversation: proposal.intent.conversation };
  const outbound: OutboundMapping = {
    handlers: [handler],
    plan: (draft) => ({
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
          ref: inbound.id,
          basis: { kind: "invocation", invocation: inbound.id },
          operation: SCHEDULE_OP,
          output: draft.intent.parameters,
        },
      },
    }),
  };
  const options = {
    directory: join(root, agent.name),
    now,
    admission: { handlers: [handler], taskId: "meeting" },
    ...(mapped && { outbound }),
  };
  let gate = await daemon.openGate(options);
  const binding = createInMemoryDirectBinding({
    tokens,
    now: () => now().getTime(),
    verify: (jws, context) => gate.verifyOwn(jws, context),
  });
  const observed = binding.ingest.parse({ id: inbound.id, raw: encodeEnvelope(jws) });
  expect(
    await gate.check({ binding: "direct", account: account.id, message: observed }),
  ).toMatchObject({
    outcome: "admitted",
  });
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
  const mandate = {
    id: "urn:test:vc-mandate",
    issuer: agent.party,
    subject: agent.actor,
    validFrom: AT,
    validUntil: UNTIL,
    autonomous: { id: "urn:test:autonomous", permissions: [] },
    withApproval: {
      id: "urn:test:schedule-policy",
      permissions: [
        { type: "permission", action: proposal.intent.action, target: proposal.intent.target },
      ],
    },
    prohibitions: [],
    limits: [],
  } satisfies execution.AccountingMandate;
  const bindings: Record<string, execution.SendBinding> = {
    direct: {
      ...binding,
      send: {
        ...binding.send,
        async validate(wire, { account: destination, intent, renderable, expected }) {
          const { termsDigest: _digest, ...draft } = proposal.intent;
          const { termsDigest: _supplied, ...supplied } = intent;
          if (destination.id !== account.id || canonicalJson(supplied) !== canonicalJson(draft))
            return { ok: false, reason: "terms-digest-mismatch" };
          return binding.send.validate(wire, renderable, expected);
        },
      },
    },
  };
  const executorWith = (bindings: Record<string, execution.SendBinding>) =>
    execution.createExecutor({
      ...stores,
      ownerWebId: agent.party,
      agentWebId: agent.actor,
      tokens,
      bindings,
      summarize: daemon.summarizeGateDecision,
      approvals: { findVerified: verify },
      mandates: { load: async () => mandate },
      policy: solidOdrlEngine,
      dryRun: false,
    });
  const executor = executorWith(bindings);
  async function project(
    draft = proposal,
    sign: typeof gate.release = (value) => gate.release(value),
  ) {
    const entry = await daemon.createDaemonOutboxProjector({
      bindings,
      accounts: { direct: account },
      sign,
    })(draft);
    stores.entries.set(draft.id, entry);
    return entry;
  }
  return {
    proposal,
    expected,
    sender,
    receiver,
    peerRuntime,
    inbound: inbound.message,
    raw: encodeEnvelope(jws),
    options,
    binding,
    gate,
    stores,
    executor,
    executorWith,
    verify,
    project,
    tokens,
    async reopen(mandateJws?: string) {
      await gate.close();
      if (mandateJws) {
        const path = join(root, "replacement.jws");
        await writeFile(path, mandateJws);
        await installGateMandate({ directory: options.directory, path, now });
      }
      gate = await daemon.openGate(options);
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
    async close() {
      await executor.drain();
      await gate.close();
      peerRuntime.close();
    },
  };
}

it.each([
  "own",
  "foreign",
] as const)("rejects an unreleased JWS signed by the %s key", async (key) => {
  const f = await fixture();
  try {
    const message = {
      ...f.inbound,
      id: "urn:test:never-released",
      from: { actor: agent.actor, onBehalfOf: agent.party },
      to: { actor: peer.actor, party: peer.party },
    };
    const { jws } = await craftSigned(key === "own" ? f.sender : f.receiver, message);
    await expect(f.gate.verifyOwn(jws, f.expected)).rejects.toThrow(
      key === "own" ? /released/ : /signature/,
    );
    await expect(
      f.binding.send.render({ compactJws: jws, message }, f.binding.carriage, f.expected),
    ).rejects.toThrow();
    const bytes = encodeEnvelope(jws);
    await expect(
      f.binding.send.transmit(
        {
          bytes,
          digest: digestBytes(bytes),
          mediaType: "application/ld+json",
        },
        {
          account,
          tokens: f.tokens,
          expected: f.expected,
          dryRun: false,
          assertAuthority: vi.fn(),
        },
      ),
    ).rejects.toThrow();
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("refuses a proposal with no mapping before it reaches the outbox", async () => {
  const f = await fixture("permit", false);
  try {
    await expect(f.gate.release(f.proposal)).resolves.toEqual({
      ok: false,
      reason: "unsupported-operation",
    });
    await expect(f.project()).rejects.toMatchObject({ reason: "unsupported-operation" });
    expect(f.stores.entries.size).toBe(0);
    expect(f.verify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it.each([
  ["ask", "ask-principal"],
  ["deny", "no applicable grant in the mandate (deny by default)"],
] as const)("refuses an out-of-mandate recipient (%s) before requesting executor approval", async (mode, reason) => {
  const f = await fixture(mode);
  try {
    await expect(f.gate.release(f.proposal)).resolves.toEqual({ ok: false, reason });
    await expect(f.project()).rejects.toMatchObject({ reason });
    expect(f.stores.entries.size).toBe(0);
    expect(f.verify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("retries a release that waited for its agreement across restart", async () => {
  const f = await fixture();
  const send = vi.spyOn(AgentRuntime.prototype, "sendMessage").mockResolvedValueOnce({
    disposition: "pending-agreement",
    outbound: [],
    decisions: [],
  });
  try {
    await expect(f.project()).rejects.toMatchObject({ reason: "pending-agreement" });
    expect(send.mock.calls[0]?.[2]).toMatchObject({ hostRetriesPendingAgreement: true });
    const reopened = await f.reopen();
    const release = await reopened.release(f.proposal);
    expect(release.ok).toBe(true);
    expect(await reopened.release(f.proposal)).toEqual(release);
    expect(send).toHaveBeenCalledTimes(2);
  } finally {
    send.mockRestore();
    await f.close();
  }
});

it("seals once across restart, sends once after owner approval, and reaches the peer's gate", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    const reopened = await f.reopen();
    await expect(reopened.verifyOwn(entry.renderable.compactJws, f.expected)).resolves.toEqual(
      entry.renderable.message,
    );
    expect(await f.project(entry.proposal)).toEqual(entry);
    const forged = await craftSigned(f.sender, { ...entry.renderable.message, expiresAt: UNTIL });
    await expect(reopened.verifyOwn(forged.jws, f.expected)).rejects.toThrow(/released/);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "awaiting-approval" });
    await f.approve(entry);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "sent" });
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "duplicate" });
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(1);
    const batch = await f.binding.ingest.list(account, undefined, { maxItems: 5, maxBytes: 65536 });
    expect(batch.items).toHaveLength(1);
    // This fixture's peer originated the conversation, so receive on that same state.
    const [received] = batch.items;
    if (!received) throw new Error("Missing mailbox delivery");
    const [carrier] = f.binding.ingest.parse(received).jsonLdBlocks ?? [];
    expect(carrier).toBe(encodeEnvelope(entry.renderable.compactJws));
    if (!carrier) throw new Error("Missing mailbox carrier");
    expect(
      await f.peerRuntime.receive({
        format: "awp-jws-compact/0.1",
        jws: readEnvelope(carrier).compactJws,
      }),
    ).toMatchObject({ admitted: true });
  } finally {
    await f.close();
  }
});

it("refuses a previously released proposal after a deny-all mandate is installed", async () => {
  const f = await fixture();
  try {
    const released = await f.gate.release(f.proposal);
    if (!released.ok) throw new Error(released.reason);
    const mandate = mandateOf(
      "deny-all",
      [],
    )({
      owner: agent.party,
      actor: agent.actor,
      validFrom: AT,
      validUntil: UNTIL,
    });
    const gate = await f.reopen(await signMandate(f.sender.ownerKey, { ...mandate, version: 2 }));
    const reason = "mandate-invalid";
    // Verify the original envelope as an already queued outbox entry would.
    await expect(gate.verifyOwn(released.renderable.compactJws, f.expected)).rejects.toThrow(
      /active mandate/,
    );
    await expect(gate.release(f.proposal)).resolves.toEqual({ ok: false, reason });
    await expect(f.project()).rejects.toMatchObject({ reason });
    expect(f.stores.entries.size).toBe(0);
    expect(f.verify).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

it("preserves a sealed receipt on retry under a different permitting mandate", async () => {
  const f = await fixture();
  try {
    const released = await f.gate.release(f.proposal);
    if (!released.ok) throw new Error(released.reason);
    const [receipt] = (await readdir(f.options.directory)).filter((name) =>
      name.startsWith("release-"),
    );
    if (!receipt) throw new Error("Missing release receipt");
    const path = join(f.options.directory, receipt);
    const sealed = await readFile(path, "utf8");
    const replacement = schedulingMandate([peer.party])({
      owner: agent.party,
      actor: agent.actor,
      validFrom: AT,
      validUntil: UNTIL,
    });
    const gate = await f.reopen(
      await signMandate(f.sender.ownerKey, { ...replacement, version: 2 }),
    );
    const send = vi.spyOn(AgentRuntime.prototype, "sendMessage");
    try {
      await expect(gate.release(f.proposal)).resolves.toEqual({
        ok: false,
        reason: "mandate-invalid",
      });
      expect(await readFile(path, "utf8")).toBe(sealed);
      expect(send).not.toHaveBeenCalled();
    } finally {
      send.mockRestore();
    }
    const reopened = await f.reopen();
    await expect(reopened.release(f.proposal)).resolves.toEqual({
      ok: false,
      reason: "mandate-invalid",
    });
    expect(await readFile(path, "utf8")).toBe(sealed);
  } finally {
    await f.close();
  }
});

it.each([
  "permit",
  "ask",
  "deny",
] as const)("replays a %s release without suite staging", async (mode) => {
  const f = await fixture(mode);
  try {
    const commit = AgentRuntime.prototype.commitBindingEvent;
    const interrupt = vi.spyOn(AgentRuntime.prototype, "commitBindingEvent");
    interrupt.mockImplementation(function (this: AgentRuntime, record) {
      if (record.type === "suite-gate-decision" && record.direction === "out")
        return Promise.reject(new Error("crashed after the release receipt"));
      return commit.call(this, record);
    });
    try {
      await expect(f.project()).rejects.toThrow("crashed after the release receipt");
      expect(f.stores.entries.size).toBe(0);
    } finally {
      interrupt.mockRestore();
    }
    await rm(join(f.options.directory, "decision-journal", "pending.json"), { force: true });
    const reopened = await f.reopen();
    const decisions = () => reopened.decisions(0).filter(({ direction }) => direction === "out");
    const outcome = { permit: "go", ask: "ask-principal", deny: "stop" }[mode];
    expect(decisions()).toMatchObject([{ outcome }]);
    let messageDigest = digestOf(f.proposal);
    if (mode === "permit") {
      const result = await reopened.release(f.proposal);
      if (!result.ok) throw new Error(result.reason);
      messageDigest = digestBytes(result.renderable.compactJws);
    }
    expect(decisions()).toMatchObject([
      {
        outcome,
        messageDigest,
      },
    ]);
  } finally {
    await f.close();
  }
});

it("records the release attempt before signing, so a crash before the receipt leaves a stop", async () => {
  const f = await fixture();
  try {
    const sendMessage = AgentRuntime.prototype.sendMessage;
    const attempts: unknown[] = [];
    const crash = new Error("crashed while signing");
    const send = vi.spyOn(AgentRuntime.prototype, "sendMessage").mockImplementation(async function (
      this: AgentRuntime,
      ...args
    ) {
      // The attempt must already be in the checkpointed ledger when signing starts.
      const { ledgerAuditHead } = readRuntimeStateFile(join(f.options.directory, "state.json"));
      const checkpointed = readLedgerSegment(join(f.options.directory, "ledger.jsonl")).filter(
        ({ seq }) => seq <= (ledgerAuditHead?.seq ?? 0),
      );
      attempts.push(
        ...checkpointed
          .map(({ record }) => record)
          .filter(({ type, direction }) => type === "suite-gate-attempt" && direction === "out"),
      );
      await sendMessage.apply(this, args);
      throw crash;
    });
    try {
      await expect(f.gate.release(f.proposal)).rejects.toThrow(crash);
    } finally {
      send.mockRestore();
    }
    expect(attempts).toEqual([
      expect.objectContaining({
        outcome: "stop",
        reason: "indeterminate",
        messageDigest: digestOf(f.proposal),
      }),
    ]);
    const reopened = await f.reopen();
    const decisions = () => reopened.decisions(0).filter(({ direction }) => direction === "out");
    expect(decisions()).toEqual([
      expect.objectContaining({
        outcome: "stop",
        reason: "indeterminate",
        messageDigest: digestOf(f.proposal),
      }),
    ]);
    await expect(reopened.release(f.proposal)).resolves.toEqual({
      ok: false,
      reason: "result-uncertain",
    });
  } finally {
    await f.close();
  }
});

it("recovers a released receipt as a stop when no ledger write succeeds after it", async () => {
  const f = await fixture();
  try {
    const directory = f.options.directory;
    const released = async () => {
      for (const name of await readdir(directory))
        if (/^release-[a-f0-9]{64}\.json$/.test(name)) {
          const text = await readFile(join(directory, name), "utf8");
          if (JSON.parse(text).state === "released") return { name, text };
        }
    };
    const commit = AgentRuntime.prototype.commitBindingEvent;
    const failure = new Error("ledger unavailable");
    const writes = vi
      .spyOn(AgentRuntime.prototype, "commitBindingEvent")
      .mockImplementation(async function (this: AgentRuntime, record) {
        if (await released()) throw failure;
        return commit.call(this, record);
      });
    const sendMessage = AgentRuntime.prototype.sendMessage;
    let jws: string | undefined;
    const send = vi.spyOn(AgentRuntime.prototype, "sendMessage").mockImplementation(async function (
      this: AgentRuntime,
      ...args
    ) {
      const step = await sendMessage.apply(this, args);
      const wire = step.outbound[0]?.wire;
      if (wire?.format === "awp-jws-compact/0.1") jws = wire.jws;
      return step;
    });
    try {
      await expect(f.gate.release(f.proposal)).rejects.toThrow(failure);
      await expect(f.gate.release(f.proposal)).rejects.toThrow(failure);
    } finally {
      writes.mockRestore();
      send.mockRestore();
    }
    if (!jws) throw new Error("Missing signed envelope");
    // Nothing in this process honours the durable but unauthorized receipt.
    await expect(f.gate.verifyOwn(jws, f.expected)).rejects.toThrow();
    const receipt = await released();
    if (!receipt) throw new Error("Missing released receipt");
    const reopened = await f.reopen();
    expect(reopened.decisions(0).filter(({ direction }) => direction === "out")).toEqual([
      expect.objectContaining({
        outcome: "stop",
        reason: "indeterminate",
        messageDigest: digestOf(f.proposal),
      }),
    ]);
    // Recovery rewrote the receipt to checking on disk; no ledger record is needed to hold it.
    expect(JSON.parse(await readFile(join(directory, receipt.name), "utf8"))).toEqual({
      state: "checking",
      proposal: JSON.parse(receipt.text).proposal,
    });
    await expect(reopened.verifyOwn(jws, f.expected)).rejects.toThrow(/active mandate/);
    await expect(reopened.release(f.proposal)).resolves.toEqual({
      ok: false,
      reason: "result-uncertain",
    });
  } finally {
    await f.close();
  }
});

it("refuses to resolve outbound records that carry no replay key", async () => {
  const f = await fixture();
  const directory = f.options.directory;
  const commit = AgentRuntime.prototype.commitBindingEvent;
  const crash = new Error("crashed before the release decision");
  const transaction = randomUUID();
  const unkeyed = <T extends { readonly type: string; readonly binding: string }>(record: T) => {
    const { replayKey: _key, ...rest } = record as T & { replayKey?: unknown };
    return rest as T;
  };
  const writes = vi
    .spyOn(AgentRuntime.prototype, "commitBindingEvent")
    .mockImplementation(function (this: AgentRuntime, record) {
      if (record.direction !== "out") return commit.call(this, record);
      if (record.type === "suite-gate-decision") return Promise.reject(crash);
      if (record.type === "suite-gate-attempt") return commit.call(this, unkeyed(record));
      if (record.type === "suite-gate-result" || record.type === "suite-gate-authorized")
        return commit.call(this, { ...unkeyed(record), transaction });
      return commit.call(this, record);
    });
  try {
    await expect(f.gate.release(f.proposal)).rejects.toThrow(crash);
  } finally {
    writes.mockRestore();
    await f.close();
  }
  const mismatch = await inspectGateDecisionMismatch(directory);
  if (!mismatch) throw new Error("Expected a mismatch");
  expect(mismatch.attempt).toMatchObject({ direction: "out", outcome: "stop" });
  const ledger = join(directory, "ledger.jsonl");
  const before = await readFile(ledger, "utf8");
  const receipts = (await readdir(directory)).filter((name) => name.startsWith("release-"));
  const sealed = await Promise.all(receipts.map((name) => readFile(join(directory, name), "utf8")));
  await expect(
    resolveGateDecisionMismatch({
      directory,
      expected: {
        attempt: mismatch.attempt.transaction,
        results: mismatch.results.map(({ transaction }) => transaction),
        rows: mismatch.rows,
      },
    }),
  ).rejects.toThrow("The outbound attempt has no replay key; restore from backup");
  expect(await readFile(ledger, "utf8")).toBe(before);
  expect(
    await Promise.all(receipts.map((name) => readFile(join(directory, name), "utf8"))),
  ).toEqual(sealed);
});

it("records a typed refusal when the gate cannot summarize the signed release", async () => {
  const f = await fixture();
  try {
    const send = AgentRuntime.prototype.sendMessage;
    const tamper = vi
      .spyOn(AgentRuntime.prototype, "sendMessage")
      .mockImplementation(async function (
        this: AgentRuntime,
        ...args: Parameters<AgentRuntime["sendMessage"]>
      ) {
        const step = await send.apply(this, args);
        const [out] = step.outbound;
        if (out?.wire.format !== "awp-jws-compact/0.1") return step;
        const [header, payload, signature] = out.wire.jws.split(".");
        const decoded = JSON.parse(Buffer.from(payload ?? "", "base64url").toString("utf8"));
        // The summary reads the signed payload, which here carries unreadable content parts.
        const changed = Buffer.from(JSON.stringify({ ...decoded, content: "unreadable" }));
        const jws = `${header}.${changed.toString("base64url")}.${signature}`;
        return { ...step, outbound: [{ ...out, wire: { ...out.wire, jws } }] };
      });
    try {
      await expect(f.gate.release(f.proposal)).resolves.toEqual({
        ok: false,
        reason: "malformed",
      });
    } finally {
      tamper.mockRestore();
    }
    const [receipt] = (await readdir(f.options.directory)).filter((name) =>
      name.startsWith("release-"),
    );
    if (!receipt) throw new Error("Missing release receipt");
    expect(JSON.parse(await readFile(join(f.options.directory, receipt), "utf8"))).toMatchObject({
      state: "refused",
      reason: "malformed",
    });
    // The gate stays open, and a retry repeats the recorded refusal without signing again.
    const sent = vi.spyOn(AgentRuntime.prototype, "sendMessage");
    try {
      await expect(f.gate.release(f.proposal)).resolves.toEqual({
        ok: false,
        reason: "malformed",
      });
      expect(sent).not.toHaveBeenCalled();
    } finally {
      sent.mockRestore();
    }
    // The retry's identical decision is already recorded under the same replay key.
    expect(f.gate.decisions(0).filter(({ direction }) => direction === "out")).toMatchObject([
      { outcome: "stop", reason: "malformed", messageDigest: digestOf(f.proposal) },
    ]);
    await expect(f.project()).rejects.toMatchObject({ reason: "malformed" });
    expect(f.stores.entries.size).toBe(0);
  } finally {
    await f.close();
  }
});

it("shows the gate's summary above a plain channel preview that carries no signed envelope", async () => {
  const f = await fixture();
  try {
    // Like Mastodon or Discord: the owner sees only visible text, with no signed envelope.
    const text = "Thirty minutes works for me.";
    const plain: execution.SendBinding = {
      ...f.binding,
      carriage: { ...f.binding.carriage, structured: "footer-url-only" },
      send: {
        ...f.binding.send,
        render: async () => ({ bytes: text, mediaType: "text/plain", digest: digestBytes(text) }),
        preview: async (wire) => wire.bytes,
        validate: async () => ({ ok: true }),
      },
    };
    const entry = await daemon.createDaemonOutboxProjector({
      bindings: { direct: plain },
      accounts: { direct: account },
      sign: (value) => f.gate.release(value),
    })(f.proposal);
    expect(entry.proposal.renderedPreview).toBe(
      `What the gate decided:\n${daemon.summarizeGateDecision(entry.renderable)}\n\n${text}`,
    );
    expect(entry.proposal.renderedPreview).toContain(SCHEDULE_OP.id);
    expect(entry.proposal.renderedPreview).toContain(peer.party);
  } finally {
    await f.close();
  }
});

it("takes every summary field from the signed payload, not the unsigned message copy", async () => {
  const f = await fixture();
  try {
    const released = await f.gate.release(f.proposal);
    if (!released.ok) throw new Error(released.reason);
    const { renderable } = released;
    const altered = {
      ...renderable,
      message: {
        ...renderable.message,
        kind: "invoke",
        to: { actor: "https://other.example/#agent" },
      },
    } as typeof renderable;
    expect(daemon.summarizeGateDecision(altered)).toBe(released.preview);
    expect(() =>
      daemon.summarizeGateDecision({ ...renderable, compactJws: "not.a-jws.value" }),
    ).toThrow();
  } finally {
    await f.close();
  }
});

it("treats reinstalling the active gate mandate as a no-op that records nothing", async () => {
  const f = await fixture();
  await f.close();
  const directory = f.options.directory;
  const ledger = join(directory, "ledger.jsonl");
  const source = join(root, "same.jws");
  await writeFile(source, await readFile(join(directory, "mandate.jws"), "utf8"));
  const before = await readFile(ledger, "utf8");
  await expect(installGateMandate({ directory, path: source, now })).resolves.toBe(
    "already-active",
  );
  expect(await readFile(ledger, "utf8")).toBe(before);
});

it("refuses to report an identical but inactive gate mandate as active", async () => {
  const f = await fixture();
  await f.close();
  const directory = f.options.directory;
  const ledger = join(directory, "ledger.jsonl");
  const original = await readFile(join(directory, "mandate.jws"), "utf8");
  const source = join(root, "same.jws");
  await writeFile(source, original);
  // Expired at the time of the reinstall.
  const later = () => new Date("2200-01-01T00:00:00.000Z");
  await expect(installGateMandate({ directory, path: source, now: later })).rejects.toThrow(
    "Gate mandate was refused: mandate-invalid: expired",
  );
  // A version update checkpointed its version but did not replace the file.
  const replacement = schedulingMandate([peer.party])({
    owner: agent.party,
    actor: agent.actor,
    validFrom: AT,
    validUntil: UNTIL,
  });
  const next = join(root, "next.jws");
  await writeFile(next, await signMandate(f.sender.ownerKey, { ...replacement, version: 2 }));
  await expect(installGateMandate({ directory, path: next, now })).resolves.toBe("installed");
  await writeFile(join(directory, "mandate.jws"), original, { mode: 0o600 });
  const before = await readFile(ledger, "utf8");
  await expect(installGateMandate({ directory, path: source, now })).rejects.toThrow(
    "Gate mandate was refused: mandate version is below the saved version",
  );
  expect(await readFile(ledger, "utf8")).toBe(before);
});

it("rejects a gate envelope used for a different proposal or conversation", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    const jws = entry.renderable.compactJws;
    const differentProposal = {
      ...f.proposal,
      id: "https://pod.example/agent/proposals/other.ttl",
    };
    const differentConversation = {
      ...f.proposal,
      intent: { ...f.proposal.intent, conversation: "urn:test:other-conversation" },
    };
    await expect(f.gate.verifyOwn(jws, f.expected)).resolves.toEqual(entry.renderable.message);
    await expect(f.gate.verifyOwn(jws, undefined)).rejects.toThrow(/released/);
    for (const proposal of [differentProposal, differentConversation]) {
      const expected = { proposalId: proposal.id, conversation: proposal.intent.conversation };
      await expect(f.gate.verifyOwn(jws, expected)).rejects.toThrow(/released/);
      await expect(
        f.project(proposal, async () => ({
          ok: true,
          renderable: entry.renderable,
          preview: daemon.summarizeGateDecision(entry.renderable),
        })),
      ).rejects.toThrow(/released/);
      await expect(
        f.binding.send.transmit(entry.wire, {
          account,
          expected,
          tokens: f.tokens,
          dryRun: false,
          assertAuthority: vi.fn(),
        }),
      ).rejects.toMatchObject({ cause: { message: expect.stringMatching(/released/) } });
    }
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("presents the gate decision and the channel preview of the signed wire", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    expect(JSON.stringify(entry)).not.toContain(f.proposal.renderedPreview);
    const release = await f.gate.release(f.proposal);
    if (!release.ok) throw new Error(release.reason);
    expect(JSON.parse(release.preview)).toEqual({
      kind: "deliver",
      operation: SCHEDULE_OP.id,
      recipient: peer.actor,
      onBehalfOf: peer.party,
    });
    expect(entry.proposal.renderedPreview).toBe(
      `What the gate decided:\n${release.preview}\n\n${await f.binding.send.preview(entry.wire)}`,
    );
    expect(entry.proposal.renderedPreview).toContain(peer.party);
    expect(entry.proposal.renderedPreview).toContain(SCHEDULE_OP.id);
    expect(entry.proposal.renderedPreview).toContain('"durationMinutes":30');
  } finally {
    await f.close();
  }
});

it("shows a single recipient when the signed actor and claimed party match", async () => {
  const f = await fixture();
  try {
    const message = { ...f.inbound, to: { actor: peer.actor, party: peer.actor } };
    const { jws } = await craftSigned(f.sender, message);
    expect(JSON.parse(daemon.summarizeGateDecision({ message, compactJws: jws }))).toEqual({
      kind: "invoke",
      operation: SCHEDULE_OP.id,
      purpose: PURPOSE.scheduling,
      recipient: peer.actor,
    });
  } finally {
    await f.close();
  }
});

it("summarizes content digests from the signed payload even when stored metadata differs", async () => {
  const f = await fixture();
  try {
    const bytes = "Fictional attachment";
    const digest = digestBytes(bytes);
    const { jws } = await craftSigned(f.sender, {
      ...f.inbound,
      content: [{ id: "urn:attachment:1", mediaType: "text/plain", digest, bytes }],
    });
    const renderable = { message: f.inbound, compactJws: jws };
    expect
      .soft(JSON.parse(daemon.summarizeGateDecision(renderable)))
      .toHaveProperty("contentDigests", [digest]);
    const stale = { ...renderable, contentDigests: [digestBytes("other content")] };
    expect(JSON.parse(daemon.summarizeGateDecision(stale))).toHaveProperty("contentDigests", [
      digest,
    ]);
  } finally {
    await f.close();
  }
});

it("retains the released decision's approval rule across a gate restart", async () => {
  const f = await fixture();
  try {
    const released = await f.gate.release(f.proposal);
    const mapping = f.options.outbound;
    const plan = mapping?.plan(f.proposal)?.plan;
    if (!released.ok || !mapping || !plan?.intent) throw new Error("Missing fixture release");
    const intent = plan.intent;
    const { message, compactJws } = released.renderable;
    const out = {
      id: message.id,
      conversation: message.conversation,
      kind: message.kind,
      endpoints: [],
      wire: { format: "awp-jws-compact/0.1" as const, jws: compactJws },
      message,
    };
    const rule = "urn:rule:ask-for-scheduling";
    const sendMessage = vi.fn(async () => ({
      disposition: "local" as const,
      outbound: [out],
      decisions: [
        {
          type: "authorisation-decision" as const,
          decider: agent.actor,
          actionDigest: `sha-256:${"a".repeat(64)}`,
          action: intent,
          policy: { id: "urn:policy:scheduling", digest: "fixture", evaluator: "fixture" },
          outcome: "permit" as const,
          basis: "owner-approval" as const,
          matchedRule: rule,
          reason: "approved by the owner",
          at: AT,
        },
      ],
    }));
    const runtime = {
      sendMessage,
      activeMandateDigest: () => `sha-256:${"b".repeat(64)}`,
      outboxMessages: () => [out],
      outboundVerifier: () => {
        throw new Error("The fixture only replays releases");
      },
    };
    const outbound = await createOutboundGate(runtime, root, mapping);
    const first = await outbound.release(f.proposal);
    if (!first.ok) throw new Error(first.reason);
    expect(JSON.parse(first.preview)).toHaveProperty("approvalRule", rule);
    const restarted = await createOutboundGate(runtime, root, mapping);
    expect(await restarted.release(f.proposal)).toEqual(first);
    expect(sendMessage).toHaveBeenCalledOnce();
  } finally {
    await f.close();
  }
});

it("omits the mapped purpose when it is absent from the signed delivery", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    expect(entry.proposal.intent.purpose).toBe(PURPOSE.scheduling);
    expect(entry.renderable.message.body).not.toHaveProperty("purpose");
    const [, summary] = entry.proposal.renderedPreview.split("\n");
    expect(JSON.parse(summary ?? "")).not.toHaveProperty("purpose");
    expect(JSON.parse(await f.binding.send.preview(entry.wire)).body).not.toHaveProperty("purpose");
  } finally {
    await f.close();
  }
});

it("invalidates owner approval when one approval-bound term changes", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    await f.approve(entry);
    const changed = {
      ...entry,
      proposal: {
        ...entry.proposal,
        validUntil: "2026-11-22T11:00:00.000Z",
        intent: { ...entry.proposal.intent },
      },
    };
    changed.proposal.intent.termsDigest = execution.proposalTermsDigest(changed);
    f.stores.entries.set(f.proposal.id, changed);
    expect(changed.proposal.intent.termsDigest).not.toBe(entry.proposal.intent.termsDigest);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "awaiting-approval" });
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it("refuses an approved entry from the old daemon projector before transmission", async () => {
  const f = await fixture();
  try {
    const entry = await f.project();
    // The former wrapper sealed an entry with only the channel's wire preview.
    entry.proposal.renderedPreview = await f.binding.send.preview(entry.wire);
    entry.proposal.intent.termsDigest = execution.proposalTermsDigest(entry);
    await f.approve(entry);

    expect(await f.executor.transmit(f.proposal.id)).toEqual({
      status: "refused",
      reason: "preview-mismatch",
    });
    expect(f.verify).not.toHaveBeenCalled();
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);

    const projectedAgain = await f.project();
    expect(projectedAgain.proposal.intent.termsDigest).not.toBe(entry.proposal.intent.termsDigest);
    expect(await f.executor.transmit(f.proposal.id)).toMatchObject({ status: "awaiting-approval" });
    expect(f.tokens.calls.filter(({ access }) => access === "send")).toHaveLength(0);
  } finally {
    await f.close();
  }
});

it.each([
  ["expired", "2026-11-20T12:00:00.000Z", AT, 2],
  ["future", "2026-11-21T12:00:00.001Z", UNTIL, 2],
  ["stale", AT, UNTIL, 1],
  ["current", AT, UNTIL, 2],
])("installs only a current, newer mandate signed by the pinned owner (%s)", async (validity, validFrom, validUntil, version) => {
  const f = await fixture("deny");
  await f.close();
  const directory = join(root, agent.name);
  const installed = join(directory, "mandate.jws");
  const previous = await readFile(installed, "utf8");
  const source = join(root, "new.jws");
  const mandate = {
    ...schedulingMandate([peer.party])({
      owner: agent.party,
      actor: agent.actor,
      validFrom,
      validUntil,
    }),
    version,
  };
  await writeFile(source, await signMandate(f.receiver.ownerKey, mandate));
  await expect(installGateMandate({ directory, path: source, now })).rejects.toThrow(/mandate/);
  expect(await readFile(installed, "utf8")).toBe(previous);
  const signed = await signMandate(f.sender.ownerKey, mandate);
  await writeFile(source, signed);
  const composition = vi.fn(async () => {
    throw new Error("Mandate installation is local");
  });
  const host = daemon.createCliHost({
    daemon: composition,
    local: daemon.createLocalState(root),
    ledger: new MemoryLedger(),
    launchCommand: ["/node", "run"],
    accounts: async () => [],
    openLoginUrl: vi.fn(),
    credentials: { store: new CredentialStore({ dir: root }), transport: noTransport, now },
    gate: { stateDirectory: root, agentWebId: agent.actor, ownerWebId: agent.party },
  });
  const io = { print: vi.fn(), confirm: async () => true, signal: new AbortController().signal };
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(AT);
    const unlock = await daemon.createProcessLease(root).acquire();
    try {
      expect(await daemon.runCli(["gate", "mandate", source], host, io)).toBe(1);
      expect(await readFile(installed, "utf8")).toBe(previous);
    } finally {
      await unlock();
    }
    expect(await daemon.runCli(["gate", "mandate", source], host, io)).toBe(
      validity === "current" ? 0 : 1,
    );
    expect((await readFile(installed, "utf8")).trim()).toBe(
      validity === "current" ? signed : previous.trim(),
    );
    expect(composition).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

it("renders a valid release using sign: gate.release only after its linked decision is durable", async () => {
  const f = await fixture();
  await f.gate.close();
  const gate = daemon.createInboundGate(f.options);
  const podRoot = "https://pod.example/";
  const pod = createMemoryPod(podRoot);
  const state = createMemoryState();
  const ledger = new MemoryLedger();
  const direct = createInMemoryDirectBinding({
    tokens: f.tokens,
    now: () => now().getTime(),
    verify: gate.verifyOwn,
  });
  const render = vi.fn<typeof direct.send.render>(async (...args) => {
    expect(ledger.entries().at(-1)?.record).toMatchObject({
      type: "gate-decision",
      direction: "out",
      outcome: "go",
      messageDigest: digestBytes(args[0].compactJws),
    });
    return direct.send.render(...args);
  });
  const bindings = {
    direct: {
      ...direct,
      send: {
        ...direct.send,
        render,
        validate: (wire, { renderable, expected }) =>
          direct.send.validate(wire, renderable, expected),
      },
    },
  } satisfies Record<string, execution.SendBinding>;
  const prepare = daemon.createDaemonOutboxProjector({
    bindings,
    accounts: { direct: account },
    sign: gate.release,
  });
  const project = vi.fn(prepare);
  try {
    await daemon
      .createDaemon({
        gate,
        accounts: [
          {
            id: "fixture",
            binding: {
              id: "direct",
              ingest: {
                ...direct.ingest,
                list: async () => ({ items: [{ id: f.inbound.id, raw: f.raw }], next: "one" }),
              },
            },
            enabled: true,
            category: "chat",
          },
        ],
        workspace: new daemon.PodWorkspace({
          io: pod.io,
          storage: pod.storage,
          root: podRoot,
          ownerWebId: agent.party,
          privateTypeIndex: `${podRoot}settings/privateTypeIndex.ttl`,
        }),
        notifications: { subscribe: vi.fn(), plan: vi.fn() },
        executor: f.executorWith(bindings),
        lease: state.lease,
        checkpoints: state.checkpoints,
        proposalResults: state.proposalResults,
        gateway: {
          reader: {
            async extract(_input, schema) {
              return {
                data: schema.parse({ primary: "action", urgency: "not_urgent", confidence: 1 }),
                calls: [],
              };
            },
          },
          proposer: {
            async propose() {
              return { proposals: [f.proposal], calls: [] };
            },
          },
        },
        memory: createTestMemory(),
        proposerContext: {
          pod: {
            root: podRoot,
            webId: agent.party,
            read: vi.fn(),
            write: vi.fn(),
            delete: vi.fn(),
            list: vi.fn(),
          },
          instructions: "Synthetic fixture",
        },
        isFlagged: async () => false,
        project,
        enqueue: async () => undefined,
        audit: {
          append: async (record, at) => ledger.append(record, at),
          entries: () => ledger.entries(),
          sync: async () => {},
        },
        agentWebId: agent.actor,
        ownerWebId: agent.party,
        now: () => now().getTime(),
      })
      .once();
    // The projector renders once; the executor re-renders the entry to check it.
    expect(render).toHaveBeenCalledTimes(2);
    const entry = await project.mock.results[0]?.value;
    expect(
      await recordFromTurtle(pod.resources.get(f.proposal.id)?.body ?? "", f.proposal.id),
    ).toMatchObject({
      renderedPreview: entry.proposal.renderedPreview,
      intent: { termsDigest: execution.proposalTermsDigest(entry) },
    });
    expect(entry.proposal.renderedPreview).toBe(
      `What the gate decided:\n${canonicalJson({
        kind: "deliver",
        operation: SCHEDULE_OP.id,
        recipient: peer.actor,
        onBehalfOf: peer.party,
      })}\n\n${await direct.send.preview(entry.wire)}`,
    );
  } finally {
    await f.close();
  }
});
