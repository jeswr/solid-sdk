// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
import { formatMoney, toMinor } from "@jeswr/agent-consent";
import type { OwnerApproval } from "@jeswr/agent-reference/host";
import { decodeJwt, decodeProtectedHeader } from "jose";
import type { EngineHost, MandateDrafts, PrincipalAsk } from "./host/host.js";
import type { Authorize, EngineOpenOptions, SettledPurchase } from "./host/persist.js";
import { sameReceipt } from "./host/receipt-match.js";
import { ruleViews } from "./host/rule-views.js";
import type {
  GateStop,
  MortgageProgress,
  ProductQuery,
  PurchaseProgress,
  PurchaseReceipt,
  SpendingLimit,
  SpendingMeter,
} from "./host/tools.js";
import { traceChecks } from "./host/trace-checks.js";
import { type AppMode, sessionMode } from "./mode.js";
import { isSavedActivity, isSavedChat, isSavedMessage } from "./saved-chat.js";
import {
  CHAT_HANDOVER_FAILED,
  type EngineStorage,
  IN_MEMORY,
  indexedDbEngineStorage,
  type SavedChat,
  withChatSaveDeadline,
} from "./storage.js";
import {
  type ActivityChecks,
  type ActivityEntry,
  type Chat,
  type ChatMessage,
  type EngineState,
  type NewMessage,
  type ProductView,
  SAVED_HISTORY,
} from "./types.js";
import type { WorkerHost } from "./worker/proxy.js";

export { displayableReceipt } from "./host/receipt-match.js";
export { AGENT_NAME, PERSONAS, PRINCIPAL, SIGN_INS } from "./presentation.js";
export type { Authorize, SpendingLimit };
export type MandateRuleView = ReturnType<EngineHost["mandateRules"]>[number];
export type LimitView = SpendingMeter & { label: string; summary: string };
/**
 * A recorded major-unit amount for display, converted with agent-consent's ISO 4217 table.
 * A code without an ISO 4217 minor unit is shown as recorded rather than guessed.
 */
export function amountText(amount: number, currency: string): string {
  try {
    return formatMoney({ currency, minor: toMinor(amount, currency) });
  } catch {
    return `${amount} ${currency}`;
  }
}

type LimitOption = NonNullable<ReturnType<EngineHost["limitOption"]>>;
type ChatChange = (chat: SavedChat) => Partial<SavedChat> | undefined;
interface ChatContext {
  readonly kid: string | undefined;
  readonly owner: number | undefined;
  readonly readOnly: boolean;
}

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
  readonly openHost?: (options: EngineOpenOptions) => Promise<EngineHost | WorkerHost>;
}

export class StoppedError extends Error {}

const SIGNED_AUTHORITY = {
  approve: "You approved this on this device",
  deny: "You declined this on this device",
} as const;

export const ACTIVITY_PAGE_SIZE = 20;

function purchaseSummary(receipt: PurchaseReceipt) {
  return `Bought ${receipt.items[0]?.name ?? "item"} at ${receipt.store}`;
}

/** The device-signed approval record for this action, when there is one. */
function signedApproval(
  jws: string | undefined,
  signed: ReadonlySet<string>,
  digest: string | undefined,
): OwnerApproval | undefined {
  if (!jws || !digest || !signed.has(jws)) return;
  try {
    const record = decodeJwt<OwnerApproval>(jws);
    if (
      decodeProtectedHeader(jws).typ === "awp-approval+jws" &&
      record.type === "OwnerApproval" &&
      record.actionDigest === digest &&
      (record.decision === "approve" || record.decision === "deny")
    )
      return record;
  } catch {
    return;
  }
}

const newChat = (): Chat => ({
  id: globalThis.crypto?.randomUUID?.() ?? "new-chat",
  title: "New chat",
  messages: [],
});

function initialState(core: EngineState["core"] = "scripted") {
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
    core,
    liveAvailable: false,
    usedLive: false,
  } satisfies EngineState;
}

