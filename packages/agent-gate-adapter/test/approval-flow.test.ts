// AUTHORED-BY Claude Opus 5.5 (Brief 60-80a)
/** biome-ignore-all lint/style/useNodejsImportProtocol: agent layer requires bare specifiers. */

import type {
  AgentRuntime,
  OutboundMessage,
  StepResult,
} from "@jeswr/agent-reference/runtime/agent";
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
import { answerDigest } from "../src/approvals.js";

// Synthetic, fictional identities and digests only.
const digest = (n: number) => `sha-256:${n.toString(16).padStart(64, "0")}`;
const D1 = digest(1);
const D2 = digest(2);
const TRUST = digest(3);
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/** A compact JWS-shaped answer. The fake runtime decides; the adapter only reads the digest. */
const answer = (actionDigest: string, decision: "approve" | "deny" | "forged" = "approve") =>
  `eyJhbGciOiJFZERTQSJ9.${Buffer.from(JSON.stringify({ actionDigest, decision })).toString("base64url")}.c2ln`;

const message = (id: string, conversation: string) =>
  ({
    id,
    conversation,
    kind: "request",
    endpoints: [],
    wire: {},
    message: {},
  }) as unknown as OutboundMessage;

function harness(existing?: { root: string; pending: Map<string, string> }) {
  const root = existing?.root ?? mkdtempSync(join(tmpdir(), "gate-adapter-flow-"));
  if (!existing) roots.push(root);
  const stateDir = join(root, "state");
  const approvals = join(root, "approvals");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  mkdirSync(approvals, { recursive: true, mode: 0o700 });
  /** Pending approvals in the fake engine: digest to conversation. */
  const pending = existing?.pending ?? new Map<string, string>();
  const submitted: string[] = [];
  const sent: string[] = [];
  const hooks: { submit?: (digest: string) => void } = {};
  const { prompts, sink } = approvalPrompts();
  const runtime = {
    identity: { actor: "https://gate.example/#actor", party: "https://gate.example/#principal" },
    pendingApprovals: () =>
      [...pending].map(([actionDigest, conversation]) => ({
        actionDigest,
        conversation,
        intent: {},
      })),
    paymentApprovalBinding: () => undefined,
    recordHead: () => ({ seq: 7, hash: digest(7) }),
    admittedFacts: () => [],
    async receive() {
      return { disposition: "accepted", decisions: [], outbound: [] } satisfies StepResult;
    },
    async submitApproval(jws: string): Promise<StepResult> {
      const payload = JSON.parse(Buffer.from(jws.split(".")[1] ?? "", "base64url").toString());
      submitted.push(payload.actionDigest);
      const conversation = pending.get(payload.actionDigest);
      hooks.submit?.(payload.actionDigest);
      if (!conversation || payload.decision === "forged")
        return { disposition: "rejected", reason: "approval-denied", decisions: [], outbound: [] };
      pending.delete(payload.actionDigest);
      // A deny still lets the engine send the peer a refusal notice.
      const kind = payload.decision === "deny" ? "refused" : "released";
      return {
        disposition: payload.decision === "deny" ? "local" : "accepted",
        decisions: [],
        outbound: [message(`urn:fixture:${kind}:${payload.actionDigest.slice(-4)}`, conversation)],
      };
    },
  } as unknown as AgentRuntime;

  /** An installed operation that holds an action, emitting gate events through the sink. */
  const hold = async (input: Record<string, unknown>, id: string): Promise<StepResult> => {
    const held = String(input.digest);
    const emit: TraceSink["emit"] = (event) => sink.emit(event);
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
    pending.set(held, id);
    return { disposition: "accepted", decisions: [], outbound: [], conversation: id };
  };
  let n = 0;
  const adapter = new Adapter({
    runtime,
    stateDir,
    approvals,
    prompts,
    operations: new Map([["hold", hold]]),
    carry: async (_runtime, out) => {
      sent.push(out.id);
      return [];
    },
    newProposalId: () =>
      `urn:uuid:00000000-0000-4000-8000-${String(++n + (existing ? 100 : 0)).padStart(12, "0")}`,
  });
  const requestFile = (id: string) => join(approvals, `${id}.request.json`);
  const answerFile = (id: string) => join(approvals, `${id}.answer.jws`);
  return {
    root,
    adapter,
    pending,
    prompts,
    sink,
    submitted,
    sent,
    hooks,
    approvals,
    stateDir,
    requestFile,
    answerFile,
    writeAnswer: (id: string, jws: string) => writeFileSync(answerFile(id), jws),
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
  const h = harness();
  const proposal = await h.adapter.propose("hold", {
    digest: D1,
    prompt: "Add key fingerprint for a peer-named party?",
    promptDigest: TRUST,
  });
  expect(proposal).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  expect(existsSync(h.requestFile(D1))).toBe(false);
  for (const entry of readdirSync(h.approvals))
    expect(readFileSync(join(h.approvals, entry), "utf8")).not.toContain("fingerprint");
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
});

