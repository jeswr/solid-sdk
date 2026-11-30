// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import { testKey } from "@jeswr/agent-reference/reference/keys";
import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
import type { LedgerEntry } from "@jeswr/agent-reference/store/ledger";
import type { TraceSink } from "@jeswr/agent-reference/trace/recorder";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { afterEach, expect, test } from "vitest";
import { Adapter, approvalPrompts } from "../src/adapter.js";
import { answerDigest, verifyRequest } from "../src/approvals.js";

// Synthetic, fictional identities and digests only.
const digest = (n: number) => `sha-256:${n.toString(16).padStart(64, "0")}`;
const D1 = digest(1);
const D2 = digest(2);
const TRUST = digest(3);
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

type Decision = "approve" | "deny" | "forged" | "refused-after" | "undecided";
/** A compact JWS-shaped answer. The fake runtime decides; the adapter only reads the digest. */
const answer = (actionDigest: string, decision: Decision = "approve", nonce = 0) =>
  `eyJhbGciOiJFZERTQSJ9.${Buffer.from(JSON.stringify({ actionDigest, decision, nonce })).toString("base64url")}.c2ln`;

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
  ledger: LedgerEntry[];
}

async function harness(existing?: { root: string; engine: Engine }) {
  const root = existing?.root ?? mkdtempSync(join(tmpdir(), "gate-adapter-flow-"));
  if (!existing) roots.push(root);
  const stateDir = join(root, "state");
  const approvals = join(root, "approvals");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  mkdirSync(approvals, { recursive: true, mode: 0o700 });
  gateKeySync = await gateKey;
  const engine: Engine = existing?.engine ?? { pending: new Map(), ledger: [] };
  const { pending, ledger } = engine;
  const record = (fields: Record<string, unknown>) =>
    ledger.push({
      seq: ledger.length + 1,
      at: "2026-01-01T00:00:00Z",
      prev: "",
      hash: digest(1000 + ledger.length),
      record: { type: "unknown", ...fields },
    });
  const submitted: string[] = [];
  const sent: string[] = [];
  const hooks: { submit?: (digest: string) => void } = {};
  const { prompts, sink } = approvalPrompts(undefined, stateDir);
  const runtime = {
    identity: { actor: "https://gate.example/#actor", party: "https://gate.example/#principal" },
    pendingApprovals: () =>
      [...pending].map(([actionDigest, conversation]) => ({
        actionDigest,
        conversation,
        intent: {},
      })),
    paymentApprovalBinding: () => undefined,
    recordHead: () => ({ seq: ledger.length, hash: digest(999 + ledger.length) }),
    admittedFacts: () => [],
    async receive() {
      return { disposition: "accepted", decisions: [], outbound: [] } satisfies StepResult;
    },
    async submitApproval(jws: string): Promise<StepResult> {
      const payload = JSON.parse(Buffer.from(jws.split(".")[1] ?? "", "base64url").toString());
      const held: string = payload.actionDigest;
      const decision: Decision = payload.decision;
      submitted.push(held);
      hooks.submit?.(held);
      const conversation = pending.get(held);
      if (!conversation || decision === "forged")
        return { disposition: "rejected", reason: "approval-denied", decisions: [], outbound: [] };
      pending.delete(held);
      record({
        type: "approval",
        actionDigest: held,
        decision: decision === "deny" ? "deny" : "approve",
      });
      if (decision === "undecided") throw new Error("simulated failure after consumption");
      if (decision === "approve")
        record({ type: "authorisation-decision", actionDigest: held, outcome: "permit" });
      if (decision === "refused-after")
        record({
          type: "authorisation-decision",
          actionDigest: held,
          outcome: "deny",
          reason: "approval-mismatch",
        });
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
      pending.set(held, conversation);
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
  let n = 0;
  const adapter = new Adapter({
    runtime,
    stateDir,
    approvals,
    prompts,
    operations: new Map([
      ["hold", hold],
      ["hang", hang],
    ]),
    carry: async (_runtime, out) => {
      sent.push(out.id);
      return [];
    },
    requestKey: await gateKey,
    ledger: { entries: () => ledger },
    newProposalId: () =>
      `urn:uuid:00000000-0000-4000-8000-${String(++n + (existing ? 100 : 0)).padStart(12, "0")}`,
  });
  const requestFile = (id: string) => join(approvals, `${id}.request.json`);
  const answerFile = (id: string) => join(approvals, `${id}.answer.jws`);
  return {
    root,
    adapter,
    engine,
    pending,
    ledger,
    record,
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
    request: (id: string) => verifyRequest(readFileSync(requestFile(id), "utf8"), id, gateKeySync),
    writeAnswer: (id: string, jws: string) => writeFileSync(answerFile(id), jws),
    claimed: () => readdirSync(approvals).filter((entry) => entry.endsWith(".claimed")),
  };
}
let gateKeySync: Awaited<typeof gateKey>;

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
  h.writeAnswer(D2, answer(D2));
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { conversation: asked.id, delivery: "completed", head: { seq: 2 } },
  });
  expect(h.submitted).toEqual([D2]);
  expect(h.sent).toEqual([`urn:fixture:released:${D2.slice(-4)}`]);
  expect(await h.adapter.status(missing.id)).toMatchObject({ reason: "approval-prompt-missing" });
});