export class Engine {
  readonly ready: Promise<void>;
  readonly demoMode: boolean;
  readonly mode: AppMode;
  readonly #options: EngineOptions;
  readonly #storage: EngineStorage;
  #host?: EngineHost | WorkerHost;
  #unsubscribe?: () => void;
  #trace?: ReturnType<EngineHost["trace"]>;
  #state: EngineState;
  #listeners = new Set<() => void>();
  #current?: { ask: PrincipalAsk; chatId: string };
  #questionChat?: string;
  #historyConsents = new Map<string, string>();
  #writes: Promise<void> = Promise.resolve();
  #tabHidden = false;
  #chatHandover = false;
  #handoverDecision?: Promise<void>;
  #liveTurn = false;
  #directProjections = 0;
  #run = new AbortController();
  #chatContext?: ChatContext;
  #chatLoad?: Promise<void>;
  #chatLoadFailed = false;
  #skippedSavedHistory = false;
  #closed = false;
  #actionError?: string;
  #chatSaveFailed = false;
  #expiry?: ReturnType<typeof setTimeout>;

  constructor(options: EngineOptions = {}) {
    this.#options = options;
    this.mode = sessionMode(options);
    this.demoMode = this.mode === "demo";
    this.#state = initialState(this.testReal ? "live" : "scripted");
    this.#storage = options.storage ?? indexedDbEngineStorage(this.mode);
    this.ready = this.#open();
  }