test("an unbound prompt is ignored even when it directly follows the held decision", async () => {
  const h = harness();
  const proposal = await h.adapter.propose("hold", {
    digest: D1,
    prompt: "Peer-chosen text",
    promptDigest: null,
  });
  expect(proposal).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  expect(existsSync(h.requestFile(D1))).toBe(false);
});

test("one prompt-less pending approval fails closed alone and later approvals proceed", async () => {
  const h = harness();
  const missing = await h.adapter.propose("hold", { digest: D1 });
  expect(missing).toMatchObject({ outcome: "stop", reason: "approval-prompt-missing" });
  const asked = await h.adapter.propose("hold", { digest: D2, prompt: "May I send it?" });
  expect(asked).toEqual({ id: asked.id, outcome: "ask-principal", requestId: D2 });
  expect(JSON.parse(readFileSync(h.requestFile(D2), "utf8"))).toMatchObject({
    id: D2,
    conversation: asked.id,
    text: "May I send it?",
  });
  expect(await h.adapter.status(missing.id)).toMatchObject({ reason: "approval-prompt-missing" });
  h.writeAnswer(D2, answer(D2));
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { conversation: asked.id, delivery: "completed", head: { seq: 7 } },
  });
  expect(h.submitted).toEqual([D2]);
  expect(h.sent).toEqual([`urn:fixture:released:${D2.slice(-4)}`]);
  expect(await h.adapter.status(missing.id)).toMatchObject({ reason: "approval-prompt-missing" });
});

test("a release is dispatched and recorded even if the request file is removed meanwhile", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1));
  h.hooks.submit = () => unlinkSync(h.requestFile(D1));
  expect(await h.adapter.status(asked.id)).toMatchObject({
    outcome: "go",
    receipt: { delivery: "completed", messages: [`urn:fixture:released:${D1.slice(-4)}`] },
  });
  expect(h.sent).toHaveLength(1);
  expect(existsSync(h.requestFile(D1))).toBe(false);
});

test("a release survives the answer file disappearing during submission", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1));
  h.hooks.submit = () => unlinkSync(h.answerFile(D1));
  expect(await h.adapter.status(asked.id)).toMatchObject({ outcome: "go" });
  expect(h.sent).toHaveLength(1);
});

test("a removed request is restored while its action is still pending", async () => {
  const h = harness();
  await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const published = readFileSync(h.requestFile(D1), "utf8");
  unlinkSync(h.requestFile(D1));
  await h.adapter.pollApprovals();
  expect(readFileSync(h.requestFile(D1), "utf8")).toBe(published);
});

