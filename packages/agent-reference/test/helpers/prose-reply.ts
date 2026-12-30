// AUTHORED-BY Codex GPT-6.1 Sol (sst-ans.116)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-17)
// AUTHORED-BY Claude Opus 5.6
import { expect } from "vitest";
import { digestContent } from "../../src/core/canonical.js";
import type { ActionIntent } from "../../src/core/types.js";
import { signMandate } from "../../src/mechanisms/mandate.js";
import type { AgentRuntimeOptions, StepResult } from "../../src/runtime/agent.js";
import type { HandlerContext, ReplyPlan } from "../../src/runtime/operations.js";
import { mandateOf, permit } from "../../src/scenarios/common.js";
import { controlsFixture, operation, principal, required, sender } from "./runtime-controls.js";

export const purpose = "urn:purpose:catalogue";
export const task = "urn:task:catalogue";
export const text = "An inspection is booked for Tuesday.";
export const noReply = () => ({ type: "none" as const });
export const intentForPeer = (ctx: HandlerContext): ActionIntent => ({
  action: "use",
  operation: operation.id,
  target: operation.id,
  recipient: ctx.peer.party,
  conversation: ctx.conversation.id,
  purpose,
  parameters: {},
});

export function plan(step: StepResult, prose = text): ReplyPlan {
  const conversation = required(step.conversation);
  const inReplyTo = required(step.messageId);
  return {
    kind: "reply",
    inReplyTo,
    digest: required(step.messageDigest),
    text: prose,
    intent: {
      action: "use",
      operation: operation.id,
      recipient: sender.party,
      target: operation.id,
      conversation,
      purpose,
      parameters: { inReplyTo, contentDigest: digestContent(prose) },
    },
  };
}

export async function fixture({
  allowContext = true,
  mandateAsk = false,
  maxBytes = 1024,
  prose = true,
  note = true,
  needs = ["message:invoke", "message:accept", "message:propose", "memory:note"],
  termsAt,
}: {
  allowContext?: boolean;
  mandateAsk?: boolean;
  maxBytes?: number;
  prose?: boolean;
  /** Whether the core also reads something of its own, with no terms, for the task. */
  note?: boolean;
  /** What the purpose needs. */
  needs?: readonly string[];
  /** Where the profile says that a message for the operation states terms. */
  termsAt?: readonly string[];
} = {}) {
  const f = await controlsFixture();
  const use = permit("use", operation.id, [purpose], [sender.party]);
  const distribute = permit("distribute", operation.id, [purpose], [sender.party]);
  const signedMandate = (ask: boolean, version = 1) =>
    signMandate(f.receiver.ownerKey, {
      ...mandateOf("replies", ask ? [] : [use], [
        ...(ask ? [use] : []),
        ...(allowContext ? [distribute] : []),
      ])({
        owner: principal.party,
        actor: principal.actor,
        validFrom: f.now().toISOString(),
        validUntil: "2026-12-01T00:00:00Z",
      }),
      version,
    });
  const mandateJws = await signedMandate(mandateAsk);
  const handler = {
    ...f.handler,
    intentForInvoke: intentForPeer,
    onInvoke: (ctx: HandlerContext) => {
      if (note) {
        ctx.setState("note", "seen");
        ctx.getState("note");
      }
      return noReply();
    },
    contentProfile: {
      vocabulary: { "terms.purpose": { type: "identifier" as const } },
      identifiers: [purpose],
      purposes: { [purpose]: needs },
      ...(termsAt ? { termsAt } : {}),
      ...(prose ? { proseReply: { maxBytes } } : {}),
    },
  };
  const make = (extra: Partial<AgentRuntimeOptions> = {}) =>
    f.make({
      mandateJws,
      handlers: [handler],
      gates: { sink: f.trace.sink("receiver"), taskId: task, name: String },
      ...extra,
    });
  const runtime = await make();
  const receive = async (id = 1) => {
    const result = await runtime.receive(await f.signed(id));
    expect(result).toMatchObject({ disposition: "accepted", admitted: true, outbound: [] });
    return result;
  };
  const approve = (held: StepResult) =>
    f.cast.approval(
      principal.name,
      required(held.pendingApproval).actionDigest,
      required(held.conversation),
    );
  const asks = () => f.trace.events().filter((event) => event.kind === "ask-principal");
  return { ...f, handler, make, runtime, receive, approve, asks, signedMandate };
}

export type ReplyFixture = Awaited<ReturnType<typeof fixture>>;

export function permitContext(f: ReplyFixture) {
  const state = f.store.load();
  const items = required(state.contextItems[task]);
  expect(items.length).toBeGreaterThan(0);
  state.contextItems[task] = items.map((item) => ({
    ...item,
    terms: {
      policy: {
        id: "urn:policy:public-catalogue",
        permissions: [permit("distribute", item.id, [purpose], [sender.party])],
      },
    },
  }));
  f.runtime.close();
  f.store.save(state);
}

export function refused(result: StepResult, reason: string) {
  expect(result).toMatchObject({ disposition: "rejected", reason, outbound: [] });
}
