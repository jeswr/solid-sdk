// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney } from "@jeswr/agent-consent";
import type { TraceEvent } from "@jeswr/agent-reference/host";
import type { EngineHost, MandateDrafts, PrincipalAsk } from "./host/host.js";
import type { Authorize, EngineOpenOptions, SettledPurchase } from "./host/persist.js";
import type {
  GateStop,
  MortgageProgress,
  ProductQuery,
  PurchaseProgress,
  SpendingLimit,
  SpendingMeter,
} from "./host/tools.js";
import { type EngineStorage, indexedDbEngineStorage, type SavedChat } from "./storage.js";
import type {
  ActivityChecks,
  ActivityEntry,
  Chat,
  ChatMessage,
  EngineState,
  NewMessage,
  ProductView,
} from "./types.js";

export { AGENT_NAME, PERSONAS, PRINCIPAL, SIGN_INS } from "./presentation.js";
export type { Authorize, SpendingLimit };
export type MandateRuleView = ReturnType<EngineHost["mandateRules"]>[number];
export type LimitView = SpendingMeter & { label: string; summary: string };
type LimitOption = NonNullable<ReturnType<EngineHost["limitOption"]>>;
type ChatChange = (chat: SavedChat) => Partial<SavedChat> | undefined;

export interface ApprovalView {
  readonly id: string;
  readonly title: string;
  readonly ruleText?: string;
  readonly kind: PrincipalAsk["kind"];
  readonly facts: readonly { label: string; value: string }[];
  readonly disclosure?: Extract<PrincipalAsk, { kind: "approval" }>["disclosure"];
  readonly limit?: LimitOption;
}

export type ApprovalResponse =
  | { readonly kind: "approve" | "deny" }
  | { readonly kind: "share-less"; readonly remove: readonly string[] }
  | { readonly kind: "limit"; readonly limit: SpendingLimit };

export interface EngineOptions extends Omit<EngineOpenOptions, "commit"> {
  readonly commit?: string;
  readonly openHost?: typeof EngineHost.open;
}

export class StoppedError extends Error {}

const newChat = (): Chat => ({
  id: globalThis.crypto?.randomUUID?.() ?? "new-chat",
  title: "New chat",
  messages: [],
});

function initialState() {
  const chat = newChat();
  return {
    chats: [chat],
    activeChat: chat.id,
    activity: [],
    rules: [],
    mandateRules: [],
    needsSetup: false,
    stopped: false,
    readOnly: true,
    working: false,
    traceRevision: 0,
    core: "scripted",
    liveAvailable: false,
    usedLive: false,
  } satisfies EngineState;
}

export class Engine {
  readonly ready: Promise<void>;
  readonly demoMode: boolean;
  readonly #options: EngineOptions;
  readonly #storage: EngineStorage;
  #host?: EngineHost;
  #unsubscribe?: () => void;
  #trace?: ReturnType<EngineHost["trace"]>;
  #state: EngineState = initialState();
  #listeners = new Set<() => void>();
  #current?: { ask: PrincipalAsk; chatId: string };
  #questionChat?: string;
  #writes: Promise<void> = Promise.resolve();
  #run = new AbortController();
  #sessionKid?: string;
  #chatReadOnly = true;
  #chatLoad?: Promise<void>;
  #closed = false;
  #actionError?: string;
  #chatSaveFailed = false;
  #expiry?: ReturnType<typeof setTimeout>;

  constructor(options: EngineOptions = {}) {
    this.#options = options;
    this.demoMode = options.demoMode ?? false;
    this.#storage = options.storage ?? indexedDbEngineStorage(this.demoMode);
    this.ready = this.#open();
  }

