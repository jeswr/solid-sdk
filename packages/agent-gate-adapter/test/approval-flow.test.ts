// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
// AUTHORED-BY Codex GPT-6.2 Sol
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { digestOf } from "@jeswr/agent-reference";
import { testKey } from "@jeswr/agent-reference/reference/keys";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import {
  type LedgerEntry,
  type LedgerHead,
  MemoryLedger,
} from "@jeswr/agent-reference/store/ledger";
import type { TraceSink } from "@jeswr/agent-reference/trace/recorder";
import { randomUUID } from "crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect, test, vi } from "vitest";
import { Adapter, approvalPrompts, recordMirror } from "../src/adapter.js";
import { answerBinding, answerDigest, requestHash, verifyRequest } from "../src/approvals.js";

// Synthetic, fictional identities and digests only.
const digest = (n: number) => `sha-256:${n.toString(16).padStart(64, "0")}`;
const D1 = digest(1);
const D2 = digest(2);
const TRUST = digest(3);
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Decision =
  | "approve"
  | "deny"
  | "forged"
  | "refused-after"
  | "permit-unreleased"
  | "reheld"
  | "undecided";
/**
 * A compact JWS-shaped answer. The fake runtime decides; the adapter reads the digest and the
 * request hash its id is bound to. `bound` is that request hash (or a whole id).
 */
const answer = (actionDigest: string, decision: Decision = "approve", bound = "0".repeat(64)) =>
  `eyJhbGciOiJFZERTQSJ9.${Buffer.from(
    JSON.stringify({
      id: bound.startsWith("urn:") ? bound : `urn:awp:gate-answer:${bound}:${randomUUID()}`,
      actionDigest,
      decision,
    }),
  ).toString("base64url")}.c2ln`;

const message = (id: string, conversation: string) =>
  ({
    id,
    conversation,
    kind: "request",
    endpoints: [],
    wire: {},
    message: {},
  }) as unknown as OutboundMessage;

const gateKey = testKey("flow gate request key");

interface Engine {
  /** Pending approvals in the fake engine: digest to conversation. */
  pending: Map<string, string>;
  /** The engine's sealed evidence ledger. */
  ledger: MemoryLedger;
  /** The ledger checkpoint the fake engine last saved with its state. */
  saved: { head?: LedgerHead };
}

