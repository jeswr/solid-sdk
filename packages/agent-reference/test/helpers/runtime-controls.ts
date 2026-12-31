// AUTHORED-BY Codex GPT-6.2 Sol (sst-ans.277/.278 fix round 2)
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-10-b)
import { expect, vi } from "vitest";
import type { ActionIntent } from "../../src/core/types.js";
import { signPrincipalInstruction } from "../../src/mechanisms/statements.js";
import { TrustStore } from "../../src/mechanisms/trust.js";
import { CONFIG_ED25519, CONFIG_PUBLIC } from "../../src/profile/configurations.js";
import { PILOT_PROFILE } from "../../src/profile/vocabulary.js";
import { AgentRuntime, type AgentRuntimeOptions } from "../../src/runtime/agent.js";
import type { HandlerContext, OperationHandler } from "../../src/runtime/operations.js";
import { Cast, craftSigned, mandateOf } from "../../src/scenarios/common.js";
import { MemoryLedger } from "../../src/store/ledger.js";
import { MemoryStateStore, type StateStore } from "../../src/store/state.js";
import { TraceRecorder } from "../../src/trace/recorder.js";

export function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("Missing runtime controls fixture value");
  return value;
}

/** Hold the runtime inside one wait while the test acts from outside it. */
export function pausePoint() {
  let reached = () => {};
  const arrived = new Promise<void>((resolve) => {
    reached = resolve;
  });
  let proceed = () => {};
  const resumed = new Promise<void>((resolve) => {
    proceed = resolve;
  });
  return {
    here: () => {
      reached();
      return resumed;
    },
    /** Start `act` during the wait, let it be judged, then let the runtime go on. */
    async during<T>(act: () => Promise<T>): Promise<() => Promise<T>> {
      await arrived;
      const result = act();
      await new Promise((resolve) => setTimeout(resolve, 50));
      proceed();
      return () => result;
    },
  };
}

/**
 * A stop that is verified during the agent's own lookup arrives as that lookup hands over its result:
 * after the last fetch, and before the caller compares anything.
 */
export function stopAtHandover(runtime: AgentRuntime): void {
  const stops = runtime["waitingStops"];
  const set = stops.set.bind(stops);
  let arrive: (() => void) | undefined;
  stops.set = (instruction, stop) => {
    arrive = () => set(instruction, stop);
    return stops;
  };
  let looking = false;
  Object.defineProperty(runtime, "ownLookup", {
    configurable: true,
    get: () => looking,
    set(value: boolean) {
      looking = value;
      if (looking || !arrive) return;
      arrive();
      arrive = undefined;
      stops.set = set;
    },
  });
}

export const operation = { id: "urn:op:fictional-catalogue", version: "0.1" };
export const principal = {
  name: "receiver",
  actor: "urn:agent:receiver",
  party: "urn:party:receiver",
};
export const sender = { name: "sender", actor: "urn:agent:sender", party: "urn:party:sender" };

const intent = (ctx: HandlerContext): ActionIntent => ({
  action: "use",
  operation: operation.id,
  target: operation.id,
  recipient: ctx.peer.party,
  conversation: ctx.conversation.id,
  parameters: {},
});
// Vitest keeps every mock, so this one is made from a function that keeps no fixture.
const deliver = (ctx: HandlerContext) => ({
  type: "deliver" as const,
  output: {},
  intent: intent(ctx),
});