  async #open() {
    // Fail before opening storage or starting the reference engine.
    try {
      await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
    } catch {
      this.#update({ startupError: "This browser cannot run the agent yet." });
      return;
    }
    try {
      const openHost = this.#options.openHost ?? (await import("./host/host.js")).EngineHost.open;
      const host = await openHost({
        ...this.#options,
        storage: this.#storage,
        commit: this.#options.commit ?? "local",
      });
      if (this.#closed) {
        await host.close();
        return;
      }
      this.#host = host;
      this.#unsubscribe = host.subscribe(() => {
        this.#trace = undefined;
        this.#sync();
        this.#update({ traceRevision: this.#state.traceRevision + 1 });
      });
      await this.#refreshChat();
      this.#sync();
      await this.#writes;
    } catch (error) {
      this.#update({ startupError: error instanceof Error ? error.message : String(error) });
    }
  }

  getState = (): EngineState => this.#state;

  subscribe(listener: () => void) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #update(patch: Partial<EngineState>) {
    this.#state = { ...this.#state, ...patch };
    if (this.#closed) return;
    for (const listener of this.#listeners) listener();
  }

  #getHost(): EngineHost {
    if (!this.#host) throw new Error("The agent is not ready");
    return this.#host;
  }

  #refreshChat(): Promise<void> {
    if (this.#chatLoad) return this.#chatLoad;
    const { deviceKid, readOnly } = this.#getHost();
    this.#sessionKid = deviceKid;
    this.#chatReadOnly = readOnly;
    this.#chatLoad = this.#loadChat(deviceKid, readOnly).finally(() => {
      this.#chatLoad = undefined;
    });
    return this.#chatLoad;
  }

  async #loadChat(kid: string | undefined, readOnly: boolean) {
    const host = this.#getHost();
    const saved = kid ? await this.#storage.loadChat?.(kid).catch(() => undefined) : undefined;
    if (
      kid !== host.deviceKid ||
      this.#closed ||
      !Array.isArray(saved?.chats) ||
      !Array.isArray(saved.activity) ||
      !saved.chats.some((chat) => chat?.id === saved.activeChat)
    )
      return;
    const activity = saved.activity.map((entry) =>
      entry.authority === "You completed a face check"
        ? { ...entry, authority: "Simulated face check" }
        : entry,
    );
    const chat = { ...saved, activity, usedLive: host.usedLive || saved.usedLive === true };
    if (
      activity.some((entry, index) => entry !== saved.activity[index]) &&
      kid &&
      !readOnly &&
      !host.readOnly
    )
      await this.#saveChat(() => chat, undefined, kid);
    else this.#update(chat);
  }

  #saveChat(
    change?: ChatChange,
    afterSave?: () => Partial<EngineState> | undefined,
    kid = this.#state.readOnly ? undefined : this.#state.deviceKid,
  ): Promise<void> {
    if (this.#closed || (!change && !kid)) return this.#writes;
    const sessionKid = this.#sessionKid;
    this.#writes = this.#writes.then(async () => {
      if (sessionKid !== this.#sessionKid) return;
      const state = this.#state;
      const patch = change?.(state);
      if (change && !patch) return;
      const { chats, activeChat, activity, usedLive } = { ...state, ...patch };
      let saveFailed = this.#chatSaveFailed;
      if (kid && this.#host?.readOnly === false && this.#storage.saveChat) {
        try {
          await this.#storage.saveChat(kid, { chats, activeChat, activity, usedLive });
          saveFailed = false;
        } catch {
          saveFailed = true;
        }
      }
      if (sessionKid !== this.#sessionKid) return;
      const noticeChanged = saveFailed !== this.#chatSaveFailed;
      this.#chatSaveFailed = saveFailed;
      if (!change && !noticeChanged) return;
      // Local edits can publish during a save. Apply only this change to the current view.
      this.#update({
        ...(state === this.#state ? patch : change?.(this.#state)),
        ...afterSave?.(),
        ...(noticeChanged ? { storageNotice: this.#storageNotice() } : {}),
      });
    });
    return this.#writes;
  }

  #storageNotice() {
    const notices = this.#actionError ? [this.#actionError] : (this.#host?.notices ?? []);
    const unsaved = "This session will not be kept.";
    return (
      this.#chatSaveFailed && !notices.includes(unsaved) ? [...notices, unsaved] : notices
    ).join(" ");
  }

  flushPersistence() {
    return this.#writes;
  }

  #sync() {
    if (this.#closed || this.#chatLoad) return;
    const host = this.#getHost();
    const { deviceKid, halted, readOnly, stopped } = host;
    const sessionChanged = deviceKid !== this.#sessionKid;
    if (sessionChanged) {
      clearTimeout(this.#expiry);
      this.#cancelRun();
      this.#current = undefined;
      this.#trace = undefined;
      this.#questionChat = undefined;
      this.#chatSaveFailed = false;
      this.#update({
        ...initialState(),
        traceRevision: this.#state.traceRevision + 1,
        pending: undefined,
        liveAvailable: this.#state.liveAvailable,
      });
    }
    // The writer can have saved newer chat even if the principal stayed the same.
    if (sessionChanged || (this.#chatReadOnly && !readOnly)) {
      void this.#refreshChat().then(() => this.#sync());
      return;
    }
    const stoppedNow = stopped && !this.#state.stopped;
    if (stoppedNow) this.#cancelRun();
    const previous = this.#current;
    const ask = host.pending()[0];
    clearTimeout(this.#expiry);
    if (ask) {
      this.#expiry = setTimeout(() => this.#sync(), host.remainingTime(ask));
      this.#expiry.unref?.();
    }
    const savedChat =
      ask &&
      this.#state.chats.find((chat) =>
        chat.messages.some(
          (message) => message.type === "approval" && message.requestId === ask.actionDigest,
        ),
      );
    const chatId =
      previous?.chatId ?? this.#questionChat ?? savedChat?.id ?? this.#state.activeChat;
    this.#current = ask ? { ask, chatId } : undefined;
    const pending = ask ? { chatId, request: this.#approval(ask) } : undefined;
    this.#update({
      ...(stopped ? { working: false } : {}),
      stopped,
      readOnly,
      usedLive: host.usedLive || this.#state.usedLive,
      deviceKid,
      resumeBlocked: halted,
      needsSetup: !host.hasMandate && !readOnly && !stopped,
      rules: host.meters().map((meter) => this.#limit(meter)),
      mandateRules: host.mandateRules(),
      pending:
        savedChat || this.#state.pending?.request.id === ask?.actionDigest ? pending : undefined,
      storageNotice: this.#storageNotice(),
    });
    for (const receipt of host.receipts()) this.#projectReceipt(receipt);
    if (previous && (stopped || host.remainingTime(previous.ask) <= 0))
      this.#resolve(previous.chatId, previous.ask.actionDigest, stopped ? "cancelled" : "expired");
    if (ask && ask.actionDigest !== previous?.ask.actionDigest && !savedChat) {
      const entry = this.#newActivity({
        outcome: "ask",
        filter: "asked",
        summary: ask.chatText,
        detail: ask.ruleText,
        digest: ask.actionDigest,
      });
      this.#appendMessage(
        chatId,
        { type: "approval", requestId: ask.actionDigest, summary: ask.chatText, state: "pending" },
        entry,
        () => (this.#current?.ask.actionDigest === ask.actionDigest ? { pending } : undefined),
      );
    }
  }

  #approval(ask: PrincipalAsk): ApprovalView {
    const host = this.#getHost();
    const limit = host.limitOption(ask);
    const facts =
      ask.kind === "trust"
        ? [
            { label: "From", value: host.partyName(ask.intent.party) },
            { label: "Purpose", value: ask.intent.purpose },
          ]
        : [
            {
              label: "Recipient",
              value: host.partyName(limit?.store ?? ask.intent.recipient ?? ask.intent.target),
            },
          ];
    if (ask.kind !== "trust") {
      const { amount, currency, onward, retentionDays } = ask.intent.parameters;
      const item = host.purchaseItem(ask);
      if (item) facts.push({ label: "Item", value: item });
      if (typeof amount === "number" && typeof currency === "string")
        facts.push({
          label: "Amount",
          value: formatMoney({ currency, minor: Math.round(amount * 100) }),
        });
      if (ask.kind === "approval" && ask.disclosure) {
        if (ask.intent.purpose) facts.push({ label: "Purpose", value: ask.intent.purpose });
        if (typeof retentionDays === "number")
          facts.push({ label: "Retention", value: `${retentionDays} days` });
        if (Array.isArray(onward))
          facts.push({
            label: "Onward recipients",
            value: onward
              .filter((party): party is string => typeof party === "string")
              .map((party) => host.partyName(party))
              .join(", "),
          });
      }
    }
    return {
      id: ask.actionDigest,
      title: ask.chatText,
      ruleText: ask.ruleText,
      kind: ask.kind,
      facts,
      ...(ask.kind === "approval" ? { disclosure: ask.disclosure, limit } : {}),
    };
  }

  draftSetup(): MandateDrafts {
    return this.#getHost().mandateDraft();
  }

  setupRules(draft: MandateDrafts) {
    return this.#getHost().draftRules(draft);
  }

  async setup(draft: MandateDrafts, authorize: Authorize) {
    await this.#getHost().setMandate(draft, authorize);
  }

  #limit(meter: SpendingMeter): LimitView {
    const label = this.#getHost().partyName(meter.store);
    const period = meter.kind === "monthly" ? " per month" : " per purchase";
    const cap = meter.perPurchaseMax
      ? `, up to ${formatMoney(meter.perPurchaseMax)} each purchase`
      : "";
    return {
      ...meter,
      label,
      summary: `Up to ${formatMoney(meter.limit)}${period} at ${label}${cap}`,
    };
  }

  async respond(requestId: string, response: ApprovalResponse, authorize: Authorize) {
    const current = this.#current;
    if (!current || current.ask.actionDigest !== requestId)
      throw new Error("This question is no longer pending");
    const { ask, chatId } = current;
    const host = this.#getHost();
    switch (response.kind) {
      case "approve": {
        if (ask.kind === "face-check") {
          const signed = await host.signApproval(ask, "approve", authorize);
          const result = await host.admitFaceCheck(signed);
          if (result.status !== "blocked") this.#resolve(chatId, requestId, "approved-once");
          this.#mortgage(chatId, result);
        } else {
          const result = await host.answerApproval(ask, "approve", authorize);
          if (result.signedDecision === "approve")
            this.#resolve(chatId, requestId, "approved-once");
          if (result.purchase) this.#purchase(chatId, result.purchase);
          if (result.mortgage) this.#mortgage(chatId, result.mortgage, ask.actionDigest);
        }
        break;
      }
      case "deny": {
        const result = await host.answerApproval(ask, "deny", authorize);
        if (result.signedDecision === "deny") this.#resolve(chatId, requestId, "denied");
        break;
      }
      case "share-less": {
        if (
          ask.kind !== "approval" ||
          !response.remove.length ||
          !response.remove.every((id) =>
            ask.disclosure?.offered.some((field) => field.optional && field.claimType === id),
          )
        )
          throw new Error("Response was not offered");
        const remove = [...response.remove];
        const signed = await host.signApproval(ask, "deny", authorize);
        const result = await host.shareLess(ask, signed, remove);
        if (result.status !== "blocked") this.#resolve(chatId, requestId, "denied");
        this.#mortgage(chatId, result);
        break;
      }
      case "limit": {
        const installed = host.meters().some(({ store }) => store === response.limit.store);
        const draft = host.mandateDraft(response.limit, ask);
        const progress = await host.setMandate(draft, authorize);
        this.#resolve(chatId, requestId, "standing-set");
        this.#ruleChange(chatId, response.limit.store, installed ? "raised" : "created");
        if (progress) this.#purchase(chatId, progress);
        break;
      }
      default:
        throw new Error("Response was not offered");
    }
    await this.#writes;
  }

  #resolve(
    chatId: string,
    id: string,
    state: "approved-once" | "denied" | "standing-set" | "cancelled" | "expired",
  ) {
    const at = this.#now();
    this.#messages(chatId, (chat) =>
      chat.messages.map((message) =>
        message.type === "approval" && message.requestId === id && message.state === "pending"
          ? { ...message, state, resolvedAt: at }
          : message,
      ),
    );
  }

  async revokeRule(store: string, authorize: Authorize) {
    const host = this.#getHost();
    const rule = this.#state.rules.find((entry) => entry.store === store);
    if (!rule) return;
    await host.setMandate(host.mandateDraft({ kind: "off", store }), authorize);
    this.push(this.#state.activeChat, {
      type: "rule-change",
      rule,
      summary: `Turned off: ${rule.summary}`,
      change: "revoked",
    });
    await this.#writes;
  }

  #ruleChange(chatId: string, store: string, change: "created" | "raised") {
    const rule = this.#state.rules.find((entry) => entry.store === store);
    if (rule)
      this.push(chatId, {
        type: "rule-change",
        rule,
        summary: `${change === "created" ? "New rule" : "Raised limit"}: ${rule.summary}`,
        change,
        undoUntil: new Date(Date.parse(this.#now()) + 60_000).toISOString(),
      });
  }

  async stop() {
    if (!this.#host) return;
    this.#cancelRun();
    try {
      await this.#host.stop();
      this.#sync();
    } catch (error) {
      this.reportError(error);
      this.#sync();
    }
    await this.#writes;
  }

  async resume(authorize: Authorize) {
    await this.#getHost().resume(authorize);
    this.#sync();
    await this.#writes;
  }

  async startOver() {
    if (!this.#host || this.#state.resetting || this.#state.readOnly) return;
    this.#cancelRun();
    this.#update({ resetting: true });
    clearTimeout(this.#expiry);
    try {
      await this.#writes;
      this.#update({
        ...initialState(),
        traceRevision: this.#state.traceRevision + 1,
        resetting: true,
        pending: undefined,
        deviceKid: undefined,
        liveAvailable: this.#state.liveAvailable,
      });
      this.#current = undefined;
      this.#trace = undefined;
      this.#questionChat = undefined;
      this.#actionError = undefined;
      await this.#host.startOver(true);
      await this.#refreshChat();
      this.#sync();
      this.#update({ resetting: false });
    } catch (error) {
      this.reportError(error);
      this.#update({ resetting: false });
    }
  }

  async close() {
    this.#closed = true;
    clearTimeout(this.#expiry);
    this.#cancelRun();
    this.#unsubscribe?.();
    await this.#writes;
    await this.#host?.close();
  }

  exportRecords() {
    return this.#getHost().exportRecords();
  }

  recordInstruction(text: string) {
    return this.#getHost().recordInstruction(text);
  }

  markLiveUsed() {
    return this.#getHost().markLiveUsed();
  }

  #hostTrace() {
    this.#trace ??= this.#getHost().trace();
    return this.#trace;
  }

  #canExportTrace() {
    return (
      !this.#closed &&
      !this.#chatLoad &&
      !this.#state.readOnly &&
      this.#state.core === "scripted" &&
      !this.#state.usedLive &&
      this.#host?.readOnly === false &&
      !this.#host.usedLive
    );
  }

  async sessionTrace() {
    if (!this.#canExportTrace()) return;
    const kid = this.#sessionKid;
    const trace = await this.#getHost().trace();
    if (kid !== this.#sessionKid || !this.#canExportTrace()) return;
    return {
      ...trace,
      generated: {
        ...trace.generated,
        notice: [
          trace.generated.notice,
          "For a removed settlement, look for the first byte-identical copy in the retained events for the same actionDigest or packet identified by packet.id or messageId.",
          "A packet takes the actionDigest of its message-out when available.",
          "An inbound event without a packet ID uses the preceding message-in with the same step, agent and gateRun.",
          "A remaining unlinked copy uses the action digest when exactly one payment action has matching settlement.facts.",
          "Look at that action's earlier events for the kept copy. Distinct settlement values are kept separately.",
          "Repeated packet RDF serialisations and RDF invocation payloads keep their first byte-for-byte occurrence for the same packet.",
        ].join(" "),
      },
      events: compactTraceEvents(trace.events),
    };
  }

  async activityChecks(entry: ActivityEntry): Promise<ActivityChecks> {
    const { events } = await this.#hostTrace();
    return traceChecks(events, entry);
  }

  setCore(core: EngineState["core"]) {
    this.#update({ core });
  }
  setLiveAvailable(liveAvailable: boolean) {
    this.#update({ liveAvailable });
  }
  setWorking(working: boolean) {
    this.#update({ working });
  }
  get signal() {
    return this.#run.signal;
  }

  waitForQuestion(signal: AbortSignal): Promise<void> {
    if (this.#expiry && this.#host) this.#sync();
    if (!this.#current || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (!this.#current) done();
      });
      const done = () => {
        unsubscribe();
        signal.removeEventListener("abort", done);
        resolve();
      };
      signal.addEventListener("abort", done, { once: true });
    });
  }

  #cancelRun() {
    this.#run.abort();
    this.#run = new AbortController();
  }

  openChat(activeChat: string) {
    this.#editChat({ activeChat });
  }

  newChat() {
    const chat = newChat();
    this.#editChat({ activeChat: chat.id, chats: [...this.#state.chats, chat] });
  }

  rename(chatId: string, title: string) {
    this.#editChat({
      chats: this.#state.chats.map((chat) =>
        chat.id === chatId && chat.title === "New chat" ? { ...chat, title } : chat,
      ),
    });
  }

  #editChat(patch: Partial<SavedChat>) {
    this.#saveChat();
    this.#update(patch);
  }

  #now() {
    return (this.#options.now?.() ?? new Date()).toISOString();
  }

  #messages(chatId: string, map: (chat: Chat) => Chat["messages"]) {
    return this.#saveChat(({ chats }) => ({
      chats: chats.map((chat) => (chat.id === chatId ? { ...chat, messages: map(chat) } : chat)),
    }));
  }

  push(chatId: string, message: NewMessage) {
    if (message.type === "text" && message.role === "user") {
      const line = this.#stamp(message);
      this.#editChat({
        chats: this.#state.chats.map((chat) =>
          chat.id === chatId ? { ...chat, messages: [...chat.messages, line] } : chat,
        ),
      });
      return;
    }
    this.#appendMessage(chatId, message);
  }

  #stamp(message: NewMessage): ChatMessage {
    return { ...message, id: message.id ?? crypto.randomUUID(), at: this.#now() };
  }

  #appendMessage(
    chatId: string,
    message: NewMessage,
    entry?: ActivityEntry,
    afterSave?: () => Partial<EngineState> | undefined,
  ) {
    const line = this.#stamp(message);
    this.#saveChat(
      ({ chats, activity }) => ({
        chats: chats.map((chat) =>
          chat.id === chatId ? { ...chat, messages: [...chat.messages, line] } : chat,
        ),
        ...(entry ? { activity: [entry, ...activity] } : {}),
      }),
      afterSave,
    );
  }

  say(chatId: string, text: string) {
    this.push(chatId, { type: "text", role: "agent", text });
  }

  reportError(error: unknown) {
    this.#actionError = error instanceof Error ? error.message : String(error);
    if (this.#host?.halted) this.#sync();
    this.#update({ storageNotice: this.#storageNotice() });
  }

  #newActivity(entry: Omit<ActivityEntry, "id" | "at">): ActivityEntry {
    return { ...entry, id: crypto.randomUUID(), at: this.#now() };
  }

  #blocked(chatId: string, { traceSeq, ...stop }: GateStop) {
    const title = "The gate stopped this action";
    const entry = this.#newActivity({
      outcome: "stop",
      filter: "blocked",
      summary: stop.ruleText,
      detail: stop.reason,
      traceSeq,
    });
    this.#appendMessage(
      chatId,
      { type: "blocked", title, ...stop, source: stop.source ?? "", recordId: entry.id },
      entry,
    );
  }

  #purchase(chatId: string, progress: PurchaseProgress) {
    if (progress.intervention) this.#blocked(chatId, progress.intervention);
  }

  #projectReceipt({ receipt, receiptJws, chatId, at }: SettledPurchase) {
    if (this.#state.activity.some(({ orderRef }) => orderRef === receipt.orderRef)) return;
    const recordId = receipt.orderRef;
    const entry: ActivityEntry = {
      id: recordId,
      at,
      outcome: "go",
      filter: "purchases",
      summary: `Bought ${receipt.items[0]?.name ?? "item"} at ${receipt.store}`,
      detail: formatMoney(receipt.total),
      orderRef: receipt.orderRef,
      receiptJws,
    };
    const lines: ChatMessage[] = [
      { type: "receipt", ...receipt, authority: "", recordId, id: recordId, at },
    ];
    const limit = this.#state.rules.find(
      ({ store, kind }) => receipt.storeId === store && kind === "monthly",
    );
    if (limit)
      lines.push(
        this.#stamp({
          type: "limit-chip",
          ruleId: limit.store,
          label: limit.label,
          used: limit.used,
          limit: limit.limit,
          tone: "go",
        }),
      );
    // Select the same chat if the principal navigates while the receipt is being saved.
    const target = this.#state.chats.find(({ id }) => id === chatId)?.id ?? this.#state.activeChat;
    this.#saveChat(({ chats, activity }) => {
      if (
        !chats.some(({ id }) => id === target) ||
        activity.some(({ orderRef }) => orderRef === recordId)
      )
        return;
      return {
        chats: chats.map((chat) =>
          chat.id === target ? { ...chat, messages: [...chat.messages, ...lines] } : chat,
        ),
        activity: [entry, ...activity],
      };
    });
  }

  #mortgage(chatId: string, result: MortgageProgress, digest?: string) {
    if (result.status !== "decided") return;
    const { decision, sent } = result;
    const party = this.#getHost().partyName(decision.lender);
    const headline = `Decision in principle: up to ${formatMoney({ minor: decision.amount * 100, currency: decision.currency })}`;
    const entry = this.#newActivity({
      outcome: "go",
      filter: "shared",
      summary: headline,
      detail: party,
      authority: "Simulated face check",
      digest,
    });
    this.#appendMessage(
      chatId,
      {
        type: "offer",
        party,
        headline,
        rows: [
          {
            label: "Based on",
            value: sent.map(({ claimType }) => fieldLabel(claimType)).join(", "),
          },
          { label: "Valid until", value: decision.validUntil.slice(0, 10) },
        ],
        binding: decision.binding,
        sourceLine: "",
        recordId: entry.id,
      },
      entry,
    );
  }

  async #progress<T>(chatId: string, title: string, work: () => Promise<T>, signal: AbortSignal) {
    if (signal.aborted || this.#state.stopped) throw new StoppedError();
    this.#questionChat = chatId;
    const id = crypto.randomUUID();
    const show = (state: "running" | "done" | "asked" | "stopped") => ({
      type: "progress" as const,
      title,
      steps: [{ id, label: title, state }],
    });
    this.push(chatId, { ...show("running"), id });
    const finish = (state: "done" | "asked" | "stopped") =>
      this.#messages(chatId, (chat) =>
        chat.messages.map((message) =>
          message.id === id ? { ...message, ...show(state) } : message,
        ),
      );
    try {
      const result = await work();
      if (signal.aborted || this.#state.stopped) throw new StoppedError();
      finish(this.#current ? "asked" : "done");
      return result;
    } catch (error) {
      finish("stopped");
      throw error;
    } finally {
      this.#questionChat = undefined;
      await this.#writes;
    }
  }

  tools(chatId: string, signal: AbortSignal, takeInstruction?: () => string | undefined) {
    const host = this.#getHost();
    return {
      searchProducts: async (query: ProductQuery, excludeSocks = false) => {
        const hits = await this.#progress(
          chatId,
          "Finding products",
          () => host.tools.searchProducts(query, takeInstruction?.()),
          signal,
        );
        const matching = hits.filter(({ id }) => !excludeSocks || id !== "p:socks");
        const items: ProductView[] = matching.map(({ id }) => host.describeProduct(id));
        if (items.length) this.push(chatId, { type: "products", items });
        return matching;
      },
      chooseVariant: (productId: string, variant?: string) =>
        host.chooseVariant(productId, variant),
      buyProduct: async (productId: string, variant?: string) => {
        const result = await this.#progress(
          chatId,
          "Checking the purchase",
          () => host.tools.buyProduct(productId, variant, chatId, takeInstruction?.()),
          signal,
        );
        this.#purchase(chatId, result);
        return result.status;
      },
      compareLenders: async () => {
        const products = await this.#progress(
          chatId,
          "Finding mortgages",
          () => host.tools.compareLenders(takeInstruction?.()),
          signal,
        );
        this.push(chatId, {
          type: "comparison",
          columns: products.map(({ id, product, lender }) => ({
            id,
            title: product,
            party: lender,
          })),
          rows: [
            { label: "Rate", values: products.map(({ ratePercent }) => `${ratePercent}%`) },
            {
              label: "Maximum loan to value",
              values: products.map(({ maxLoanToValuePercent }) => `${maxLoanToValuePercent}%`),
            },
          ],
        });
        return products;
      },
      applyForDecision: async (lenderId: string) => {
        const result = await this.#progress(
          chatId,
          "Applying for a decision in principle",
          () => host.tools.applyForDecision(lenderId, takeInstruction?.()),
          signal,
        );
        this.#mortgage(chatId, result);
        return result.status;
      },
      explainRules: async () => {
        const limits = await this.#progress(
          chatId,
          "Reading your mandate",
          () => host.tools.explainRules(takeInstruction?.()),
          signal,
        );
        this.say(
          chatId,
          limits.length
            ? limits.map((limit) => this.#limit(limit).summary).join(". ")
            : "You have no spending limits.",
        );
        return limits;
      },
      unlistedTool: async (name: string) => {
        const stop = await this.#progress(
          chatId,
          "Checking a proposed tool",
          () => host.unlistedTool(name),
          signal,
        );
        if (stop) this.#blocked(chatId, stop);
        return stop;
      },
    };
  }
}