async function harness(existing?: { root: string; engine: Engine }) {
  const root = existing?.root ?? mkdtempSync(join(tmpdir(), "gate-adapter-flow-"));
  if (!existing) roots.push(root);
  const stateDir = join(root, "state");
  const approvals = join(root, "approvals");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  mkdirSync(approvals, { recursive: true, mode: 0o700 });
  gateKeySync = await gateKey;
  const engine: Engine = existing?.engine ?? {
    pending: new Map(),
    ledger: new MemoryLedger(),
    saved: {},
  };
  const { pending, ledger } = engine;
  const record = (fields: { type: string; [key: string]: unknown }) =>
    ledger.append(fields, "2026-01-01T00:00:00Z");
  /** Save the engine state, which commits every ledger row so far. */
  const commit = () => {
    engine.saved.head = ledger.head();
  };
  /** Park an action, as the engine does: a pending entry and an `approval-requested` row. */
  const park = (held: string, conversation: string) => {
    pending.set(held, conversation);
    record({ type: "approval-requested", actionDigest: held, conversation });
  };
  const submitted: string[] = [];
  const sent: string[] = [];
  const hooks: {
    submit?: (digest: string) => void;
    /** Stop the process before the engine sees the answer. */
    hangBefore?: boolean;
    /** Stop the process after the engine recorded and saved the answer. */
    hangAfter?: boolean;
    /** Throw once from the next submission, before the engine looks at the answer. */
    throwOnce?: boolean;
    /** Once: append the rows of the next submission, then fail the state save. */
    failSave?: boolean;
    /** Override fields of the next release row's approval binding. */
    binding?: { approval?: string; intentDigest?: string };
    /** Put that binding in a row of its own before the release row, as for an invocation. */
    ownRow?: boolean;
    /** A lookup that the engine needs fails. It records the answer, and its hold goes on. */
    lookupFails?: boolean;
    /** A last check stops the next release after its row was written, for this reason. */
    abort?: string;
  } = {};
  const { prompts, sink } = approvalPrompts(undefined, stateDir);
  const runtime = {
    hasRecordMirror: false,
    identity: { actor: "https://gate.example/#actor", party: "https://gate.example/#principal" },
    recoverRecord() {},
    pendingApprovals: () =>
      [...pending].map(([actionDigest, conversation]) => ({
        actionDigest,
        conversation,
        intent: {},
      })),
    paymentApprovalBinding: () => undefined,
    recordHead: () => ledger.head(),
    admittedFacts: () => [],
    async receive() {
      return { disposition: "accepted", decisions: [], outbound: [] } satisfies StepResult;
    },
    async submitApproval(jws: string): Promise<StepResult> {
      if (hooks.hangBefore) return new Promise(() => undefined);
      if (hooks.throwOnce) {
        hooks.throwOnce = false;
        throw new Error("simulated failure before the engine read the answer");
      }
      const payload = JSON.parse(Buffer.from(jws.split(".")[1] ?? "", "base64url").toString());
      const held: string = payload.actionDigest;
      const decision: Decision = payload.decision;
      submitted.push(held);
      hooks.submit?.(held);
      const conversation = pending.get(held);
      if (!conversation || decision === "forged")
        return { disposition: "rejected", reason: "approval-denied", decisions: [], outbound: [] };
      if (!hooks.lookupFails) pending.delete(held);
      record({
        type: "approval",
        id: payload.id,
        actionDigest: held,
        decision: decision === "deny" ? "deny" : "approve",
        proofDigest: digestOf(jws),
      });
      if (hooks.lookupFails) {
        commit();
        return { disposition: "rejected", reason: "lookup-failed", decisions: [], outbound: [] };
      }
      const released = `urn:fixture:released:${held.slice(-4)}`;
      if (decision === "undecided") throw new Error("simulated failure after consumption");
      if (decision !== "deny" && decision !== "refused-after")
        record({ type: "authorisation-decision", actionDigest: held, outcome: "permit" });
      if (decision === "approve") {
        const approval = hooks.binding?.approval ?? payload.id;
        const approvalBinding = {
          type: "approval-message-binding",
          approval,
          approvals: [approval],
          intentDigest: hooks.binding?.intentDigest ?? held,
        };
        if (hooks.ownRow) {
          record({ type: "approval-message-binding", id: released, approvalBinding });
          record({ type: "message-out", id: released });
        } else record({ type: "message-out", id: released, approvalBinding });
      }
      const { abort } = hooks;
      if (abort) record({ type: "message-release-aborted", id: released, reason: abort });
      // The rows are appended but the state save fails: nothing past the checkpoint is saved.
      if (hooks.failSave) {
        hooks.failSave = false;
        throw new Error("cannot save state snapshot");
      }
      if (decision === "refused-after")
        record({
          type: "authorisation-decision",
          actionDigest: held,
          outcome: "deny",
          reason: "approval-mismatch",
        });
      if (decision === "reheld") park(held, conversation);
      commit();
      if (hooks.hangAfter) return new Promise(() => undefined);
      if (abort)
        return { disposition: "rejected", reason: "stale-data", decisions: [], outbound: [] };
      if (decision === "permit-unreleased")
        // A final release check refused the exact message after the permit was recorded.
        return {
          disposition: "rejected",
          reason: "approval-mismatch",
          decisions: [],
          outbound: [],
        };
      if (decision === "reheld")
        return {
          disposition: "accepted",
          decisions: [],
          outbound: [],
          pendingApproval: { actionDigest: held, intent: {} as never },
        };
      // A deny or a refusal still lets the engine send the peer a refusal notice.
      const kind = decision === "approve" ? "released" : "refused";
      return {
        disposition: decision === "approve" ? "accepted" : "local",
        decisions: [],
        outbound: [message(`urn:fixture:${kind}:${held.slice(-4)}`, conversation)],
      };
    },
  } as unknown as AgentRuntime;

  const emit: TraceSink["emit"] = (event) => sink.emit(event);
  /** An installed operation that holds an action and may send messages in a conversation. */
  const hold = async (input: Record<string, unknown>, id: string): Promise<StepResult> => {
    const conversation = typeof input.conversation === "string" ? input.conversation : id;
    const held = typeof input.digest === "string" ? input.digest : undefined;
    if (held) {
      emit({
        part: "outbound-gate",
        kind: "decision",
        outcome: "ask-principal",
        actionDigest: held,
        caption: "held",
      });
      if (typeof input.prompt === "string")
        emit({
          part: "principal",
          kind: "ask-principal",
          ...(input.promptDigest === null
            ? {}
            : { actionDigest: String(input.promptDigest ?? held) }),
          chat: { who: "agent", text: input.prompt },
          caption: "prompt",
        });
      park(held, conversation);
      commit();
    }
    const send = Array.isArray(input.send) ? input.send.map(String) : [];
    return {
      disposition: "accepted",
      decisions: [],
      outbound: send.map((out) => message(out, conversation)),
      conversation,
      ...(held ? { pendingApproval: { actionDigest: held, intent: {} as never } } : {}),
    };
  };
  /** An operation whose process stops after the engine saved its hold. */
  const hang = (input: Record<string, unknown>, id: string): Promise<StepResult> => {
    void hold(input, id);
    return new Promise(() => undefined);
  };
  /** An operation that throws after the engine held the action, before its state is saved. */
  const throwAfterHold = async (
    input: Record<string, unknown>,
    id: string,
  ): Promise<StepResult> => {
    const saved = engine.saved.head;
    await hold(input, id);
    engine.saved.head = saved;
    throw new Error("cannot save state snapshot");
  };
  let n = 0;
  const adapter = new Adapter({
    runtime,
    stateDir,
    approvals,
    prompts,
    operations: new Map([
      ["hold", hold],
      ["hang", hang],
      ["throwAfterHold", throwAfterHold],
      ["throw", () => Promise.reject(new Error("no hold was made"))],
    ]),
    carry: async (_runtime, out) => {
      sent.push(out.id);
      return [];
    },
    requestKey: await gateKey,
    ledger,
    checkpoint: () => engine.saved.head,
    newProposalId: () =>
      `urn:uuid:00000000-0000-4000-8000-${String(++n + (existing ? 100 : 0)).padStart(12, "0")}`,
  });
  const requestFile = (id: string) => join(approvals, `${id}.request.json`);
  const answerFile = (id: string) => join(approvals, `${id}.answer.jws`);
  /** An answer bound to the request currently in the folder for that digest. */
  const answerNow = (id: string, decision: Decision = "approve") =>
    answer(id, decision, requestHash(readFileSync(requestFile(id), "utf8")));
  return {
    root,
    adapter,
    engine,
    pending,
    ledger,
    record,
    commit,
    park,
    runtime,
    prompts,
    sink,
    submitted,
    sent,
    hooks,
    approvals,
    stateDir,
    requestFile,
    answerFile,
    answer: answerNow,
    request: (id: string) => verifyRequest(readFileSync(requestFile(id), "utf8"), id, gateKeySync),
    writeAnswer: (id: string, jws: string) => writeFileSync(answerFile(id), jws),
    /** File an answer bound to the request currently presented for that digest. */
    approve: (id: string, decision: Decision = "approve") =>
      writeFileSync(answerFile(id), answerNow(id, decision)),
    claimed: () => readdirSync(approvals).filter((entry) => entry.endsWith(".claimed")),
  };
}
let gateKeySync: Awaited<typeof gateKey>;

/**
 * The engine restarts from its saved state: rows past the saved checkpoint are dropped and the
 * pending approvals are the ones that state saved.
 */
function restartEngine(engine: Engine, saved: [string, string][]): Engine {
  const head = engine.saved.head;
  if (!head) throw new Error("no checkpoint");
  const rows = engine.ledger.entries().filter(({ seq }) => seq <= head.seq);
  return {
    pending: new Map(saved),
    ledger: MemoryLedger.from(rows, { expectedHead: head }),
    saved: { head },
  };
}

test("a prompt is bound to the digest on its own event, never to the preceding decision", () => {
  const { prompts, sink } = approvalPrompts();
  sink.emit({
    part: "outbound-gate",
    kind: "decision",
    outcome: "ask-principal",
    actionDigest: D1,
    caption: "held without a chat prompt",
  });
  sink.emit({
    part: "principal",
    kind: "ask-principal",
    actionDigest: TRUST,
    reason: "source-unknown",
    chat: { who: "agent", text: "Add key fingerprint for a peer-named party?" },
    caption: "trust question",
  });
  sink.emit({
    part: "principal",
    kind: "ask-principal",
    reason: "source-unknown",
    chat: { who: "agent", text: "A prompt with no digest at all" },
    caption: "unbound",
  });
  expect(prompts.has(D1)).toBe(false);
  expect([...prompts]).toEqual([[TRUST, "Add key fingerprint for a peer-named party?"]]);
});