  get testReal() {
    return import.meta.env.MODE === "real" && this.mode === "test-real";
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
      let flushedWrites: Promise<void> | undefined;
      const flushChat = async (signal: AbortSignal) => {
        // The window saves chat after receiving a checkpoint from the worker.
        if (this.#chatSaveFailed) this.#saveChat();
        do {
          flushedWrites = this.#writes;
          await flushedWrites;
          signal.throwIfAborted();
        } while (flushedWrites !== this.#writes);
        if (this.#chatSaveFailed) throw new Error(CHAT_HANDOVER_FAILED);
        // Freeze new edits and turns. An existing turn can still project its result.
        this.#chatHandover = true;
        signal.addEventListener(
          "abort",
          () => {
            this.#chatHandover = false;
          },
          { once: true },
        );
      };
      const confirmChat = (signal: AbortSignal) => {
        if (flushedWrites !== this.#writes || (this.#liveTurn && !this.#tabHidden)) return false;
        signal.throwIfAborted();
        // Hold any late reply until the outcome. Losing ownership cancels the turn.
        this.#handoverDecision = new Promise<void>((resolve) => {
          signal.addEventListener(
            "abort",
            () => {
              this.#handoverDecision = undefined;
              this.#update({ handoverPending: false });
              resolve();
            },
            { once: true },
          );
        });
        this.#update({ handoverPending: true });
        return true;
      };
      if ("activityChecks" in host) host.beforeTabHandover(flushChat, confirmChat);
      else
        host.beforeTabHandover(
          async (signal) => {
            await flushChat(signal);
            return confirmChat(signal);
          },
          (suspended) => this.#directProjections > suspended,
        );
      this.#unsubscribe = host.subscribe(() => {
        this.#trace = undefined;
        this.#sync();
        this.#update({ traceRevision: this.#state.traceRevision + 1 });
      });
      this.#sync();
      await this.#chatLoad;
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

  #getHost(): EngineHost | WorkerHost {
    if (!this.#host) throw new Error("The agent is not ready");
    return this.#host;
  }

  #refreshChat(): Promise<void> | undefined {
    const { deviceKid: kid, ownerGeneration: owner, readOnly } = this.#getHost();
    const previous = this.#chatContext;
    if (previous?.kid === kid && previous?.owner === owner && previous?.readOnly === readOnly)
      return this.#chatLoad;

    const context = { kid, owner, readOnly };
    this.#chatContext = context;
    const sessionChanged = kid !== previous?.kid;
    const lostWriter = previous?.readOnly === false && (readOnly || previous.owner !== owner);
    if (sessionChanged || lostWriter) {
      this.#cancelRun();
      clearTimeout(this.#expiry);
      this.#current = undefined;
      this.#questionChat = undefined;
    }
    if (sessionChanged) {
      this.#trace = undefined;
      this.#historyConsents.clear();
      this.#chatSaveFailed = false;
    }
    // A passive transition invalidates an in-flight read immediately. Keep displaying
    // the last chat for this principal until the tab needs a snapshot for a new grant.
    this.#chatLoad =
      !previous || sessionChanged || !readOnly
        ? this.#loadChat(context)
            .catch(() => {
              if (this.#chatContext === context) this.#chatLoadFailed = true;
            })
            .finally(() => {
              if (this.#chatContext !== context) return;
              this.#chatLoad = undefined;
              this.#sync();
            })
        : undefined;
    this.#update({
      ...(sessionChanged
        ? {
            ...initialState(this.testReal ? "live" : "scripted"),
            traceRevision: this.#state.traceRevision + 1,
            liveAvailable: this.#state.liveAvailable,
          }
        : {}),
      ...(sessionChanged || lostWriter ? { pending: undefined, working: false } : {}),
      readOnly: true,
    });
    return this.#chatLoad;
  }

  async #loadChat(context: ChatContext) {
    const { kid, owner, readOnly } = context;
    const host = this.#getHost();
    const saved =
      kid && !host.notices.includes(IN_MEMORY)
        ? await this.#storage.loadChat?.(kid, owner)
        : undefined;
    if (this.#chatContext !== context || this.#closed) return;
    if (saved === undefined) {
      this.#chatLoadFailed = false;
      this.#skippedSavedHistory = false;
      return;
    }
    if (!Array.isArray(saved?.chats) || !Array.isArray(saved.activity))
      throw new Error("Invalid saved chat or Activity");
    const savedChats = saved.chats.filter(isSavedChat);
    const activeChat = (savedChats.find(({ id }) => id === saved.activeChat) ?? savedChats[0])?.id;
    const entries = saved.activity.filter(isSavedActivity);
    const historyConsents = new Map(
      entries.flatMap(({ id, consentJws }) =>
        typeof consentJws === "string" ? [[id, consentJws]] : [],
      ),
    );
    const checked = await this.#checkActivity(
      entries.slice(0, ACTIVITY_PAGE_SIZE),
      false,
      historyConsents,
    );
    if (this.#chatContext !== context || this.#closed) return;
    const activity = entries.map((entry, index) => {
      if (checked[index]) return checked[index];
      const { consentJws: _consent, ...rest } = entry;
      return { ...rest, savedHistory: true };
    });
    const receipts = new Map(
      host
        .receipts()
        .filter(({ savedHistory }) => !savedHistory)
        .map(({ receipt }) => [receipt.orderRef, receipt]),
    );
    const pending = new Map(
      host.pending().map(({ actionDigest, chatText }) => [actionDigest, chatText]),
    );
    const approved = new Map(
      activity.flatMap(({ digest, summary, consentJws, orderRef, outcome }) =>
        digest && consentJws && orderRef && outcome === "go" ? [[digest, summary]] : [],
      ),
    );
    const chats = savedChats.map((chat) => ({
      ...chat,
      messages: chat.messages.filter(isSavedMessage).map((message) => {
        if (message.type === "limit-chip" || message.type === "rule-change")
          return { ...message, savedHistory: true };
        if (message.type === "approval") {
          const { savedHistory: _history, ...rest } = message;
          const summary =
            message.state === "pending"
              ? pending.get(message.requestId)
              : message.state === "approved-once"
                ? approved.get(message.requestId)
                : undefined;
          return summary === undefined ? { ...rest, savedHistory: true } : { ...rest, summary };
        }
        if (message.type !== "receipt") return message;
        const { savedHistory: _history, ...rest } = message;
        const receipt = receipts.get(message.orderRef);
        return receipt && sameReceipt(receipt, message)
          ? {
              ...rest,
              authority: "",
              ...(import.meta.env.MODE === "real" && this.testReal
                ? { transaction: receipt.transaction }
                : {}),
            }
          : { ...rest, savedHistory: true };
      }),
    }));
    this.#historyConsents = historyConsents;
    this.#skippedSavedHistory =
      activeChat !== saved.activeChat ||
      entries.length !== saved.activity.length ||
      savedChats.length !== saved.chats.length ||
      chats.some(({ messages }, index) => messages.length !== savedChats[index]?.messages.length);
    this.#chatLoadFailed = activeChat === undefined;
    const chat = {
      activeChat: activeChat ?? "",
      activity,
      chats,
      usedLive: host.usedLive || saved.usedLive === true,
    };
    if (this.#chatLoadFailed || !kid || readOnly || host.readOnly) {
      this.#update(chat);
      return;
    }

    // A secondary host's empty snapshot says nothing about the writer's pending requests.
    let reconciled = false;
    const at = this.#now();
    const reconciledChats = chats.map((chat) => ({
      ...chat,
      messages: chat.messages.map((message): ChatMessage => {
        if (
          message.type === "approval" &&
          message.state === "pending" &&
          !pending.has(message.requestId)
        ) {
          reconciled = true;
          return { ...message, state: host.stopped ? "cancelled" : "expired", resolvedAt: at };
        }
        if (
          message.type === "progress" &&
          message.requestId &&
          !pending.has(message.requestId) &&
          message.steps.some((step) => step.state === "asked")
        ) {
          reconciled = true;
          return {
            ...message,
            requestId: undefined,
            steps: message.steps.map((step) =>
              step.state === "asked" ? { ...step, state: "stopped" } : step,
            ),
          };
        }
        return message;
      }),
    }));
    if (reconciled || entries.some((entry) => entry.authority === "You completed a face check"))
      await this.#saveChat(
        () => ({ ...chat, chats: host.readOnly ? chats : reconciledChats }),
        () => (host.readOnly ? { chats } : undefined),
        context,
      );
    else this.#update(chat);
  }