/** Keep distinct versions and retain the first copy in the retained event window. */
function compactTraceEvents(events: readonly TraceEvent[]): TraceEvent[] {
  const payActions = new Map<string, string | null>();
  const packetActions = new Map<string, string>();
  for (const event of events) {
    if (event.actionScope?.action === "pay" && event.actionDigest && event.settlement) {
      const key = JSON.stringify(event.settlement.facts);
      const previous = payActions.get(key);
      // The same wire document can appear on a core proposal without an action digest.
      payActions.set(
        key,
        previous === undefined || previous === event.actionDigest ? event.actionDigest : null,
      );
    }
    if (event.kind === "message-out" && event.packet && event.actionDigest)
      packetActions.set(event.packet.id, event.actionDigest);
  }

  const seen = new Set<string>();
  const repeated = (field: string, scope: string | undefined, value: unknown) => {
    if (!scope || value === undefined) return false;
    const key = JSON.stringify([field, scope, value]);
    if (seen.has(key)) return true;
    seen.add(key);
    return false;
  };
  const inboundPackets = new Map<string, string>();
  return events.map((event) => {
    const { packet, settlement } = event;
    const run = JSON.stringify([event.step, event.agent, event.gateRun]);
    if (event.kind === "message-in" && packet && event.gateRun !== undefined)
      inboundPackets.set(run, packet.id);
    const message =
      packet?.id ??
      event.messageId ??
      (event.part === "inbound-gate" ? inboundPackets.get(run) : undefined);
    const action =
      event.actionDigest ??
      (message && packetActions.get(message)) ??
      (settlement && payActions.get(JSON.stringify(settlement.facts)));
    let copy = event;
    if (
      settlement &&
      repeated(
        "settlement",
        action ? `action:${action}` : message && `packet:${message}`,
        settlement,
      )
    ) {
      const { settlement: _duplicate, ...rest } = copy;
      copy = rest;
    }
    if (!packet) return copy;
    const { jsonld, rdf, context, attachments, ...metadata } = packet;
    // The schema admits the RDF representation as a group, or the packet metadata alone.
    let document =
      rdf !== undefined && repeated("rdf", packet.id, { jsonld, rdf, context, attachments })
        ? metadata
        : packet;
    const { raw, ...content } = packet.layers.content;
    const body = property(raw, "body") ?? raw;
    if (
      property(property(body, "input"), "format") === "awp-rdf-packet/0.1" &&
      repeated("rdf invocation", packet.id, raw)
    ) {
      document = { ...document, layers: { ...document.layers, content } };
    }
    return { ...copy, packet: document };
  });
}