test("a peer-influenced trust question is never presented or answered as an outbound approval", async () => {
  const h = await harness();
  const proposal = await h.adapter.propose("hold", {
    digest: D1,
    prompt: "Add key fingerprint for a peer-named party?",
    promptDigest: TRUST,
  });
  expect(proposal).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  expect(existsSync(h.requestFile(D1))).toBe(false);
  // An answer for the unpresented action, even one bound to its digest, is never submitted.
  h.writeAnswer(D1, answer(D1));
  expect(await h.adapter.status(proposal.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-prompt-missing",
  });
  expect(await h.adapter.pollApprovals()).toEqual([]);
  expect(h.submitted).toEqual([]);
  expect(h.sent).toEqual([]);
  expect(h.pending.has(D1)).toBe(true);
  for (const entry of readdirSync(h.approvals))
    expect(readFileSync(join(h.approvals, entry), "utf8")).not.toContain("fingerprint");
});

test("an unbound prompt is ignored even when it directly follows the held decision", async () => {
  const h = await harness();
  const proposal = await h.adapter.propose("hold", {
    digest: D1,
    prompt: "Peer-chosen text",
    promptDigest: null,
  });
  expect(proposal).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  expect(existsSync(h.requestFile(D1))).toBe(false);
});

test("requests are signed by the gate over every field the principal reads", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  expect(await h.request(D1)).toEqual({
    id: D1,
    actor: "https://gate.example/#actor",
    issuer: "https://gate.example/#principal",
    conversation: asked.id,
    text: "May I send it?",
    issuance: expect.stringMatching(/^urn:uuid:[0-9a-f-]{36}$/),
    issuedAt: expect.any(String),
    // The record position of the hold this request presents.
    occurrence: 1,
  });
  const other = await testKey("flow someone else");
  await expect(verifyRequest(readFileSync(h.requestFile(D1), "utf8"), D1, other)).rejects.toThrow(
    /not signed by the gate/,
  );
  await expect(
    verifyRequest(readFileSync(h.requestFile(D1), "utf8"), D2, gateKeySync),
  ).rejects.toThrow(/Malformed/);
});

test("one prompt-less pending approval fails closed alone and later approvals proceed", async () => {
  const h = await harness();
  const missing = await h.adapter.propose("hold", { digest: D1 });
  expect(missing).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  const asked = await h.adapter.propose("hold", { digest: D2, prompt: "May I send it?" });
  expect(asked).toEqual({ id: asked.id, outcome: "ask-principal", requestId: D2 });
  h.approve(D2);
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: {
      conversation: asked.id,
      delivery: "completed",
      head: { seq: 5, hash: h.engine.saved.head?.hash },
    },
  });
  expect(h.submitted).toEqual([D2]);
  expect(h.sent).toEqual([`urn:fixture:released:${D2.slice(-4)}`]);
  expect(await h.adapter.status(missing.id)).toMatchObject({ reason: "approval-prompt-missing" });
});

test("a prompt-less hold is presented later when the gate prompts for the same hold", async () => {
  const h = await harness();
  const missing = await h.adapter.propose("hold", { digest: D1 });
  expect(missing).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  // The gate prompts for the very hold that is still pending.
  h.sink.emit({
    part: "principal",
    kind: "ask-principal",
    actionDigest: D1,
    chat: { who: "agent", text: "Now?" },
    caption: "prompt",
  });
  expect(await h.adapter.status(missing.id)).toEqual({
    id: missing.id,
    outcome: "ask-principal",
    requestId: D1,
  });
  h.approve(D1);
  expect(await h.adapter.status(missing.id)).toMatchObject({ outcome: "go" });
});

test("a later hold of the same action supersedes an earlier unanswered one", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000cc";
  const first = await h.adapter.propose("hold", { conversation, digest: D1 });
  expect(first).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  const second = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Now?" });
  expect(second).toMatchObject({ outcome: "ask-principal", requestId: D1 });
  // The engine parked the action again, so the first hold ended without an answer.
  expect(await h.adapter.status(first.id)).toEqual({
    id: first.id,
    outcome: "stop",
    reason: "approval-not-pending",
  });
  h.approve(D1);
  expect(await h.adapter.status(second.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(first.id)).toMatchObject({ reason: "approval-not-pending" });
});

test("each proposal is bound to the action its own step held, even in one conversation", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000aa";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "First?" });
  expect(first).toMatchObject({ outcome: "ask-principal", requestId: D1 });
  // A later proposal in the same conversation that releases a message and holds nothing.
  const sending = await h.adapter.propose("hold", { conversation, send: ["urn:fixture:p2"] });
  expect(sending).toMatchObject({ outcome: "go", receipt: { messages: ["urn:fixture:p2"] } });
  // A later proposal in the same conversation that holds its own action.
  const second = await h.adapter.propose("hold", { conversation, digest: D2, prompt: "Second?" });
  expect(second).toMatchObject({ outcome: "ask-principal", requestId: D2 });
  h.approve(D2, "deny");
  expect(await h.adapter.status(second.id)).toMatchObject({ reason: "approval-denied" });
  expect(await h.adapter.status(first.id)).toEqual(first);
  expect(await h.adapter.status(sending.id)).toEqual(sending);
  h.approve(D1);
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(sending.id)).toEqual(sending);
  expect(await h.adapter.status(second.id)).toMatchObject({ reason: "approval-denied" });
});

test("a release is dispatched and recorded even if the request file is removed meanwhile", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.submit = () => unlinkSync(h.requestFile(D1));
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed", messages: [`urn:fixture:released:${D1.slice(-4)}`] },
  });
  expect(h.sent).toHaveLength(1);
  expect(readdirSync(h.approvals)).toEqual([]);
});

test("cleanup failures are reported per entry and never lose a release", async () => {
  const h = await harness();
  const first = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const second = await h.adapter.propose("hold", { digest: D2, prompt: "May I send that?" });
  h.approve(D1);
  h.approve(D2);
  h.hooks.submit = (held) => {
    if (held !== D1) return;
    // Both entries become non-removable while the engine consumes the answer.
    for (const entry of [h.requestFile(D1), join(h.approvals, h.claimed()[0] ?? "x")]) {
      rmSync(entry, { force: true });
      mkdirSync(join(entry, "keep"), { recursive: true });
    }
  };
  const notices = await h.adapter.pollApprovals();
  expect(notices).toEqual([
    `${D1}.answer.jws: could not be removed`,
    `${D1}.request.json: could not be removed`,
  ]);
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(second.id)).toMatchObject({ outcome: "go" });
  expect(h.sent).toEqual([
    `urn:fixture:released:${D1.slice(-4)}`,
    `urn:fixture:released:${D2.slice(-4)}`,
  ]);
  expect(h.submitted).toEqual([D1, D2]);
});