test("statuses stay correct across a restart, before and after the release", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const restarted = harness({ root: h.root, pending: h.pending });
  expect(await restarted.adapter.status(asked.id)).toEqual(asked);
  restarted.writeAnswer(D1, answer(D1));
  const released = await restarted.adapter.status(asked.id);
  expect(released).toMatchObject({ outcome: "go", receipt: { delivery: "completed" } });
  const again = harness({ root: h.root, pending: h.pending });
  expect(await again.adapter.status(asked.id)).toEqual(released);
  expect(again.submitted).toEqual([]);
});

test("a deny answer stops the proposal even though the engine sends the peer a refusal", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1, "deny"));
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "approval-denied",
  });
  expect(h.sent).toEqual([`urn:fixture:refused:${D1.slice(-4)}`]);
  expect(existsSync(h.answerFile(D1))).toBe(false);
  expect(existsSync(h.requestFile(D1))).toBe(false);
});

test("a refused answer is removed and the request keeps waiting", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1, "forged"));
  expect(await h.adapter.status(asked.id)).toEqual(asked);
  expect(existsSync(h.answerFile(D1))).toBe(false);
  expect(existsSync(h.requestFile(D1))).toBe(true);
});

test("an answer filed under another digest is removed without being submitted", async () => {
  const h = harness();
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

test("an answer whose submission fails after the engine consumed it ends as interrupted", async () => {
  const h = harness();
  const asked = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  h.writeAnswer(D1, answer(D1));
  h.hooks.submit = (id) => {
    h.pending.delete(id);
    throw new Error("simulated failure after consumption");
  };
  expect(await h.adapter.status(asked.id)).toEqual({
    id: asked.id,
    outcome: "stop",
    reason: "interrupted",
  });
  expect(h.sent).toEqual([]);
});

test("a restart after an interrupted submission reports it, and a vanished request is not pending", async () => {
  const h = harness();
  const interrupted = await h.adapter.propose("hold", { digest: D1, prompt: "May I send it?" });
  const vanished = await h.adapter.propose("hold", { digest: D2, prompt: "May I send that?" });
  // The process stopped after the engine consumed D1's answer, before the outcome was saved.
  writeFileSync(join(h.stateDir, "consuming", D1), "");
  h.pending.delete(D1);
  // D2 left the engine some other way (expired, closed or stopped).
  h.pending.delete(D2);
  const restarted = harness({ root: h.root, pending: h.pending });
  expect(await restarted.adapter.status(interrupted.id)).toMatchObject({
    outcome: "stop",
    reason: "interrupted",
  });
  expect(await restarted.adapter.status(vanished.id)).toMatchObject({
    outcome: "stop",
    reason: "approval-not-pending",
  });
  expect(readdirSync(join(h.stateDir, "consuming"))).toEqual([]);
});

test("malformed and symlinked approvals entries are skipped and valid approvals still proceed", async () => {
  const h = harness();
  const outside = join(h.root, "outside.txt");
  writeFileSync(outside, "outside the approvals folder");
  const first = await h.adapter.propose("hold", { digest: D1, prompt: "May I send the first?" });
  const second = await h.adapter.propose("hold", { digest: D2, prompt: "May I send the second?" });
  // A symlinked answer is never followed; a symlinked or malformed request is replaced.
  symlinkSync(outside, h.answerFile(D1));
  unlinkSync(h.requestFile(D2));
  symlinkSync(outside, h.requestFile(D2));
  writeFileSync(join(h.approvals, `${digest(9)}.request.json`), "{not json");
  writeFileSync(join(h.approvals, "stray\u001b[2J.request.json"), "{}");
  mkdirSync(join(h.approvals, `${digest(10)}.answer.jws`));
  const notices = await h.adapter.pollApprovals();
  expect(notices).toEqual([
    `${D2}.request.json: replaced an entry that did not match the gate's request`,
    `${D1}.answer.jws: skipped an unreadable answer entry`,
  ]);
  expect(readFileSync(outside, "utf8")).toBe("outside the approvals folder");
  expect(JSON.parse(readFileSync(h.requestFile(D2), "utf8"))).toMatchObject({ id: D2 });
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