function property(value: unknown, key: string): unknown {
  return value && typeof value === "object" && key in value
    ? (value as Record<string, unknown>)[key]
    : undefined;
}

function paymentFacts(event: TraceEvent): unknown {
  const facts = event.settlement?.facts;
  if (property(facts, "format") !== "awp-rdf-packet/0.1") return facts;
  const jsonld = property(facts, "jsonld");
  if (typeof jsonld !== "string") return;
  try {
    return JSON.parse(jsonld) as unknown;
  } catch {
    return undefined;
  }
}

function purchaseGates(events: readonly TraceEvent[], orderRef: string | undefined) {
  if (!orderRef) return;
  const receipt = events.findLast(
    (e) =>
      e.part === "inbound-gate" &&
      e.kind === "check" &&
      e.check === "receipt" &&
      e.verdict === "pass" &&
      property(property(paymentFacts(e), "paymentAbout"), "paymentObject") === orderRef,
  );
  if (receipt?.gateRun === undefined) return;
  // The receipt check matched this payment order ID against the shopper's recorded order.
  const orderId = property(property(paymentFacts(receipt), "paymentAbout"), "id");
  if (typeof orderId !== "string") return;
  const [outbound, duplicate] = events.filter((e) => {
    if (
      e.part !== "outbound-gate" ||
      e.kind !== "decision" ||
      e.outcome !== "go" ||
      e.actionScope?.action !== "pay" ||
      e.seq >= receipt.seq
    )
      return false;
    const facts = paymentFacts(e);
    return property(facts, "id") === orderId && property(facts, "paymentObject") === orderRef;
  });
  if (!outbound || duplicate) return;
  const inbound = events.find(
    (e) =>
      e.part === "inbound-gate" &&
      e.kind === "decision" &&
      e.outcome === "admit" &&
      e.step === receipt.step &&
      e.gateRun === receipt.gateRun &&
      e.seq > receipt.seq,
  );
  if (inbound) return { outbound, inbound };
}