test("an answer is claimed before reading, so a newer answer is never deleted", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "forged");
  h.hooks.submit = () => {
    h.hooks.submit = undefined;
    // The principal answers again while the first answer is with the engine.
    h.approve(D1);
  };
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: the engine did not accept the answer (approval-denied); answer again`,
  ]);
  expect(existsSync(h.answerFile(D1))).toBe(true);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(h.submitted).toEqual([D1, D1]);
});

test("an answer is never submitted twice, even when it is filed again", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const forged = h.answer(D1, "forged");
  h.writeAnswer(D1, forged);
  await h.adapter.pollApprovals();
  h.writeAnswer(D1, forged);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: removed an answer that was already submitted`,
  ]);
  expect(h.submitted).toEqual([D1]);
  expect(existsSync(h.answerFile(D1))).toBe(false);
  expect(await h.adapter.status(asked.id)).toEqual(asked);
});

test("an approve answer that the engine then refuses never reports go", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "refused-after");
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "approval-mismatch",
  });
  // The engine's refusal notice is still handed on.
  expect(h.sent).toEqual([`urn:fixture:refused:${D1.slice(-4)}`]);
});

test("a deny answer stops the proposal even though the engine sends the peer a refusal", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "deny");
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "approval-denied",
  });
  expect(h.sent).toEqual([`urn:fixture:refused:${D1.slice(-4)}`]);
  expect(readdirSync(h.approvals)).toEqual([]);
});

test("a submission that fails after the engine consumed it ends as unknown", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "undecided");
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  expect(h.sent).toEqual([]);
});

test("a proposal whose operation throws after the engine held it still follows that hold", async () => {
  const h = await harness();
  await h.adapter.propose("hold", { digest: D2, prompt: "May I send the first?" });
  const failed = await h.adapter.propose("throwAfterHold", {
    digest: D1,
    prompt: "May I send it?",
  });
  // The hold is not on the saved record yet, so it is neither presented nor reported as stopped.
  expect(failed).toEqual({
    id: failed.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  expect(existsSync(h.requestFile(D1))).toBe(false);
  expect(await h.adapter.status(failed.id)).toEqual(failed);
  // Once the engine saves its state the request is presented and the status asks for it.
  h.commit();
  expect(await h.adapter.status(failed.id)).toEqual({
    id: failed.id,
    outcome: "ask-principal",
    requestId: D1,
  });
  // An approved release is reported, never hidden behind the earlier error.
  h.approve(D1);
  expect(await h.adapter.status(failed.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [`urn:fixture:released:${D1.slice(-4)}`], delivery: "completed" },
  });
});

test.each([
  ["while the adapter runs", false],
  ["across a restart", true],
])("a throwing operation that holds an action again is tied to its own hold %s", async (_name, restart) => {
  const h = await harness();
  const first = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "deny");
  expect(await h.adapter.status(first.id)).toMatchObject({ reason: "approval-denied" });
  const again = await h.adapter.propose("throwAfterHold", {
    digest: D1,
    prompt: "May I send it?",
  });
  expect(again).toMatchObject({ outcome: "unknown", reason: "approval-outcome-unknown" });
  expect(await h.adapter.status(again.id)).toEqual(again);
  h.commit();
  const { adapter } = restart ? await harness({ root: h.root, engine: h.engine }) : h;
  // The action now has two holds on record: only the later one was made by this operation.
  const asked = { id: again.id, outcome: "ask-principal", requestId: D1 };
  expect(await adapter.status(again.id)).toEqual(asked);
  expect(await adapter.status(again.id)).toEqual(asked);
  expect(await adapter.status(first.id)).toMatchObject({ reason: "approval-denied" });
});

test("a hold left by a throwing operation keeps its own conversation across a restart", async () => {
  const h = await harness();
  const failed = await h.adapter.propose("throwAfterHold", {
    digest: D1,
    prompt: "May I send it?",
    conversation: "urn:fixture:earlier",
  });
  h.commit();
  expect(await h.adapter.status(failed.id)).toMatchObject({ outcome: "ask-principal" });
  h.approve(D1);
  h.hooks.hangAfter = true;
  void h.adapter.pollApprovals();
  await vi.waitFor(() => expect(h.submitted).toEqual([D1]));
  const restarted = await harness({ root: h.root, engine: restartEngine(h.engine, []) });
  expect(await restarted.adapter.status(failed.id)).toMatchObject({
    outcome: "go",
    receipt: { conversation: "urn:fixture:earlier" },
  });
});

test("a proposal whose operation throws without a new hold stops", async () => {
  const h = await harness();
  await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const failed = await h.adapter.propose("throw", {});
  expect(failed).toEqual({ id: failed.id, outcome: "stop", reason: "adapter-error" });
  h.approve(D1);
  await h.adapter.pollApprovals();
  expect(await h.adapter.status(failed.id)).toEqual(failed);
});

