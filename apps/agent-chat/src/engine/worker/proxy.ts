// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-21)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)

import type { MandateDrafts, PrincipalAsk } from "../host/host.js";
import type { AuthorizationResult, Authorize, EngineOpenOptions } from "../host/persist.js";
import { productView, selectVariant } from "../host/product-view.js";
import type { ShoppingTools } from "../host/tools.js";
import type { TraceLink } from "../host/trace.js";
import type { CounterCheckpoint, CounterRequest, CounterRetire } from "../pod-counter.js";
import type {
  Catalogue,
  ClientEndpoint,
  Command,
  CommandArgs,
  CommandResult,
  FromHost,
  HostView,
  ToHost,
} from "./protocol.js";

interface PendingCall {
  resolve(value: unknown): void;
  reject(error: Error): void;
  authorize?: Authorize;
}

export class WorkerHost {
  readonly tools: ShoppingTools = {
    searchProducts: (...args) => this.#call("searchProducts", args),
    buyProduct: (...args) => this.#call("buyProduct", args),
    compareLenders: (...args) => this.#call("compareLenders", args),
    applyForDecision: (...args) => this.#call("applyForDecision", args),
    explainRules: (...args) => this.#call("explainRules", args),
  };
  #calls = new Map<number, PendingCall>();
  #listeners = new Set<() => void>();
  #id = 0;
  #sequence = 0;
  #view!: HostView;
  #catalogue!: Catalogue;
  #failure?: Error;
  #flushBeforeYield?: (signal: AbortSignal) => Promise<void>;
  #confirmBeforeYield?: (signal: AbortSignal) => boolean;
  #chatFlush?: { id: number; through: number; controller: AbortController };
  #visibleVerification = false;
  #presenceRevision = 0;