test("a prompt-less hold is presented later when the gate prompts for the same action", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000cc";
  const missing = await h.adapter.propose("hold", { conversation, digest: D1 });
  expect(missing).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  const prompted = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Now?" });
  expect(prompted).toMatchObject({ outcome: "ask-principal", requestId: D1 });
  // The engine still held the first proposal's action, so its status follows the request.
  expect(await h.adapter.status(missing.id)).toEqual({
    id: missing.id,
    outcome: "ask-principal",
    requestId: D1,
  });
  h.writeAnswer(D1, answer(D1));
  expect(await h.adapter.status(missing.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(prompted.id)).toMatchObject({ outcome: "go" });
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
  h.writeAnswer(D2, answer(D2, "deny"));
  expect(await h.adapter.status(second.id)).toMatchObject({ reason: "approval-denied" });
  expect(await h.adapter.status(first.id)).toEqual(first);
  expect(await h.adapter.status(sending.id)).toEqual(sending);
  h.writeAnswer(D1, answer(D1));
  expect(await h.adapter.status(first.id)).toMatchObject({ outcome: "go" });
  expect(await h.adapter.status(sending.id)).toEqual(sending);
  expect(await h.adapter.status(second.id)).toMatchObject({ reason: "approval-denied" });
});

test("a release is dispatched and recorded even if the request file is removed meanwhile", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1));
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
  h.writeAnswer(D1, answer(D1));
  h.writeAnswer(D2, answer(D2));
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
  h.writeAnswer(D1, answer(D1, "forged"));
  h.hooks.submit = () => {
    h.hooks.submit = undefined;
    // The principal answers again while the first answer is with the engine.
    h.writeAnswer(D1, answer(D1));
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
  const forged = answer(D1, "forged");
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
  h.writeAnswer(D1, answer(D1, "refused-after"));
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
  h.writeAnswer(D1, answer(D1, "deny"));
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
  h.writeAnswer(D1, answer(D1, "undecided"));
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  expect(h.sent).toEqual([]);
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
  restarted.writeAnswer(D1, answer(D1));
  expect(await restarted.adapter.status(id)).toMatchObject({ outcome: "go" });
});

test("statuses stay correct across a restart, before and after the release", async () => {
  const h = await harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(asked.id)).toEqual(asked);
  restarted.writeAnswer(D1, answer(D1));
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
  const undecided = await h.adapter.propose("hold", { digest: digest(5), prompt: "Unknown?" });
  // The process stopped after the engine consumed these answers, before outcomes were saved.
  await h.runtime.submitApproval(answer(D1));
  await h.runtime.submitApproval(answer(digest(4), "refused-after"));
  await h.runtime.submitApproval(answer(digest(5), "undecided")).catch(() => undefined);
  // D2 left the engine without any approval (expired, closed or stopped).
  h.pending.delete(D2);
  const restarted = await harness({ root: h.root, engine: h.engine });
  expect(await restarted.adapter.status(released.id)).toMatchObject({
    outcome: "go",
    receipt: { messages: [], delivery: "unresolved" },
  });
  expect(await restarted.adapter.status(vanished.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-not-pending",
  });
  expect(await restarted.adapter.status(refused.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-mismatch",
  });
  expect(await restarted.adapter.status(undecided.id)).toMatchObject({
    outcome: "unknown",
    reason: "approval-outcome-unknown",
  });
  // Settled requests and private copies are retired.
  expect(readdirSync(h.approvals)).toEqual([]);
  expect(readdirSync(join(h.stateDir, "presented"))).toEqual([]);
});

test("a re-held action gets a fresh request, never a stale copy", async () => {
  const h = await harness();
  const conversation = "urn:uuid:00000000-0000-4000-8000-0000000000bb";
  const first = await h.adapter.propose("hold", { conversation, digest: D1, prompt: "Old?" });
  h.writeAnswer(D1, answer(D1, "deny"));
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
    `${D1}.answer.jws: removed an unreadable answer entry`,
  ]);
  expect(readFileSync(outside, "utf8")).toBe("outside the approvals folder");
  // The unreadable answer no longer blocks the principal from answering.
  expect(existsSync(h.answerFile(D1))).toBe(false);
  expect(h.claimed()).toEqual([]);
  expect(await h.adapter.status(first.id)).toEqual(first);
  h.writeAnswer(D2, answer(D2));
  expect(await h.adapter.status(second.id)).toMatchObject({ outcome: "go" });
  expect(h.submitted).toEqual([D2]);
});

test("answerDigest reads only a well-formed compact payload", () => {
  expect(answerDigest(answer(D1))).toBe(D1);
  expect(answerDigest("not-a-jws")).toBeUndefined();
  expect(answerDigest("a.!!!.c")).toBeUndefined();
  expect(answerDigest(`a.${Buffer.from("[1]").toString("base64url")}.c`)).toBeUndefined();
});
