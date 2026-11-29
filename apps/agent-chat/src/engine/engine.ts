// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney } from "@jeswr/agent-consent";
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
import type { ActivityEntry, Chat, EngineState, NewMessage, ProductView } from "./types.js";

export { AGENT_NAME, PERSONAS, PRINCIPAL, SIGN_INS } from "./presentation.js";
export type { Authorize, SpendingLimit };
export type MandateRuleView = ReturnType<EngineHost["mandateRules"]>[number];
export type LimitView = SpendingMeter & { label: string; summary: string };
type LimitOption = NonNullable<ReturnType<EngineHost["limitOption"]>>;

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
    core: "scripted",
    liveAvailable: false,
  } satisfies EngineState;
}

export class Engine {
  readonly ready: Promise<void>;
  readonly demoMode: boolean;
  readonly #options: EngineOptions;
  readonly #storage: EngineStorage;
  #host?: EngineHost;
  #unsubscribe?: () => void;
  #state: EngineState = initialState();
  #listeners = new Set<() => void>();
  #current?: { ask: PrincipalAsk; chatId: string };
  #questionChat?: string;
  #writes: Promise<void> = Promise.resolve();
  #run = new AbortController();
  #sessionKid?: string;
  #closed = false;
  #actionError?: string;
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
      const { EngineHost } = await import("./host/host.js");
      const host = await EngineHost.open({
        ...this.#options,
        storage: this.#storage,
        commit: this.#options.commit ?? "local",
      });
      if (this.#closed) {
        await host.close();
        return;
      }
      this.#host = host;
      this.#unsubscribe = host.subscribe(() => this.#sync());
      await this.#loadChat(host.deviceKid);
      this.#sync();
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
    for (const listener of this.#listeners) listener();
  }

  #getHost(): EngineHost {
    if (!this.#host) throw new Error("The agent is not ready");
    return this.#host;
  }

  async #loadChat(kid?: string) {
    this.#sessionKid = kid;
    const saved = kid ? await this.#storage.loadChat?.(kid).catch(() => undefined) : undefined;
    if (
      kid !== this.#sessionKid ||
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
    this.#update({ ...saved, activity });
    if (
      activity.some((entry, index) => entry !== saved.activity[index]) &&
      kid &&
      !this.#getHost().readOnly
    )
      this.#saveChat(kid);
  }

