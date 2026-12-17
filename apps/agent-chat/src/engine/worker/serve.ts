// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
import { EngineHost } from "../host/host.js";
import type { AuthorizationResult, Authorize } from "../host/persist.js";
import { compactTrace, type TraceLink, traceChecks } from "../host/trace.js";
import { lenders, PRODUCTS, productDetails } from "../host/world.js";
import {
  type CounterCheckpoint,
  type CounterRequest,
  type CounterRetire,
  type CounterStatus,
  isRetiredCheckpoint,
} from "../pod-counter.js";
import { CHAT_HANDOVER_FAILED } from "../storage.js";
import type {
  Catalogue,
  Command,
  CommandArgs,
  HostEndpoint,
  HostOutput,
  ToHost,
} from "./protocol.js";

export function readHostView(host: EngineHost) {
  const pending = host.pending();
  const meters = host.meters();
  const parties = new Set([
    ...meters.map(({ store }) => store),
    ...(host.testReal ? [] : lenders.flatMap(({ id, party }) => [id, party])),
  ]);
  const items: Record<string, ReturnType<EngineHost["purchaseItem"]>> = {};
  const limits: Record<string, ReturnType<EngineHost["limitOption"]>> = {};
  for (const ask of pending) {
    if (ask.kind === "trust") {
      parties.add(ask.intent.party);
      continue;
    }
    const { recipient, target, parameters } = ask.intent;
    const limit = host.limitOption(ask);
    parties.add(limit?.store ?? recipient ?? target);
    limits[ask.actionDigest] = limit;
    if (Array.isArray(parameters.onward))
      for (const party of parameters.onward) if (typeof party === "string") parties.add(party);
    items[ask.actionDigest] = host.purchaseItem(ask);
  }
  return {
    deviceKid: host.deviceKid,
    ownerGeneration: host.ownerGeneration,
    hasMandate: host.hasMandate,
    readOnly: host.readOnly,
    usedLive: host.usedLive,
    halted: host.halted,
    stopped: host.stopped,
    ...(import.meta.env.MODE === "real"
      ? {
          counterStatus: host.counterStatus,
          podSessionDiscardable: host.podSessionDiscardable,
          wallet: host.wallet,
          testSpend: host.testSpend,
          testUnverifiedSpend: host.testUnverifiedSpend,
          canReconcilePayment: host.canReconcilePayment,
          abandonablePayments: host.abandonablePayments,
        }
      : {}),
    notices: host.notices,
    meters,
    receipts: host.receipts(),
    mandateRules: host.mandateRules(),
    pending,
    items,
    limits,
    names: Object.fromEntries([...parties].map((id) => [id, host.partyName(id)])),
  };
}

function commands(
  host: EngineHost,
  activityTrace: () => ReturnType<EngineHost["trace"]>,
  authorize?: Authorize,
) {
  return {
    close: () => host.close(),
    startOver: (restart: boolean) => host.startOver(restart),
    discardPodSession: () => host.discardPodSession(),
    stop: (readOnly: boolean) => host.stop(readOnly),
    resume: () => host.resume(authorize),
    mandateDraft: (...args: Parameters<EngineHost["mandateDraft"]>) => host.mandateDraft(...args),
    setMandate: (draft: Parameters<EngineHost["setMandate"]>[0]) =>
      host.setMandate(draft, authorize),
    signApproval: (ask: Parameters<EngineHost["signApproval"]>[0], decision: "approve" | "deny") =>
      host.signApproval(ask, decision, authorize),
    answerApproval: async (
      ask: Parameters<EngineHost["answerApproval"]>[0],
      decision: "approve" | "deny",
    ) => {
      // The underlying step can contain live RDF objects. The window uses the outcome only.
      const { signedDecision, mortgage, purchase } = await host.answerApproval(
        ask,
        decision,
        authorize,
      );
      return { signedDecision, mortgage, purchase };
    },
    admitFaceCheck: (jws: string) => host.admitFaceCheck(jws),
    shareLess: (...args: Parameters<EngineHost["shareLess"]>) => host.shareLess(...args),
    recordInstruction: (text: string) => host.recordInstruction(text),
    markLiveUsed: () => host.markLiveUsed(),
    exportRecords: () => host.exportRecords(),
    verifyRecords: (records: readonly string[]) => host.verifyRecords(records),
    archivedReceipts: (candidates: Parameters<EngineHost["archivedReceipts"]>[0]) =>
      host.archivedReceipts(candidates),
    compactTrace: async () => compactTrace(await host.trace(true)),
    activityChecks: async (entry: TraceLink) =>
      traceChecks((await activityTrace()).events, entry, host.savedTraceThrough),
    unlistedTool: (name: string) => host.unlistedTool(name),
    searchProducts: host.tools.searchProducts,
    buyProduct: host.tools.buyProduct,
    explainRules: host.tools.explainRules,
    ...(import.meta.env.MODE === "real"
      ? {
          reconcilePayment: () => host.reconcilePayment(),
          abandonPaymentHold: (orderId: string) => host.abandonPaymentHold(orderId, authorize),
        }
      : {}),

    compareLenders: host.tools.compareLenders,
    applyForDecision: host.tools.applyForDecision,
  };
}