test("an answer filed under another digest is removed without being submitted", async () => {
  const h = await harness();
  const first = await h.adapter.propose("hold", { digest: D1, prompt: "May I send the first?" });
  const second = await h.adapter.propose("hold", { digest: D2, prompt: "May I send the second?" });
  h.writeAnswer(D2, answer(D1));
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D2}.answer.jws: removed an answer that names another action`,
  ]);
  expect(h.submitted).toEqual([]);
  expect(existsSync(h.answerFile(D2))).toBe(false);
  expect(await h.adapter.status(first.id)).toEqual(first);
  expect(await h.adapter.status(second.id)).toEqual(second);
});

test("a removed request is restored while its action is still pending", async () => {
  const h = await harness();
  await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const published = readFileSync(h.requestFile(D1), "utf8");
  unlinkSync(h.requestFile(D1));
  await h.adapter.pollApprovals();
  expect(readFileSync(h.requestFile(D1), "utf8")).toBe(published);
});

test("a restart after the engine held an action but before the status was saved", async () => {
  const h = await harness();
  // The operation parks D1 and the process stops before the adapter saves the outcome.
  void h.adapter.propose("hang", { digest: D1, prompt: "May I send it?" });
  await new Promise((resolve) => setTimeout(resolve, 20));
  const restarted = await harness({ root: h.root, engine: h.engine });
  const id = "urn:uuid:00000000-0000-4000-8000-000000000001";
  expect(await restarted.adapter.status(id)).toEqual({
    id,
    outcome: "ask-principal",
    requestId: D1,
  });
  restarted.approve(D1);
  expect(await restarted.adapter.status(id)).toMatchObject({ outcome: "go" });
});

test("statuses stay correct across a restart, before and after the release", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toEqual(asked);
  restarted.approve(D1);
  const released = await restarted.adapter.status(asked.id);
  expect(released).toMatchObject({ outcome: "go", receipt: { delivery: "completed" } });
  const again = await harness({ root: h.root, engine: h.engine });
  expect(await again.adapter.status(asked.id)).toEqual(released);
  expect(again.submitted).toEqual([]);
});

test("after a restart, waiting statuses are settled from the committed record by digest", async () => {
  const h = await harness();
  const released = await h.adapter.propose("hold", { digest: D1, prompt: "Release?" });
  const vanished = await h.adapter.propose("hold", { digest: D2, prompt: "Vanish?" });
  const refused = await h.adapter.propose("hold", { digest: digest(4), prompt: "Refuse?" });
  const unreleased = await h.adapter.propose("hold", { digest: digest(5), prompt: "Unsent?" });
  // The process stopped after the engine consumed these answers, before outcomes were saved.
  await h.runtime.submitApproval(h.answer(D1));
  await h.runtime.submitApproval(h.answer(digest(4), "refused-after"));
  await h.runtime.submitApproval(h.answer(digest(5), "permit-unreleased"));
  // D2 left the engine without any approval (expired, closed or stopped).
  h.pending.delete(D2);
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(released.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [`urn:fixture:released:${D1.slice(-4)}`], delivery: "unresolved" },
  });
  expect(await restarted.adapter.status(vanished.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-not-pending",
  });
  expect(await restarted.adapter.status(refused.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-mismatch",
  });
  // A permit without a release record is never a release.
  expect(await restarted.adapter.status(unreleased.id)).toMatchObject({
    outcome: "stop",
    reason: "not-authorised",
  });
  // Settled requests, private copies and answer markers are retired.
  expect(readdirSync(h.approvals)).toEqual([]);
  expect(readdirSync(join(h.stateDir, "presented"))).toEqual([]);
});

test("a re-held action gets a fresh request, never a stale copy", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000bb";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Old?" });
  h.approve(D1, "deny");
  expect(await h.adapter.status(first.id)).toMatchObject({ reason: "approval-denied" });
  const again = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "New?" });
  expect(again).toMatchObject({ outcome: "ask-principal", requestId: D1 });
  expect((await h.request(D1)).text).toBe("New?");
});

test("malformed and symlinked approvals entries are handled and valid approvals still proceed", async () => {
  const h = await harness();
  const outside = join(h.root, "outside.txt");
  writeFileSync(outside, "outside the approvals folder");
  const first = await h.adapter.propose("hold", { digest: D1, prompt: "May I send the first?" });
  const second = await h.adapter.propose("hold", { digest: D2, prompt: "May I send the second?" });
  // A symlinked answer is never followed; a symlinked request is replaced.
  symlinkSync(outside, h.answerFile(D1));
  unlinkSync(h.requestFile(D2));
  symlinkSync(outside, h.requestFile(D2));
  writeFileSync(join(h.approvals, `${digest(9)}.request.json`), "{not json");
  writeFileSync(join(h.approvals, "stray\u001b[2J.request.json"), "{}");
  mkdirSync(join(h.approvals, `${digest(10)}.answer.jws`));
  const notices = await h.adapter.pollApprovals();
  expect(notices).toEqual([
    `${D2}.request.json: replaced an entry that did not match the gate's signed request`,
    `${digest(10)}.answer.jws: removed an answer for an action that is not waiting`,
    `${D1}.answer.jws: removed an unreadable answer entry`,
  ]);
  expect(readFileSync(outside, "utf8")).toBe("outside the approvals folder");
  // The unreadable answer no longer blocks the principal from answering.
  expect(existsSync(h.answerFile(D1))).toBe(false);
  expect(h.claimed()).toEqual([]);
  expect(await h.adapter.status(first.id)).toEqual(first);
  h.approve(D2);
  expect(await h.adapter.status(second.id)).toMatchObject({ outcome: "go" });
  expect(h.submitted).toEqual([D2]);
});

// Review round 2.

test("an identical action held again and then dropped unanswered never reports go", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000dd";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send?" });
  h.approve(D1);
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  // The same action is proposed again: the engine parks it under the same digest.
  const second = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send?" });
  expect(second).toMatchObject({ outcome: "ask-principal", requestId: D1 });
  // It leaves the engine unanswered (a principal stop, a closed conversation or an expiry).
  h.pending.delete(D1);
  expect(await h.adapter.status(second.id)).toEqual({
    id: second.id,
    outcome: "stop",
    reason: "approval-not-pending",
  });
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  expect(h.sent).toEqual([`urn:fixture:released:${D1.slice(-4)}`]);
});

test("after a restart, an earlier approval of the same digest never settles a later hold", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000de";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send?" });
  h.approve(D1);
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  const second = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Again?" });
  h.pending.delete(D1);
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(second.id)).toEqual({
    id: second.id,
    outcome: "stop",
    reason: "approval-not-pending",
  });
});

test("a permit followed by a final release check refusal never reports go", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1, "permit-unreleased");
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "approval-mismatch",
  });
  expect(h.sent).toEqual([]);
});

test("rows appended before a failed state save are never evidence, and the answer is kept", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.failSave = true;
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: the submission failed; the answer is kept and retried`,
  ]);
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  // The approval, the permit and the release row exist, but past the saved checkpoint.
  expect(h.ledger.entries().map(({ record }) => record.type)).toEqual([
    "approval-requested",
    "approval",
    "authorisation-decision",
    "message-out",
  ]);
  expect(h.engine.saved.head?.seq).toBe(1);
  expect(h.sent).toEqual([]);
  expect(h.claimed()).toHaveLength(1);
  // Once the engine saves a checkpoint that covers those rows, the record settles the status.
  h.commit();
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [`urn:fixture:released:${D1.slice(-4)}`], delivery: "unresolved" },
  });
  expect(h.claimed()).toEqual([]);
  expect(h.submitted).toEqual([D1]);
});

test("after a failed state save and a restart at the old checkpoint, the answer is submitted again", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.failSave = true;
  await h.adapter.pollApprovals();
  expect(h.claimed()).toHaveLength(1);
  // The engine's saved state still waits for the answer; the appended rows are dropped.
  const engine = restartEngine(h.engine, [[D1, asked.id]]);
  const restarted = await harness({ root: h.root, engine });
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(restarted.submitted).toEqual([D1]);
  expect(restarted.sent).toEqual([`urn:fixture:released:${D1.slice(-4)}`]);
  expect(restarted.claimed()).toEqual([]);
});

test("a submission that throws keeps the answer and submits it again", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.throwOnce = true;
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: the submission failed; the answer is kept and retried`,
  ]);
  expect(h.claimed()).toHaveLength(1);
  const [marker] = readdirSync(join(h.stateDir, "answers"));
  expect(JSON.parse(readFileSync(join(h.stateDir, "answers", marker ?? ""), "utf8"))).toEqual({
    digest: D1,
    state: "in-flight",
  });
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(h.submitted).toEqual([D1]);
  expect(h.claimed()).toEqual([]);
});