  async #checkActivity(
    entries: readonly ActivityEntry[],
    archived = false,
    historyConsents = this.#historyConsents,
  ): Promise<ActivityEntry[]> {
    const host = this.#getHost();
    const recent = new Map<string, Pick<SettledPurchase, "receipt" | "receiptJws" | "agreement">>(
      host
        .receipts()
        .filter(({ savedHistory }) => !savedHistory)
        .map((record) => [record.receipt.orderRef, record]),
    );
    const consent = entries.map(({ id, consentJws }) => consentJws ?? historyConsents.get(id));
    const candidates = archived
      ? entries.flatMap(({ orderRef, receiptJws }) =>
          orderRef && receiptJws && !recent.has(orderRef) ? [{ orderRef, receiptJws }] : [],
        )
      : [];
    const records = [...new Set(consent.filter((jws): jws is string => typeof jws === "string"))];
    const [verified, older] = await Promise.all([
      records.length ? host.verifyRecords(records) : [],
      candidates.length ? host.archivedReceipts(candidates) : [],
    ]);
    const signed = new Set(verified);
    for (const record of older) if (record) recent.set(record.receipt.orderRef, record);
    return entries.map(({ savedHistory: _history, consentJws: _consent, ...entry }, index) => {
      const jws = consent[index];
      const approval = signedApproval(jws, signed, entry.digest);
      const decision = approval?.decision;
      const purchase = entry.orderRef ? recent.get(entry.orderRef) : undefined;
      const order =
        purchase && (!entry.receiptJws || purchase.receiptJws === entry.receiptJws)
          ? purchase
          : undefined;
      const matches =
        decision &&
        entry.outcome === (decision === "approve" ? "go" : "stop") &&
        (entry.orderRef || entry.filter === "purchases"
          ? decision === "approve" &&
            order?.agreement &&
            approval.payment?.termsDigest === order.agreement
          : true);
      if (!matches || !decision)
        return {
          ...entry,
          ...(entry.authority === "You completed a face check"
            ? { authority: "Simulated face check" }
            : {}),
          savedHistory: true,
        };
      return {
        ...entry,
        consentJws: jws,
        authority: SIGNED_AUTHORITY[decision],
        ...(order
          ? {
              filter: "purchases",
              summary: purchaseSummary(order.receipt),
              detail: formatMoney(order.receipt.total),
            }
          : {
              summary: decision === "approve" ? "Approved an action" : "Declined an action",
              detail: undefined,
            }),
      };
    });
  }

  async reviewActivity(ids: readonly string[]) {
    const context = this.#chatContext;
    const requested = new Set(ids);
    const entries = this.#state.activity.filter(
      ({ id, savedHistory }) => requested.has(id) && savedHistory,
    );
    if (!entries.length) return;
    const checked = await this.#checkActivity(entries, true);
    if (this.#closed || context !== this.#chatContext) return;
    const replacements = new Map(entries.map((entry, index) => [entry, checked[index]]));
    this.#update({
      activity: this.#state.activity.map((entry) => replacements.get(entry) ?? entry),
    });
  }

  #saveChat(
    change?: ChatChange,
    afterSave?: () => Partial<EngineState> | undefined,
    writer = this.#state.readOnly ? undefined : this.#chatContext,
  ): Promise<void> {
    const kid = writer?.kid;
    const owner = writer?.owner;
    if (this.#closed || (!change && !kid)) return this.#writes;
    const context = this.#chatContext;
    this.#writes = this.#writes.then(async () => {
      if (this.#handoverDecision) await this.#handoverDecision;
      if (context !== this.#chatContext) return;
      const state = this.#state;
      const patch = change?.(state);
      if (change && !patch) return;
      const { chats, activeChat, activity, usedLive } = { ...state, ...patch };
      let saveFailed = this.#chatSaveFailed;
      if (
        kid &&
        owner !== undefined &&
        !this.#chatLoadFailed &&
        this.#host?.readOnly === false &&
        this.#storage.saveChat
      ) {
        try {
          const storedActivity = activity.map((entry) => {
            const consentJws = this.#historyConsents.get(entry.id);
            return consentJws && !entry.consentJws ? { ...entry, consentJws } : entry;
          });
          await withChatSaveDeadline(async (signal) => {
            await this.#storage.saveChat?.(
              kid,
              { chats, activeChat, activity: storedActivity, usedLive },
              signal,
              owner,
            );
          });
          saveFailed = false;
        } catch {
          saveFailed = true;
        }
      }
      if (context !== this.#chatContext) return;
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
    return (
      this.#chatSaveFailed && !notices.includes(IN_MEMORY) ? [...notices, IN_MEMORY] : notices
    ).join(" ");
  }

  flushPersistence() {
    return this.#writes;
  }

  updateTab(hidden: boolean, verificationOpen: boolean, takeOver?: boolean): void {
    this.#tabHidden = hidden;
    this.#host?.updateTab(hidden, verificationOpen, takeOver);
  }

  #sync() {
    if (this.#closed || this.#refreshChat()) return;
    const host = this.#getHost();
    const { deviceKid, halted, readOnly: hostReadOnly, stopped } = host;
    const readOnly = hostReadOnly || this.#chatLoadFailed;
    const stoppedNow = stopped && !this.#state.stopped;
    if (stoppedNow) this.#cancelRun();
    const previous = this.#current;
    const ask = this.#chatLoadFailed ? undefined : host.pending()[0];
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
      ...(import.meta.env.MODE === "real" && this.testReal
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
      usedLive: host.usedLive || this.#state.usedLive,
      deviceKid,
      resumeBlocked: halted,
      needsSetup: !host.hasMandate && !readOnly && !stopped,
      rules: host.meters().map((meter) => this.#limit(meter)),
      mandateRules: host.mandateRules(),
      pending:
        savedChat || this.#state.pending?.request.id === ask?.actionDigest ? pending : undefined,
      storageNotice: this.#storageNotice(),
      restoreNotice: this.#chatLoadFailed
        ? "Chat could not be loaded. This tab is read-only. Reload to try again."
        : undefined,
      savedHistoryNotice: this.#skippedSavedHistory
        ? `Some saved chat or Activity entries could not be displayed. ${SAVED_HISTORY}`
        : undefined,
    });
    if (this.#chatLoadFailed) return;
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
          value: amountText(amount, currency),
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

  async draftSetup(): Promise<MandateDrafts> {
    return this.#getHost().mandateDraft();
  }

  setupRules(draft: MandateDrafts) {
    return ruleViews(draft.mandate);
  }

  async setup(draft: MandateDrafts, authorize: Authorize) {
    await this.#project(() => this.#getHost().setMandate(draft, authorize));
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
    await this.#project(async () => this.#respond(requestId, response, authorize));
  }

  async #respond(requestId: string, response: ApprovalResponse, authorize: Authorize) {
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
          if (result.status !== "blocked")
            this.#resolve(chatId, requestId, "approved-once", result.status);
          this.#mortgage(chatId, result);
        } else {
          const result = await host.answerApproval(ask, "approve", authorize);
          if (result.signedDecision === "approve")
            this.#resolve(
              chatId,
              requestId,
              "approved-once",
              result.purchase?.status ?? result.mortgage?.status,
            );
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
        if (result.status !== "blocked") this.#resolve(chatId, requestId, "denied", result.status);
        this.#mortgage(chatId, result);
        break;
      }
      case "limit": {
        const installed = host.meters().some(({ store }) => store === response.limit.store);
        const draft = await host.mandateDraft(response.limit, ask);
        const progress = await host.setMandate(draft, authorize);
        this.#resolve(chatId, requestId, "standing-set", progress?.status);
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
    status?: PurchaseProgress["status"] | MortgageProgress["status"],
  ) {
    const at = this.#now();
    const next =
      this.#current?.chatId === chatId && this.#current.ask.actionDigest !== id
        ? this.#current.ask.actionDigest
        : undefined;
    const progressState = next
      ? "asked"
      : status === "waiting"
        ? "pending"
        : status !== "blocked" && (state === "approved-once" || state === "standing-set")
          ? "done"
          : "stopped";
    this.#messages(chatId, (chat) =>
      chat.messages.map((message) =>
        message.type === "approval" && message.requestId === id && message.state === "pending"
          ? { ...message, state, resolvedAt: at, savedHistory: undefined }
          : message.type === "progress" && message.requestId === id
            ? {
                ...message,
                requestId: next,
                steps: message.steps.map((step) => ({ ...step, state: progressState })),
              }
            : message,
      ),
    );
  }

  async revokeRule(store: string, authorize: Authorize) {
    await this.#project(async () => this.#revokeRule(store, authorize));
  }

  async #revokeRule(store: string, authorize: Authorize) {
    const host = this.#getHost();
    const rule = this.#state.rules.find((entry) => entry.store === store);
    if (!rule) return;
    await host.setMandate(await host.mandateDraft({ kind: "off", store }), authorize);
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
    this.#update({ working: false });
    try {
      await this.#host.stop(this.#state.readOnly);
      this.#actionError = undefined;
      this.#sync();
    } catch (error) {
      this.reportError(error);
      this.#sync();
    }
    await this.#writes;
  }

  async resume(authorize: Authorize) {
    await this.#project(() => this.#getHost().resume(authorize));
    this.#sync();
    await this.#writes;
  }

  async startOver() {
    if (!this.#host || this.#state.resetting || this.#state.readOnly) return;
    this.#cancelRun();
    this.#update({ resetting: true, working: false });
    clearTimeout(this.#expiry);
    try {
      await this.#writes;
      await this.#host.startOver(true);
      this.#actionError = undefined;
      await this.#refreshChat();
      this.#sync();
      this.#update({ resetting: false });
    } catch (error) {
      this.reportError(error);
      this.#sync();
      this.#update({ resetting: false });
    }
  }

  /** Test mode: start over on this browser, discarding the session the pod holds. */
  async discardPodSession() {
    if (import.meta.env.MODE !== "real" || !this.#host || this.#state.resetting) return;
    this.#update({ resetting: true, working: false });
    try {
      await this.#writes;
      await this.#host.discardPodSession();
      this.#actionError = undefined;
      await this.#refreshChat();
    } catch (error) {
      this.reportError(error);
    } finally {
      this.#sync();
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

  #canExportTrace() {
    return (
      !this.testReal &&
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
    const context = this.#chatContext;
    const host = this.#getHost();
    const trace = await host.compactTrace();
    if (context !== this.#chatContext || !this.#canExportTrace()) return;
    return trace;
  }

  async activityChecks(entry: ActivityEntry): Promise<ActivityChecks> {
    const host = this.#getHost();
    if ("activityChecks" in host) return host.activityChecks(entry);
    this.#trace ??= host.trace();
    const { events } = await this.#trace;
    return traceChecks(events, entry, host.savedTraceThrough);
  }

  setCore(core: EngineState["core"]) {
    if (this.testReal && core !== "live") return;
    this.#update({ core });
  }
  setLiveAvailable(liveAvailable: boolean) {
    this.#update({ liveAvailable });
  }
  beginTurn(live: boolean): boolean {
    if (this.#chatHandover) return false;
    this.#liveTurn = live;
    this.#update({ working: true });
    return true;
  }

  endTurn(signal: AbortSignal) {
    this.#liveTurn = false;
    if (!signal.aborted) this.#update({ working: false });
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
    if (this.#chatHandover) return;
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
    if (this.#chatHandover) return false;
    this.#saveChat();
    this.#update(patch);
    return true;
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
      return this.#editChat({
        chats: this.#state.chats.map((chat) =>
          chat.id === chatId ? { ...chat, messages: [...chat.messages, line] } : chat,
        ),
      });
    }
    this.#appendMessage(chatId, message);
    return true;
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

  #blockedActivity({ traceSeq, ruleText, reason }: GateStop) {
    return this.#newActivity({
      outcome: "stop",
      filter: "blocked",
      summary: ruleText,
      detail: reason,
      traceSeq,
    });
  }

  #blocked(chatId: string, stop: GateStop) {
    const entry = this.#blockedActivity(stop);
    const { traceSeq: _traceSeq, ...details } = stop;
    this.#appendMessage(
      chatId,
      {
        type: "blocked",
        title: "The gate stopped this action",
        ...details,
        source: stop.source ?? "",
        recordId: entry.id,
      },
      entry,
    );
  }

  async reconcilePayment() {
    if (import.meta.env.MODE !== "real") return;
    try {
      await this.#host?.reconcilePayment();
    } catch (error) {
      this.reportError(error);
    }
  }

  async abandonPaymentHold(orderId: string, authorize: Authorize) {
    if (import.meta.env.MODE === "real")
      await this.#project(() => this.#getHost().abandonPaymentHold(orderId, authorize));
  }

  #purchase(chatId: string, progress: PurchaseProgress) {
    if (progress.status === "waiting")
      this.say(chatId, "Waiting for the agreement to take effect.");
    else if (progress.intervention) this.#blocked(chatId, progress.intervention);
    else if (import.meta.env.MODE === "real" && this.testReal && progress.reason)
      this.push(chatId, { type: "text", role: "agent", text: progress.reason });
  }

  #projectReceipt({
    receipt,
    receiptJws,
    chatId,
    at,
    savedHistory,
    restored,
    consent,
  }: SettledPurchase) {
    if (this.#state.activity.some(({ orderRef }) => orderRef === receipt.orderRef)) return;
    const recordId = receipt.orderRef;
    const entry: ActivityEntry = {
      id: recordId,
      at,
      outcome: "go",
      filter: "purchases",
      summary: purchaseSummary(receipt),
      detail: formatMoney(receipt.total),
      orderRef: receipt.orderRef,
      receiptJws,
      ...(consent ? { digest: consent.digest, consentJws: consent.jws } : {}),
      ...(restored ? { savedHistory: true } : {}),
    };
    const lines: ChatMessage[] = [
      {
        type: "receipt",
        ...receipt,
        authority: "",
        recordId,
        id: recordId,
        at,
        ...(savedHistory ? { savedHistory } : {}),
      },
    ];
    const limit = this.#state.rules.find(
      ({ store, kind }) => receipt.storeId === store && kind === "monthly",
    );
    if (limit && !savedHistory)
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
      const alreadyInChat = chats.some(({ messages }) =>
        messages.some((message) => message.type === "receipt" && sameReceipt(receipt, message)),
      );
      return {
        chats: alreadyInChat
          ? chats
          : chats.map((chat) =>
              chat.id === target ? { ...chat, messages: [...chat.messages, ...lines] } : chat,
            ),
        activity: [entry, ...activity],
      };
    });
  }

  #mortgage(chatId: string, result: MortgageProgress, digest?: string) {
    if (result.status === "waiting") this.say(chatId, "Waiting for the agreement to take effect.");
    if (result.status !== "decided") return;
    const { decision, sent } = result;
    const party = this.#getHost().partyName(decision.lender);
    const headline = `Decision in principle: up to ${amountText(decision.amount, decision.currency)}`;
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

  async #project<T>(apply: () => Promise<T>): Promise<T> {
    const host = this.#getHost();
    if ("activityChecks" in host) return apply();
    this.#directProjections++;
    try {
      return await apply();
    } finally {
      this.#directProjections--;
      host.reconsiderTabHandover();
    }
  }

  async #progress<T, R>(
    chatId: string,
    title: string,
    work: () => Promise<T>,
    signal: AbortSignal,
    project: (result: T) => R,
    waitForChat: boolean,
  ): Promise<R> {
    if (signal.aborted || this.#state.stopped) throw new StoppedError();
    this.#questionChat = chatId;
    const id = crypto.randomUUID();
    const show = (state: "running" | "done" | "asked" | "stopped" | "pending") => ({
      type: "progress" as const,
      title,
      requestId: state === "asked" ? this.#current?.ask.actionDigest : undefined,
      steps: [{ id, label: title, state }],
    });
    this.push(chatId, { ...show("running"), id });
    const finish = (state: "done" | "asked" | "stopped" | "pending") =>
      this.#messages(chatId, (chat) =>
        chat.messages.map((message) =>
          message.id === id ? { ...message, ...show(state) } : message,
        ),
      );
    try {
      const result = await work();
      if (signal.aborted || this.#state.stopped) throw new StoppedError();
      const waiting =
        result && typeof result === "object" && "status" in result && result.status === "waiting";
      finish(this.#current ? "asked" : waiting ? "pending" : "done");
      // Queue the result alongside the completed progress before a handover can drain the writes.
      return project(result);
    } catch (error) {
      finish("stopped");
      throw error;
    } finally {
      this.#questionChat = undefined;
      if (waitForChat) await this.#writes;
    }
  }

  tools(
    chatId: string,
    signal: AbortSignal,
    takeInstruction?: () => string | undefined,
    waitForChat = true,
  ) {
    const host = this.#getHost();
    const progress = <T, R>(title: string, work: () => Promise<T>, apply: (result: T) => R) =>
      this.#project(() => this.#progress(chatId, title, work, signal, apply, waitForChat));
    return {
      searchProducts: (query: ProductQuery, excludeSocks = false) =>
        progress(
          "Finding products",
          () => host.tools.searchProducts(query, takeInstruction?.()),
          (hits) => {
            const matching = hits.filter(({ id }) => !excludeSocks || id !== "p:socks");
            if (this.testReal) return matching;
            const items: ProductView[] = matching.map(({ id }) => host.describeProduct(id));
            if (items.length) this.push(chatId, { type: "products", items });
            return matching;
          },
        ),
      chooseVariant: (productId: string, variant?: string) =>
        host.chooseVariant(productId, variant),
      buyProduct: (productId: string, variant?: string) =>
        progress(
          "Checking the purchase",
          () => host.tools.buyProduct(productId, variant, chatId, takeInstruction?.()),
          (result) => {
            this.#purchase(chatId, result);
            return result.status;
          },
        ),
      compareLenders: () =>
        progress(
          "Finding mortgages",
          () => host.tools.compareLenders(takeInstruction?.()),
          (products) => {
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
        ),
      applyForDecision: (lenderId: string) =>
        progress(
          "Applying for a decision in principle",
          () => host.tools.applyForDecision(lenderId, takeInstruction?.()),
          (result) => {
            this.#mortgage(chatId, result);
            return result.status;
          },
        ),
      explainRules: () =>
        progress(
          "Reading your mandate",
          () => host.tools.explainRules(takeInstruction?.()),
          (limits) => {
            this.say(
              chatId,
              limits.length
                ? limits.map((limit) => this.#limit(limit).summary).join(". ")
                : "You have no spending limits.",
            );
            return limits;
          },
        ),
      unlistedTool: (name: string) =>
        progress(
          "Checking a proposed tool",
          () => host.unlistedTool(name),
          (stop) => {
            if (stop)
              this.#appendMessage(
                chatId,
                { type: "text", role: "agent", text: stop.notice },
                this.#blockedActivity(stop),
              );
            return stop;
          },
        ),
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