export type HostCommands = ReturnType<typeof commands>;

export function serveEngineHost(
  endpoint: HostEndpoint & Pick<EventTarget, "addEventListener">,
  open = EngineHost.open,
): void {
  endpoint.addEventListener("securitypolicyviolation", (event) => {
    const { effectiveDirective, blockedURI, disposition } = event as SecurityPolicyViolationEvent;
    endpoint.postMessage({
      type: "diagnostic",
      diagnostic: "securitypolicyviolation",
      effectiveDirective,
      blockedURI,
      disposition,
    });
  });
  let opening: Promise<EngineHost> | undefined;
  let unsubscribe: (() => void) | undefined;
  let closing = false;
  let trace: ReturnType<EngineHost["trace"]> | undefined;
  let verificationId = 0;
  let pendingCalls = 0;
  let counterId = 0;
  const counterReplies = new Map<number, (status: CounterStatus) => void>();
  const podCounter: CounterRequest = (operation, checkpoint) =>
    new Promise((resolve) => {
      const id = ++counterId;
      counterReplies.set(id, resolve);
      endpoint.postMessage({ type: "pod-counter", id, operation, checkpoint });
    });
  const retireReplies = new Map<number, (checkpoint?: CounterCheckpoint) => void>();
  const podRetire: CounterRetire = () =>
    new Promise((resolve) => {
      const id = ++counterId;
      retireReplies.set(id, resolve);
      endpoint.postMessage({ type: "pod-counter-retire", id });
    });
  let flushId = 0;
  let sequence = 0;
  let chatFlush:
    | {
        id: number;
        through: number;
        confirming: boolean;
        finish: (status: "ready" | "busy" | "failed") => void;
      }
    | undefined;
  const verifications = new Map<number, (result: AuthorizationResult) => void>();
  const send = (message: HostOutput) => endpoint.postMessage({ ...message, sequence: ++sequence });

  const authorize =
    (callId: number): Authorize =>
    (...args) =>
      new Promise((resolve) => {
        if (closing) {
          resolve({ status: "cancelled" });
          return;
        }
        const id = ++verificationId;
        verifications.set(id, resolve);
        endpoint.postMessage({ type: "verify", id, callId, args });
      });

  async function dispatch(message: Extract<ToHost, { type: "open" | "call" }>) {
    const { id } = message;
    const verify = message.type === "call" && message.verify ? authorize(id) : undefined;
    pendingCalls++;
    try {
      if (closing) throw new Error("The shopping session is closed.");
      if (message.type === "open") {
        if (opening) throw new Error("The shopping session is already open.");
        opening = open(
          import.meta.env.MODE === "real" &&
            message.options.mode === "test-real" &&
            message.options.podBinding
            ? {
                ...message.options,
                podCounter: {
                  binding: message.options.podBinding,
                  request: podCounter,
                  retire: podRetire,
                },
              }
            : message.options,
        );
        const host = await opening;
        host.beforeTabHandover(
          (signal) =>
            new Promise<boolean>((resolve, reject) => {
              const id = ++flushId;
              const through = sequence;
              chatFlush = {
                id,
                through,
                confirming: false,
                finish: (status) => {
                  if (status === "failed") reject(new Error(CHAT_HANDOVER_FAILED));
                  else resolve(status === "ready");
                },
              };
              signal.addEventListener(
                "abort",
                () => {
                  if (chatFlush?.id === id) {
                    chatFlush = undefined;
                    reject(signal.reason);
                  }
                  endpoint.postMessage({ type: "flush-chat-done", id });
                },
                { once: true },
              );
              endpoint.postMessage({ type: "flush-chat", id, through });
            }),
          (suspendedVerifications) =>
            pendingCalls > suspendedVerifications ||
            (chatFlush !== undefined && sequence !== chatFlush.through),
        );
        const publish = () => {
          trace = undefined;
          send({ type: "state", view: readHostView(host) });
        };
        unsubscribe = host.subscribe(publish);
        publish();
        const catalogue: Catalogue = host.testReal
          ? {}
          : Object.fromEntries(PRODUCTS.map(({ id }) => [id, productDetails(id)]));
        send({ type: "result", id, value: catalogue });
        return;
      }
      if (!opening) throw new Error("The agent is not ready");
      const host = await opening;
      const allowed = commands(host, () => (trace ??= host.trace()), verify);
      const { command, args } = message;
      if (!Object.hasOwn(allowed, command)) throw new Error("Unknown engine command.");
      if (command === "close") {
        closing = true;
        unsubscribe?.();
        chatFlush?.finish("failed");
        chatFlush = undefined;
        for (const complete of verifications.values()) complete({ status: "cancelled" });
        verifications.clear();
        if (import.meta.env.MODE === "real") {
          for (const complete of counterReplies.values()) complete("unverifiable");
          counterReplies.clear();
        }
      }
      // The discriminated call pairs each command with that command's parameter tuple.
      const execute = allowed[command] as (...args: CommandArgs<Command>) => unknown;
      send({ type: "result", id, value: await execute(...args) });
    } catch (failure) {
      const error =
        failure instanceof Error
          ? { name: failure.name, message: failure.message }
          : { name: "Error", message: String(failure) };
      send({ type: "error", id, error });
    } finally {
      pendingCalls--;
      void opening?.then(
        (host) => host.reconsiderTabHandover(),
        () => undefined,
      );
    }
  }

  endpoint.addEventListener("message", ({ data }) => {
    if (data.type === "chat-flushed") {
      if (chatFlush?.id === data.id && !chatFlush.confirming) {
        if (sequence !== chatFlush.through) chatFlush.finish("busy");
        else if (!data.ok) chatFlush.finish("failed");
        else {
          chatFlush.confirming = true;
          endpoint.postMessage({ type: "confirm-chat-flush", id: data.id });
        }
      }
    } else if (data.type === "chat-confirmed") {
      if (chatFlush?.id === data.id && chatFlush.confirming) chatFlush.finish(data.status);
    } else if (data.type === "tab") {
      void opening?.then(
        (host) => host.updateTab(data.hidden, data.verificationOpen, data.takeOver),
        () => undefined,
      );
    } else if (data.type === "verification") {
      const complete = verifications.get(data.id);
      verifications.delete(data.id);
      complete?.(data.result);
    } else if (import.meta.env.MODE === "real" && data.type === "pod-counter-result") {
      const complete = counterReplies.get(data.id);
      counterReplies.delete(data.id);
      complete?.(data.status);
    } else if (import.meta.env.MODE === "real" && data.type === "pod-counter-retired") {
      const complete = retireReplies.get(data.id);
      retireReplies.delete(data.id);
      complete?.(isRetiredCheckpoint(data.checkpoint) ? data.checkpoint : undefined);
    } else if (data.type === "open" || data.type === "call") {
      // Stop and verification replies must be deliverable during another in-flight call.
      void dispatch(data);
    }
  });
}