test.each([
  ["while the adapter runs", false],
  ["after a restart", true],
])("an answer whose lookup failed is kept and submitted again %s", async (_name, restart) => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.lookupFails = true;
  const kept = [`${D1}.answer.jws: a lookup failed; the answer is kept and retried`];
  expect(await h.adapter.pollApprovals()).toEqual(kept);
  expect(await h.adapter.status(asked.id)).toEqual(asked);
  expect(h.claimed()).toHaveLength(1);
  // The approval row alone settles nothing while the same hold waits.
  const next = restart ? await harness({ root: h.root, engine: h.engine }) : h;
  next.hooks.lookupFails = true;
  expect(await next.adapter.pollApprovals()).toEqual(kept);
  expect(next.claimed()).toHaveLength(1);
  next.hooks.lookupFails = false;
  expect(await next.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(next.sent).toEqual([`urn:fixture:released:${D1.slice(-4)}`]);
  expect(next.claimed()).toEqual([]);
  // The next poll retires what was kept for the settled answer.
  expect(await next.adapter.pollApprovals()).toEqual([]);
  expect(readdirSync(join(next.stateDir, "answers"))).toEqual([]);
});

test("an answer whose lookup failed is retired when its hold closes", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.lookupFails = true;
  await h.adapter.pollApprovals();
  expect(h.claimed()).toHaveLength(1);
  h.pending.delete(D1);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "stop" });
  expect(h.claimed()).toEqual([]);
  expect(h.submitted).toEqual([D1]);
  expect(h.sent).toEqual([]);
});

test("an answer the engine never took is retired once the record closes its question", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.throwOnce = true;
  await h.adapter.pollApprovals();
  h.pending.delete(D1);
  await h.adapter.pollApprovals();
  // The record doesn't say yet what became of the question.
  expect(h.claimed()).toHaveLength(1);
  h.record({ type: "question-dropped", actionDigest: D2, reason: "expired" });
  h.commit();
  await h.adapter.pollApprovals();
  expect(h.claimed()).toHaveLength(1);
  h.record({ type: "question-dropped", actionDigest: D1, reason: "expired" });
  h.commit();
  await h.adapter.pollApprovals();
  expect(h.claimed()).toEqual([]);
  expect(readdirSync(join(h.stateDir, "answers"))).toEqual([]);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "stop" });
  expect(h.submitted).toEqual([]);
});

test("a record that does not verify against the saved checkpoint is never read", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  // The process stopped after the engine consumed the answer, before the outcome was saved.
  await h.runtime.submitApproval(h.answer(D1));
  const head = h.engine.saved.head;
  if (!head) throw new Error("no checkpoint");
  // The saved checkpoint names a head that the record does not reach.
  h.engine.saved.head = { seq: head.seq, hash: digest(77) };
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  h.engine.saved.head = { seq: head.seq + 1, hash: head.hash };
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "unknown" });
  // With the checkpoint the engine really saved, the record settles the status.
  h.engine.saved.head = head;
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
});

test("a restart right after an answer was claimed submits it", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  // The process stopped right after moving the answer out of its public name.
  renameSync(h.answerFile(D1), join(h.approvals, `.${D1}.${randomUUID()}.claimed`));
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(restarted.submitted).toEqual([D1]);
  expect(restarted.claimed()).toEqual([]);
});

test("a restart right after the submission marker submits an answer the engine never saw", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.hangBefore = true;
  void h.adapter.pollApprovals();
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(readdirSync(join(h.stateDir, "answers"))).toHaveLength(1);
  expect(h.claimed()).toHaveLength(1);
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(restarted.submitted).toEqual([D1]);
  expect(restarted.claimed()).toEqual([]);
});

test("a restart after the engine recorded a claimed answer settles it without resubmitting", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.approve(D1);
  h.hooks.hangAfter = true;
  void h.adapter.pollApprovals();
  await new Promise((resolve) => setTimeout(resolve, 20));
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [`urn:fixture:released:${D1.slice(-4)}`] },
  });
  expect(restarted.submitted).toEqual([]);
  expect(restarted.claimed()).toEqual([]);
  expect(readdirSync(join(h.stateDir, "answers"))).toEqual([]);
});