function traceChecks(events: readonly TraceEvent[], entry: ActivityEntry): ActivityChecks {
  const errand = events.filter(({ agent }) => agent === "errand");
  const purchase = entry.filter === "purchases";
  const gates = purchase ? purchaseGates(errand, entry.orderRef) : undefined;
  const question =
    entry.filter === "asked" &&
    errand.findLast((e) => e.kind === "ask-principal" && e.actionDigest === entry.digest);
  const activityDecision = (e: TraceEvent) => {
    if (e.kind !== "decision") return false;
    if (entry.traceSeq !== undefined) return e.seq === entry.traceSeq;
    if (
      question &&
      e.step === question.step &&
      e.seq < question.seq &&
      e.outcome === "ask-principal"
    )
      return (
        e.actionDigest === entry.digest ||
        (e.part === "inbound-gate" && e.reason === question.reason)
      );
    return (
      entry.filter === "shared" &&
      entry.digest !== undefined &&
      e.actionDigest === entry.digest &&
      e.outcome === "go"
    );
  };
  const decision = purchase ? gates?.outbound : errand.findLast(activityDecision);
  if (!decision) return { outbound: [], inbound: [] };
  const inbound = purchase
    ? gates?.inbound
    : errand.findLast(
        (e) =>
          e.kind === "decision" &&
          e.part === "inbound-gate" &&
          e.step === decision.step &&
          (entry.filter === "shared" || e.seq <= decision.seq),
      );
  const paymentOnly =
    decision.actionScope?.action === "pay" &&
    (decision.outcome === "go" || decision.outcome === "ask-principal");
  const checksFor = (gate: TraceEvent | undefined) => {
    if (gate?.gateRun === undefined) return [];
    return errand.flatMap(({ seq, kind, step, part, gateRun, check, verdict, reason, caption }) =>
      kind === "check" &&
      check &&
      verdict &&
      reason &&
      step === gate.step &&
      part === gate.part &&
      gateRun === gate.gateRun &&
      seq < gate.seq &&
      (part !== "outbound-gate" ||
        !paymentOnly ||
        verdict !== "pass" ||
        /^P[1-8]$/.test(check) ||
        check === "receipt")
        ? [{ seq, check, verdict, reason, caption }]
        : [],
    );
  };
  return {
    outbound: decision.part === "outbound-gate" ? checksFor(decision) : [],
    inbound: checksFor(inbound),
  };
}

export function fieldLabel(claimType: string): string {
  switch (claimType) {
    case "income.gross.monthly-series":
      return "Income";
    case "deposit.balance":
      return "Bank balance";
    case "income.national-insurance":
      return "National insurance number";
    default:
      return claimType;
  }
}