export async function controlsFixture(withApproval = false, autonomous = true) {
  let time = Date.parse("2026-11-13T09:00:00.000Z");
  const now = () => new Date(time);
  const cast = new Cast(now);
  const permission = {
    id: "urn:rule:catalogue",
    type: "permission" as const,
    action: "use" as const,
    target: operation.id,
  };
  const receiver = await cast.add(
    principal,
    mandateOf("receiver", autonomous ? [permission] : [], withApproval ? [permission] : []),
    [operation.id],
  );
  const peer = await cast.add(sender, mandateOf("sender", [permission]), [operation.id]);
  cast.introduce(principal.name, sender.name);

  const onInvoke = vi.fn(deliver);
  const handler: OperationHandler = {
    description: {
      ...operation,
      label: "Fictional catalogue",
      pattern: "invoke",
      access: "public",
      roles: ["initiator", "responder"],
      models: [],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: false,
    intentForInvoke: intent,
    onInvoke,
  };
  const ledger = new MemoryLedger();
  const store = new MemoryStateStore();
  const trace = new TraceRecorder();
  const make = async (extra: Partial<AgentRuntimeOptions> = {}) => {
    const trust = extra.trust ?? (await TrustStore.load(cast.trust.get(principal.name)));
    return AgentRuntime.create({
      identity: principal,
      actorKeys: [receiver.actorKey],
      mandateJws: receiver.mandateJws,
      representationJws: receiver.representationJws,
      accepted: [CONFIG_ED25519, CONFIG_PUBLIC],
      trust,
      handlers: [handler],
      core: { id: "urn:test:controls", version: "1", kind: "scripted" },
      store,
      ledger,
      now,
      trackHandOff: true,
      ...extra,
      gates: {
        resolver: cast.ownListResolver(principal.name, trust),
        ...(extra.gates ?? { sink: trace.sink("receiver") }),
      },
    });
  };

  const start = (runtime: AgentRuntime) =>
    runtime.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
    });
  const message = (i: number, signed = true, basis = "public") => ({
    id: `urn:msg:catalogue:${i}`,
    conversation: `urn:conversation:catalogue:${i}`,
    profile: PILOT_PROFILE,
    configuration: signed ? CONFIG_ED25519 : CONFIG_PUBLIC,
    kind: "invoke",
    from: signed ? { actor: sender.actor, onBehalfOf: sender.party } : {},
    to: { actor: principal.actor, party: principal.party },
    createdAt: now().toISOString(),
    expiresAt: new Date(time + 3600_000).toISOString(),
    body: { operation, input: {}, basis: { kind: basis } },
  });
  const instruction = (
    action: "stop" | "resume",
    sequence: number,
    key = receiver.ownerKey,
    actor = principal.actor,
  ) =>
    signPrincipalInstruction(key, {
      type: "PrincipalInstruction",
      action,
      sequence,
      issuer: principal.party,
      actor,
      issuedAt: now().toISOString(),
      validUntil: new Date(time + 3600_000).toISOString(),
    });
  return {
    cast,
    receiver,
    peer,
    now,
    advance: (ms: number) => {
      time += ms;
    },
    make,
    start,
    onInvoke,
    handler,
    ledger,
    store,
    trace,
    message,
    instruction,
    signed: (i: number, basis?: string) => craftSigned(peer, message(i, true, basis)),
    unsigned: (i: number) => ({
      format: "awp-unsigned-json/0.1",
      payload: JSON.stringify(message(i, false)),
    }),
  };
}

/**
 * An effect left `attempting` on an agreed conversation that still owes the peer a final
 * receipt (re-review 2: an owed receipt must always end in a defined state).
 */
export async function owedReceipt(
  f: Awaited<ReturnType<typeof controlsFixture>>,
  id: string,
  extra: Parameters<Awaited<ReturnType<typeof controlsFixture>>["make"]>[0] = {},
  reopen: () => StateStore = () => f.store,
) {
  const taskId = `${id}:task`;
  const execute = vi.fn(async () => ({ conclusion: "uncertain" as const, reason: "fixture" }));
  const runtime = await f.make({ effects: [{ id, execute, reconcile: vi.fn() }], ...extra });
  const conversation = required((await f.start(runtime)).outbound[0]).conversation;
  const result = await runtime.runTask({
    taskId,
    kind: "example",
    plan: {
      adapter: id,
      key: id,
      activityType: "example",
      params: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        conversation: taskId,
        parameters: {},
      },
    },
  });
  expect(result.effect?.status).toBe("attempting");
  await runtime.close();
  const store = reopen();
  const state = store.load();
  state.effects[id] = {
    ...required(state.effects[id]),
    conversation,
    receiptSent: false,
    attempts: 3,
  };
  state.conversations[conversation] = {
    ...required(state.conversations[conversation]),
    phase: "agreed",
    requiredOutcomes: ["self"],
  };
  store.save(state);
  return conversation;
}