test("an answer to an older signed request is refused after a re-hold with revised text", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000ee";
  await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send the old terms?" });
  const old = readFileSync(h.requestFile(D1), "utf8");
  const revised = await h.adapter.propose("hold", {
    conversation,
    digest: D1,
    prompt: "Send the revised terms?",
  });
  expect((await h.request(D1)).text).toBe("Send the revised terms?");
  // The principal answers the earlier signed request, put back in the folder by a group writer.
  h.writeAnswer(D1, answer(D1, "approve", requestHash(old)));
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: removed an answer to another issuance of the request`,
  ]);
  expect(h.submitted).toEqual([]);
  expect(await h.adapter.status(revised.id)).toEqual(revised);
  const current = requestHash(readFileSync(h.requestFile(D1), "utf8"));
  expect(current).not.toBe(requestHash(old));
  expect(answerBinding(h.answer(D1))).toBe(current);
  h.approve(D1);
  expect(await h.adapter.status(revised.id)).toMatchObject({ outcome: "go" });
});

test("statuses saved by earlier versions keep following their request after a restart", async () => {
  const h = await harness();
  const unlinked = await h.adapter.propose("hold", { digest: D1, prompt: "First?" });
  const unscoped = await h.adapter.propose("hold", { digest: D2, prompt: "Second?" });
  const file = (id: string) => join(h.stateDir, "proposals", id);
  // Before links: the digest only in `result.requestId`. Round one: a link with no position.
  writeFileSync(file(unlinked.id), JSON.stringify({ conversation: unlinked.id, result: unlinked }));
  writeFileSync(
    file(unscoped.id),
    JSON.stringify({ conversation: unscoped.id, result: unscoped, link: D2 }),
  );
  const restarted = await harness({ root: h.root, engine: h.engine });
  restarted.approve(D1);
  restarted.approve(D2, "deny");
  expect(await restarted.adapter.status(unlinked.id)).toMatchObject({ outcome: "go" });
  expect(await restarted.adapter.status(unscoped.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-denied",
  });
});

test("an answer filed again in another encoding is still a duplicate", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const forged = h.answer(D1, "forged");
  h.writeAnswer(D1, forged);
  await h.adapter.pollApprovals();
  h.writeAnswer(D1, `${forged}\n`);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: removed an answer that was already submitted`,
  ]);
  // A segment that is not the canonical encoding of its bytes is not a compact JWS.
  const [header, payload] = forged.split(".");
  h.writeAnswer(D1, `${header}.${payload}.c2l`);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: removed an answer that is not a compact JWS`,
  ]);
  expect(h.submitted).toEqual([D1]);
  expect(await h.adapter.status(asked.id)).toEqual(asked);
});

test("separate answers rejected during status checks each leave a notice even with identical text", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  for (const raw of ["first", "second"]) {
    h.writeAnswer(D1, raw);
    expect(await h.adapter.status(asked.id)).toEqual(asked);
    expect(existsSync(h.answerFile(D1))).toBe(false);
  }
  const notice = `${D1}.answer.jws: removed an answer that is not a compact JWS`;
  expect(await h.adapter.pollApprovals()).toEqual([notice, notice]);
  expect(await h.adapter.pollApprovals()).toEqual([]);
  expect(h.submitted).toEqual([]);
});

test("repeated status checks report a persistent publication failure once per poll", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  unlinkSync(h.requestFile(D1));
  mkdirSync(join(h.requestFile(D1), "keep"), { recursive: true });
  await h.adapter.status(asked.id);
  await h.adapter.status(asked.id);
  const failure = `${D1}.request.json: the approval request could not be published`;
  expect(await h.adapter.pollApprovals()).toEqual([failure]);
  expect(await h.adapter.pollApprovals()).toEqual([failure]);
});

test("an unremovable answer is one persistent failure until it is actually removed", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  // Both the current answer (claimed before reading) and a stale answer are nonempty directories.
  for (const id of [D1, D2]) mkdirSync(join(h.answerFile(id), "keep"), { recursive: true });
  await h.adapter.status(asked.id);
  await h.adapter.status(asked.id);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D2}.answer.jws: could not be removed`,
    `${D1}.answer.jws: could not be removed`,
  ]);
  expect(h.claimed()).toHaveLength(1);
  for (const entry of [h.answerFile(D2), join(h.approvals, h.claimed()[0] as string)])
    rmSync(join(entry, "keep"), { recursive: true });
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D2}.answer.jws: removed an answer for an action that is not waiting`,
    `${D1}.answer.jws: removed an unreadable answer entry`,
  ]);
  expect(h.claimed()).toEqual([]);
  expect(h.submitted).toEqual([]);
});

test("status retains the latest 128 notices and reports omissions without truncating the poll itself", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const stale = (id: string) =>
    `${id}.answer.jws: removed an answer for an action that is not waiting`;
  h.writeAnswer(D2, "stale");
  await h.adapter.status(asked.id);
  for (let n = 3; n <= 130; n++) h.writeAnswer(digest(n), "stale");
  await h.adapter.status(asked.id);
  h.writeAnswer(digest(131), "stale");
  await h.adapter.status(asked.id);
  h.writeAnswer(digest(132), "stale");
  const notices = await h.adapter.pollApprovals();
  expect(notices[0]).toBe("2 earlier approval notices omitted");
  expect(notices).toHaveLength(1 + 128 + 1);
  expect(notices).not.toContain(stale(D2));
  expect(notices.slice(-2)).toEqual([stale(digest(131)), stale(digest(132))]);
  expect(await h.adapter.pollApprovals()).toEqual([]);
});

test("startup also bounds notices about unrecoverable legacy statuses", async () => {
  const h = await harness();
  for (let n = 1; n <= 129; n++) {
    const id = `urn:uuid:${randomUUID()}`;
    const result = { id, outcome: "ask-principal", requestId: digest(n) };
    writeFileSync(join(h.stateDir, "proposals", id), JSON.stringify({ conversation: id, result }));
  }
  const restarted = await harness({ root: h.root, engine: h.engine });
  await restarted.adapter.ready;
  const notices = await restarted.adapter.pollApprovals();
  expect(notices[0]).toBe("1 earlier approval notice omitted");
  expect(notices).toHaveLength(129);
  for (const notice of notices.slice(1)) expect(notice).toContain("the status is unknown");
  expect(await restarted.adapter.pollApprovals()).toEqual([]);
});

test("a failed poll keeps notices for entries already removed", async () => {
  const h = await harness();
  await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D2, "stale");
  // Reading the private marker directory fails after the stale answer is swept.
  const markers = join(h.stateDir, "answers");
  renameSync(markers, `${markers}.bak`);
  await expect(h.adapter.pollApprovals()).rejects.toMatchObject({ code: "ENOENT" });
  expect(existsSync(h.answerFile(D2))).toBe(false);
  renameSync(`${markers}.bak`, markers);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D2}.answer.jws: removed an answer for an action that is not waiting`,
  ]);
  expect(await h.adapter.pollApprovals()).toEqual([]);
});

test("an approved action that the engine holds again gets a new request and the right notice", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const before = await h.request(D1);
  h.approve(D1, "reheld");
  expect(await h.adapter.status(asked.id)).toEqual(asked);
  expect(await h.adapter.status(asked.id)).toEqual(asked);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: the action was approved and held again; answer the new request`,
  ]);
  expect(await h.adapter.pollApprovals()).toEqual([]);
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "ask-principal",
    requestId: D1,
  });
  const after = await h.request(D1);
  expect(after.occurrence).toBeGreaterThan(before.occurrence);
  expect(after.issuance).not.toBe(before.issuance);
  h.approve(D1);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
});

test("leftover claims, stale answers and answer markers are retired", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const answered = h.answer(D1);
  h.writeAnswer(D1, answered);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  // A claim and an answer left for an action that is no longer waiting.
  writeFileSync(join(h.approvals, `.${D1}.${randomUUID()}.claimed`), answered);
  h.writeAnswer(D1, answered);
  expect(await h.adapter.pollApprovals()).toEqual([
    `${D1}.answer.jws: removed an answer for an action that is not waiting`,
  ]);
  expect(readdirSync(h.approvals)).toEqual([]);
  expect(readdirSync(join(h.stateDir, "answers"))).toEqual([]);
  expect(h.submitted).toEqual([D1]);
});

// Review round 3.

test("after a same-digest re-hold whose save failed, an answer to the old request waits", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000f1";
  const asked = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Old?" });
  const old = readFileSync(h.requestFile(D1), "utf8");
  // The engine parks the same action again in memory, appends its row, and the save fails.
  h.park(D1, conversation);
  h.writeAnswer(D1, answer(D1, "approve", requestHash(old)));
  unlinkSync(h.requestFile(D1));
  expect(await h.adapter.pollApprovals()).toEqual([]);
  // Nothing is submitted or published, and the answer stays where the principal put it.
  expect(h.submitted).toEqual([]);
  expect(existsSync(h.requestFile(D1))).toBe(false);
  expect(existsSync(h.answerFile(D1))).toBe(true);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "ask-principal" });
  // A restart at the saved checkpoint drops the replacement hold: the answer then applies.
  const restarted = await harness({
    root: h.root,
    engine: restartEngine(h.engine, [[D1, conversation]]),
  });
  // The answer the principal filed for the old request is still there and now applies.
  expect(await restarted.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(restarted.submitted).toEqual([D1]);
});

test("a changed interior row is never evidence when the checkpoint advances", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  // The engine records an approval and a permit, but no release, and saves.
  await h.runtime.submitApproval(h.answer(D1, "permit-unreleased"));
  // A row past the checkpoint keeps the record unsettled while the adapter verifies it.
  h.record({ type: "unrelated" });
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "unknown" });
  // The permit row is rewritten as a release row, then the checkpoint advances.
  const rows = h.ledger.entries() as LedgerEntry[];
  const index = rows.findIndex(({ record }) => record.type === "authorisation-decision");
  const approval = rows.find(({ record }) => record.type === "approval")?.record.id;
  const row = rows[index];
  if (!row || typeof approval !== "string") throw new Error("fixture rows missing");
  rows[index] = {
    ...row,
    record: {
      type: "message-out",
      id: "urn:fixture:forged",
      approvalBinding: { approval, approvals: [approval], intentDigest: D1 },
    },
  };
  h.commit();
  const status = await h.adapter.status(asked.id);
  expect(status.outcome).not.toBe("go");
  expect(status).toMatchObject({ outcome: "unknown", reason: "approval-outcome-unknown" });
});

test("an earlier version's status is not migrated when its digest was held twice", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000f2";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send?" });
  h.approve(D1);
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  const second = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Again?" });
  const file = join(h.stateDir, "proposals", second.id);
  writeFileSync(file, JSON.stringify({ conversation, result: second }));
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(second.id)).toMatchObject({ outcome: "unknown" });
  expect(await restarted.adapter.pollApprovals()).toEqual([
    `${second.id}: an earlier version's status cannot be tied to one hold of ${D1}; the status is unknown`,
  ]);
  expect(await restarted.adapter.status(second.id)).toEqual({
    id: second.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  restarted.approve(D1);
  expect(await restarted.adapter.status(second.id)).toMatchObject({ outcome: "unknown" });
});