  #saveChat(kid = this.#state.deviceKid): void {
    const { chats, activeChat, activity } = this.#state;
    if (!kid || this.#host?.readOnly !== false || !this.#storage.saveChat) return;
    const chat: SavedChat = { chats, activeChat, activity };
    this.#writes = this.#writes
      .then(() => this.#storage.saveChat?.(kid, chat))
      .catch(() => undefined);
  }

  flushPersistence() {
    return this.#writes;
  }

  #sync() {
    if (this.#closed) return;
    const host = this.#getHost();
    const { deviceKid, halted, notices, readOnly, stopped } = host;
    if (deviceKid !== this.#sessionKid) {
      clearTimeout(this.#expiry);
      this.#cancelRun();
      this.#current = undefined;
      this.#questionChat = undefined;
      this.#update({
        ...initialState(),
        pending: undefined,
        liveAvailable: this.#state.liveAvailable,
      });
      void this.#loadChat(deviceKid).then(() => {
        if (this.#host === host) this.#sync();
      });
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
    this.#update({
      ...(stopped ? { working: false } : {}),
      stopped,
      readOnly,
      deviceKid,
      resumeBlocked: halted,
      needsSetup: !host.hasMandate && !readOnly && !stopped,
      rules: host.meters().map((meter) => this.#limit(meter)),
      mandateRules: host.mandateRules(),
      pending: ask ? { chatId, request: this.#approval(ask) } : undefined,
      storageNotice: this.#actionError ?? notices.join(" "),
    });
    for (const receipt of host.receipts()) this.#projectReceipt(receipt);
    if (previous && (stopped || host.remainingTime(previous.ask) <= 0))
      this.#resolve(previous.chatId, previous.ask.actionDigest, stopped ? "cancelled" : "expired");
    if (ask && ask.actionDigest !== previous?.ask.actionDigest && !savedChat) {
      this.#activity({
        outcome: "ask",
        filter: "asked",
        summary: ask.chatText,
        detail: ask.ruleText,
        digest: ask.actionDigest,
      });
      this.push(chatId, {
        type: "approval",
        requestId: ask.actionDigest,
        summary: ask.chatText,
        state: "pending",
      });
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
          if (result.mortgage) this.#mortgage(chatId, result.mortgage);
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
  }

  async resume(authorize: Authorize) {
    await this.#getHost().resume(authorize);
    this.#sync();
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
        resetting: true,
        pending: undefined,
        deviceKid: undefined,
        liveAvailable: this.#state.liveAvailable,
      });
      this.#current = undefined;
      this.#questionChat = undefined;
      this.#actionError = undefined;
      await this.#host.startOver(true);
      await this.#loadChat(this.#host.deviceKid);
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
    if (!this.#state.pending || signal.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const unsubscribe = this.subscribe(() => {
        if (!this.#state.pending) done();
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
    this.#update({ activeChat });
    this.#saveChat();
  }

  newChat() {
    const chat = newChat();
    this.#update({ activeChat: chat.id, chats: [...this.#state.chats, chat] });
    this.#saveChat();
  }

  rename(chatId: string, title: string) {
    this.#update({
      chats: this.#state.chats.map((chat) =>
        chat.id === chatId && chat.title === "New chat" ? { ...chat, title } : chat,
      ),
    });
    this.#saveChat();
  }

  #now() {
    return (this.#options.now?.() ?? new Date()).toISOString();
  }

  #messages(chatId: string, map: (chat: Chat) => Chat["messages"]) {
    this.#update({
      chats: this.#state.chats.map((chat) =>
        chat.id === chatId ? { ...chat, messages: map(chat) } : chat,
      ),
    });
    this.#saveChat();
  }

  push(chatId: string, message: NewMessage) {
    this.#messages(chatId, (chat) => [
      ...chat.messages,
      { ...message, id: message.id ?? crypto.randomUUID(), at: this.#now() },
    ]);
  }

  say(chatId: string, text: string) {
    this.push(chatId, { type: "text", role: "agent", text });
  }

  reportError(error: unknown) {
    this.#actionError = error instanceof Error ? error.message : String(error);
    if (this.#host?.halted) this.#sync();
    this.#update({ storageNotice: this.#actionError });
  }

  #activity(entry: Omit<ActivityEntry, "id" | "at" | "checks">): string {
    const id = crypto.randomUUID();
    this.#update({
      activity: [{ ...entry, checks: [], id, at: this.#now() }, ...this.#state.activity],
    });
    return id;
  }

  #blocked(chatId: string, stop: GateStop) {
    const title = "The gate stopped this action";
    const recordId = this.#activity({
      outcome: "stop",
      filter: "blocked",
      summary: stop.ruleText,
      detail: stop.reason,
    });
    this.push(chatId, { type: "blocked", title, ...stop, source: stop.source ?? "", recordId });
  }

  #purchase(chatId: string, progress: PurchaseProgress) {
    if (progress.intervention) this.#blocked(chatId, progress.intervention);
  }

  #projectReceipt({ receipt, receiptJws, chatId, at }: SettledPurchase) {
    if (this.#state.activity.some(({ orderRef }) => orderRef === receipt.orderRef)) return;
    const target =
      this.#state.chats.find(({ id }) => id === chatId) ??
      this.#state.chats.find(({ id }) => id === this.#state.activeChat);
    if (!target) return;
    const recordId = receipt.orderRef;
    const entry: ActivityEntry = {
      id: recordId,
      at,
      outcome: "go",
      filter: "purchases",
      checks: [],
      summary: `Bought ${receipt.items[0]?.name ?? "item"} at ${receipt.store}`,
      detail: formatMoney(receipt.total),
      orderRef: receipt.orderRef,
      receiptJws,
    };
    const line = {
      type: "receipt" as const,
      ...receipt,
      authority: "",
      recordId,
      id: recordId,
      at,
    };
    this.#update({
      activity: [entry, ...this.#state.activity],
      chats: this.#state.chats.map((chat) =>
        chat === target ? { ...chat, messages: [...chat.messages, line] } : chat,
      ),
    });
    this.#saveChat();
    const limit = this.#state.rules.find(
      ({ store, kind }) => receipt.storeId === store && kind === "monthly",
    );
    if (limit)
      this.push(target.id, {
        type: "limit-chip",
        ruleId: limit.store,
        label: limit.label,
        used: limit.used,
        limit: limit.limit,
        tone: "go",
      });
  }

  #mortgage(chatId: string, result: MortgageProgress) {
    if (result.status !== "decided") return;
    const { decision, sent } = result;
    const party = this.#getHost().partyName(decision.lender);
    const headline = `Decision in principle: up to ${formatMoney({ minor: decision.amount * 100, currency: decision.currency })}`;
    const recordId = this.#activity({
      outcome: "go",
      filter: "shared",
      summary: headline,
      detail: party,
      authority: "Simulated face check",
    });
    this.push(chatId, {
      type: "offer",
      party,
      headline,
      rows: [
        { label: "Based on", value: sent.map(({ claimType }) => fieldLabel(claimType)).join(", ") },
        { label: "Valid until", value: decision.validUntil.slice(0, 10) },
      ],
      binding: decision.binding,
      sourceLine: "",
      recordId,
    });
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
      finish(this.#state.pending ? "asked" : "done");
      return result;
    } catch (error) {
      finish("stopped");
      throw error;
    } finally {
      this.#questionChat = undefined;
    }
  }

  tools(chatId: string, signal: AbortSignal) {
    const host = this.#getHost();
    return {
      searchProducts: async (query: ProductQuery, excludeSocks = false) => {
        const hits = await this.#progress(
          chatId,
          "Finding products",
          () => host.tools.searchProducts(query),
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
          () => host.tools.buyProduct(productId, variant, chatId),
          signal,
        );
        this.#purchase(chatId, result);
        return result.status;
      },
      compareLenders: async () => {
        const products = await this.#progress(
          chatId,
          "Finding mortgages",
          () => host.tools.compareLenders(),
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
          () => host.tools.applyForDecision(lenderId),
          signal,
        );
        this.#mortgage(chatId, result);
        return result.status;
      },
      explainRules: async () => {
        const limits = await this.#progress(
          chatId,
          "Reading your mandate",
          () => host.tools.explainRules(),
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