  private constructor(
    private readonly endpoint: ClientEndpoint,
    private readonly now: () => Date,
    private readonly authorize?: Authorize,
    private readonly podCounter?: CounterRequest,
    private readonly podRetire?: CounterRetire,
  ) {
    endpoint.addEventListener("message", ({ data }) => void this.#receive(data));
    const fail = () =>
      this.#disconnect(new Error("The engine worker stopped. Reload to try again."));
    endpoint.addEventListener("error", fail);
    endpoint.addEventListener("messageerror", fail);
  }

  static async open(endpoint: ClientEndpoint, options: EngineOpenOptions): Promise<WorkerHost> {
    const { authorize, commit, demoMode, mode, now = () => new Date() } = options;
    const podCounter =
      import.meta.env.MODE === "real" && mode === "test-real" ? options.podCounter : undefined;
    const host = new WorkerHost(endpoint, now, authorize, podCounter?.request, podCounter?.retire);
    try {
      host.#catalogue = await host.#request({
        type: "open",
        id: ++host.#id,
        options: {
          commit,
          demoMode,
          ...(mode === undefined ? {} : { mode }),
          ...(podCounter ? { podBinding: podCounter.binding } : {}),
        },
      });
      return host;
    } catch (error) {
      host.#disconnect(new Error("The engine worker could not open."));
      throw error;
    }
  }

  #request<T>(message: Extract<ToHost, { id: number }>, authorize?: Authorize): Promise<T> {
    if (this.#failure) return Promise.reject(this.#failure);
    return new Promise((resolve, reject) => {
      const { id } = message;
      this.#calls.set(id, { resolve: (value) => resolve(value as T), reject, authorize });
      try {
        this.endpoint.postMessage(message);
      } catch (error) {
        this.#calls.delete(id);
        reject(error);
      }
    });
  }

  #call<K extends Command>(
    command: K,
    args: CommandArgs<K>,
    authorize?: Authorize,
  ): Promise<CommandResult<K>> {
    // The command and arguments have already been paired by the generic signature.
    const message = {
      type: "call",
      id: ++this.#id,
      command,
      args,
      verify: !!authorize,
    } as Extract<ToHost, { type: "call" }>;
    return this.#request(message, authorize);
  }

  async #receive(message: FromHost) {
    if (this.#failure || message === null || typeof message !== "object") return;
    if (import.meta.env.MODE === "real" && message.type === "pod-counter") {
      let status: Awaited<ReturnType<CounterRequest>> = "unverifiable";
      try {
        status = (await this.podCounter?.(message.operation, message.checkpoint)) ?? status;
      } catch {
        // Pod failures may contain private transport information.
      }
      if (!this.#failure)
        this.endpoint.postMessage({ type: "pod-counter-result", id: message.id, status });
      return;
    }
    if (import.meta.env.MODE === "real" && message.type === "pod-counter-retire") {
      let checkpoint: CounterCheckpoint | undefined;
      try {
        checkpoint = await this.podRetire?.();
      } catch {
        // Pod failures may contain private transport information.
      }
      if (!this.#failure)
        this.endpoint.postMessage({ type: "pod-counter-retired", id: message.id, checkpoint });
      return;
    }
    if (message.type === "diagnostic") {
      console.error(
        message.diagnostic,
        message.effectiveDirective,
        message.blockedURI,
        message.disposition,
      );
      return;
    }
    if ("sequence" in message) this.#sequence = message.sequence;
    if (message.type === "state") {
      this.#view = message.view;
      this.#notify();
      return;
    }
    if (message.type === "flush-chat") {
      this.#chatFlush?.controller.abort();
      const controller = new AbortController();
      this.#chatFlush = { id: message.id, through: message.through, controller };
      const ok = await Promise.resolve()
        .then(async () => {
          if (this.#sequence !== message.through) return false;
          // FIFO delivery lets preceding command continuations enqueue their projections
          // before this handler. The window drains those writes before acknowledging.
          await this.#flushBeforeYield?.(controller.signal);
          return this.#sequence === message.through;
        })
        .catch(() => false);
      if (!controller.signal.aborted)
        this.endpoint.postMessage({ type: "chat-flushed", id: message.id, ok });
      return;
    }
    if (message.type === "confirm-chat-flush") {
      const flush = this.#chatFlush;
      if (flush?.id !== message.id) return;
      const { signal } = flush.controller;
      const revision = this.#presenceRevision;
      let status: Extract<ToHost, { type: "chat-confirmed" }>["status"] = "busy";
      try {
        if (
          this.#sequence === flush.through &&
          !this.#visibleVerification &&
          this.#confirmBeforeYield?.(signal) !== false &&
          this.#presenceRevision === revision
        )
          status = "ready";
      } catch {
        status = "failed";
      }
      if (!signal.aborted)
        this.endpoint.postMessage({ type: "chat-confirmed", id: message.id, status });
      return;
    }
    if (message.type === "flush-chat-done") {
      if (this.#chatFlush?.id === message.id) {
        this.#chatFlush.controller.abort();
        this.#chatFlush = undefined;
      }
      return;
    }
    if (message.type === "verify") {
      const call = this.#calls.get(message.callId);
      let result: AuthorizationResult = { status: "cancelled" };
      try {
        const reply = await call?.authorize?.(...message.args);
        // Send only the ceremony verdict and its public challenge or failure reason.
        if (reply?.status === "verified")
          result = { status: "verified", challenge: reply.challenge };
        else if (reply?.status === "failed") result = { status: "failed", reason: reply.reason };
      } catch {
        result = { status: "failed" };
      }
      if (!this.#failure && call && this.#calls.get(message.callId) === call)
        this.endpoint.postMessage({ type: "verification", id: message.id, result });
      return;
    }
    if (message.type !== "result" && message.type !== "error") return;
    const call = this.#calls.get(message.id);
    this.#calls.delete(message.id);
    if (message.type === "result") call?.resolve(message.value);
    else
      call?.reject(Object.assign(new Error(message.error.message), { name: message.error.name }));
  }

  #notify() {
    for (const listener of this.#listeners) listener();
  }

  #disconnect(error: Error) {
    if (this.#failure) return;
    this.#failure = error;
    this.#chatFlush?.controller.abort();
    this.endpoint.terminate();
    for (const call of this.#calls.values()) call.reject(error);
    this.#calls.clear();
    this.#notify();
    this.#listeners.clear();
  }

  get deviceKid() {
    return this.#view.deviceKid;
  }

  get ownerGeneration() {
    return this.#view.ownerGeneration;
  }

  get hasMandate() {
    return this.#view.hasMandate;
  }

  get readOnly() {
    return this.#view.readOnly || !!this.#failure;
  }

  get halted() {
    return this.#view.halted || !!this.#failure;
  }

  get wallet() {
    return import.meta.env.MODE === "real" ? this.#view.wallet : undefined;
  }

  get testSpend() {
    return import.meta.env.MODE === "real" ? this.#view.testSpend : undefined;
  }

  get testUnverifiedSpend() {
    return import.meta.env.MODE === "real" ? this.#view.testUnverifiedSpend : undefined;
  }

  get canReconcilePayment() {
    return import.meta.env.MODE === "real" && this.#view.canReconcilePayment;
  }

  reconcilePayment() {
    return import.meta.env.MODE === "real" ? this.#call("reconcilePayment", []) : Promise.resolve();
  }

  get abandonablePayments() {
    return import.meta.env.MODE === "real" ? (this.#view.abandonablePayments ?? []) : [];
  }

  abandonPaymentHold(orderId: string, authorize = this.authorize) {
    return import.meta.env.MODE === "real"
      ? this.#call("abandonPaymentHold", [orderId], authorize)
      : Promise.resolve();
  }

  get counterStatus() {
    return import.meta.env.MODE === "real" ? this.#view.counterStatus : undefined;
  }

  get podSessionDiscardable(): boolean {
    return import.meta.env.MODE === "real" && this.#view.podSessionDiscardable === true;
  }

  discardPodSession() {
    return import.meta.env.MODE === "real"
      ? this.#call("discardPodSession", [])
      : Promise.reject(new Error("Only test mode keeps a pod session."));
  }

  get stopped() {
    return this.#view.stopped || !!this.#failure;
  }

  get usedLive() {
    return this.#view.usedLive;
  }

  get notices() {
    return this.#failure ? [this.#failure.message] : this.#view.notices;
  }

  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  meters() {
    return this.#view.meters;
  }

  receipts() {
    return this.#view.receipts;
  }

  mandateRules() {
    return this.#view.mandateRules;
  }

  remainingTime(ask: PrincipalAsk) {
    return Date.parse(ask.expiresAt) - Date.now();
  }

  pending() {
    return this.stopped ? [] : this.#view.pending.filter((ask) => this.remainingTime(ask) > 0);
  }

  limitOption(ask: PrincipalAsk) {
    return this.#view.limits[ask.actionDigest];
  }

  purchaseItem(ask: PrincipalAsk) {
    return this.#view.items[ask.actionDigest];
  }

  partyName(id: string) {
    return Object.hasOwn(this.#view.names, id) ? (this.#view.names[id] ?? id) : id;
  }

  #productDetails(id: string) {
    const product = Object.hasOwn(this.#catalogue, id) ? this.#catalogue[id] : undefined;
    if (!product) throw new Error(`unknown product ${id}`);
    return product;
  }

  describeProduct(id: string) {
    return productView(this.#productDetails(id), this.now());
  }

  chooseVariant(id: string, variant?: string) {
    return selectVariant(this.#productDetails(id).variants, variant);
  }

  mandateDraft(...args: CommandArgs<"mandateDraft">) {
    return this.#call("mandateDraft", args);
  }

  setMandate(draft: MandateDrafts, authorize = this.authorize) {
    return this.#call("setMandate", [draft], authorize);
  }

  signApproval(ask: PrincipalAsk, decision: "approve" | "deny", authorize = this.authorize) {
    return this.#call("signApproval", [ask, decision], authorize);
  }

  answerApproval(ask: PrincipalAsk, decision: "approve" | "deny", authorize = this.authorize) {
    return this.#call("answerApproval", [ask, decision], authorize);
  }

  admitFaceCheck(jws: string) {
    return this.#call("admitFaceCheck", [jws]);
  }

  shareLess(...args: CommandArgs<"shareLess">) {
    return this.#call("shareLess", args);
  }

  recordInstruction(text: string) {
    return this.#call("recordInstruction", [text]);
  }

  markLiveUsed() {
    return this.#call("markLiveUsed", []);
  }

  exportRecords() {
    return this.#call("exportRecords", []);
  }

  verifyRecords(...args: CommandArgs<"verifyRecords">) {
    return this.#call("verifyRecords", args);
  }

  archivedReceipts(...args: CommandArgs<"archivedReceipts">) {
    return this.#call("archivedReceipts", args);
  }

  compactTrace() {
    return this.#call("compactTrace", []);
  }

  activityChecks({ filter, traceSeq, digest, orderRef }: TraceLink) {
    return this.#call("activityChecks", [{ filter, traceSeq, digest, orderRef }]);
  }

  unlistedTool(name: string) {
    return this.#call("unlistedTool", [name]);
  }

  startOver(restart = false) {
    return this.#call("startOver", [restart]);
  }

  stop(readOnly = false) {
    return this.#call("stop", [readOnly]);
  }

  updateTab(hidden: boolean, verificationOpen: boolean, takeOver?: boolean): void {
    const visibleVerification = !hidden && verificationOpen;
    if (visibleVerification !== this.#visibleVerification) {
      this.#visibleVerification = visibleVerification;
      this.#presenceRevision++;
    }
    if (!this.#failure)
      this.endpoint.postMessage({ type: "tab", hidden, verificationOpen, takeOver });
  }

  beforeTabHandover(
    flush: (signal: AbortSignal) => Promise<void>,
    confirm?: (signal: AbortSignal) => boolean,
  ): void {
    this.#flushBeforeYield = flush;
    this.#confirmBeforeYield = confirm;
  }

  resume(authorize = this.authorize) {
    return this.#call("resume", [], authorize);
  }

  async close() {
    if (this.#failure) return;
    this.#listeners.clear();
    try {
      await this.#call("close", []);
    } finally {
      this.#disconnect(new Error("The shopping session is closed."));
    }
  }
}

export async function openBrowserHost(options: EngineOpenOptions, createWorker: () => Worker) {
  if (typeof Worker === "undefined") {
    const { EngineHost } = await import("../host/host.js");
    return EngineHost.open(options);
  }
  return WorkerHost.open(createWorker(), options);
}