test("a later hold of the same digest is never followed from the record alone", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000f3";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Send?" });
  // The engine records an approval and a permit for the first hold but releases nothing;
  // the adapter stopped before saving that outcome.
  await h.runtime.submitApproval(h.answer(D1, "permit-unreleased"));
  // A separate proposal holds the same action again and that hold is released.
  const second = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Again?" });
  h.approve(D1);
  expect(await h.adapter.status(second.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(first.id)).toEqual({
    id: first.id,
    outcome: "stop",
    reason: "not-authorised",
  });
});

test("a release row whose approval is in the row before it is a release", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.hooks.ownRow = true;
  h.approve(D1);
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  const again = await harness({ root: h.root, engine: h.engine });
  expect(await again.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
});

test.each([
  false,
  true,
])("a release row with another approval id or another digest is never a release (own row: %s)", async (ownRow) => {
  for (const binding of [
    { approval: "urn:uuid:00000000-0000-4000-8000-00000000abcd" },
    { intentDigest: D2 },
  ]) {
    const h = await harness();
    h.hooks.ownRow = ownRow;
    const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
    h.hooks.binding = binding;
    h.approve(D1);
    const status = await h.adapter.status(asked.id);
    expect(status.outcome).not.toBe("go");
    expect(status).toEqual({ id: asked.id, outcome: "stop", reason: "not-authorised" });
    // The same holds when the record settles the status after a restart.
    const again = await harness({ root: h.root, engine: h.engine });
    expect(await again.adapter.status(asked.id)).toEqual(status);
  }
});

test.each([
  ["stale-data", "stale-data"],
  ["a reason the adapter does not know", "not-authorised"],
])("a release that was stopped after its row is never a release (%s)", async (abort, reason) => {
  // Both when the engine answers and when the adapter stopped before it saved the outcome.
  for (const hangAfter of [false, true]) {
    const h = await harness();
    const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
    Object.assign(h.hooks, { abort, hangAfter });
    h.approve(D1);
    const stopped = { id: asked.id, outcome: "stop", reason };
    if (hangAfter) {
      void h.adapter.status(asked.id);
      await vi.waitFor(() => expect(h.submitted).toEqual([D1]));
    } else expect(await h.adapter.status(asked.id)).toEqual(stopped);
    const again = await harness({ root: h.root, engine: h.engine });
    expect(await again.adapter.status(asked.id)).toEqual(stopped);
  }
});

test("the adapter refuses a runtime with a record mirror", async () => {
  const h = await harness();
  const runtime = Object.assign(Object.create(h.runtime), {
    hasRecordMirror: true,
  }) as AgentRuntime;
  expect(recordMirror(runtime)).toBe(true);
  expect(recordMirror(h.runtime)).toBe(false);
  expect(
    () =>
      new Adapter({
        runtime,
        stateDir: join(h.root, "other"),
        approvals: h.approvals,
        prompts: new Map(),
        operations: new Map(),
        carry: async () => [],
        requestKey: gateKeySync,
        ledger: h.ledger,
        checkpoint: () => h.engine.saved.head,
      }),
  ).toThrow(/record mirror/);
});

test("a request named by a retained answer survives until a restart restores its hold", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000f4";
  // A hold that no proposal awaits (for example one raised while handling a peer message).
  h.park(D1, conversation);
  h.commit();
  h.sink.emit({
    part: "principal",
    kind: "ask-principal",
    actionDigest: D1,
    chat: { who: "agent", text: "May I send it?" },
    caption: "prompt",
  });
  await h.adapter.pollApprovals();
  const request = readFileSync(h.requestFile(D1), "utf8");
  h.approve(D1);
  h.hooks.failSave = true;
  await h.adapter.pollApprovals();
  // The engine dropped the hold in memory; its saved state still waits for the answer.
  expect(h.pending.has(D1)).toBe(false);
  await h.adapter.pollApprovals();
  await h.adapter.pollApprovals();
  expect(h.claimed()).toHaveLength(1);
  expect(readFileSync(h.requestFile(D1), "utf8")).toBe(request);
  expect(readdirSync(join(h.stateDir, "presented"))).toEqual([D1]);
  const restarted = await harness({
    root: h.root,
    engine: restartEngine(h.engine, [[D1, conversation]]),
  });
  await restarted.adapter.pollApprovals();
  expect(restarted.submitted).toEqual([D1]);
  expect(restarted.sent).toEqual([`urn:fixture:released:${D1.slice(-4)}`]);
  expect(restarted.claimed()).toEqual([]);
});

test("answerDigest reads only a well-formed compact payload", () => {
  expect(answerDigest(answer(D1))).toBe(D1);
  expect(answerDigest("not-a-jws")).toBeUndefined();
  expect(answerDigest("a.!!!.c")).toBeUndefined();
  expect(answerDigest(`a.${Buffer.from("[1]").toString("base64url")}.c`)).toBeUndefined();
});
