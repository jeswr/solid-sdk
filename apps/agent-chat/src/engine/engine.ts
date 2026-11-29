// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol
/**
 * The agent engine behind the chat. The core (scripted or a live model) only proposes; every
 * purchase, data share and step-up goes through the outbound gate in @jeswr/agent-consent,
 * and everything a counterparty says comes through the inbound gate (parties.ts).
 *
 * The principal's consent is signed on this device with a non-extractable key: approvals
 * bound to one action's digest, spending rules and revocations. The gate relies only on
 * records whose signatures verify against the pinned public key; it re-verifies them on every
 * decision. Approvals are single use and expire after ten minutes.
 */
import {
  type ApprovalRecord,
  type ApprovalRequest,
  actionDigest,
  buildApprovalRequest,
  type CheckLine,
  checkResponse,
  createDeviceKey,
  type DataField,
  type DeviceKey,
  describeRule,
  evaluateAction,
  formatMoney,
  type GateResult,
  type Money,
  type PrincipalResponse,
  type ProposedAction,
  type PurchaseAction,
  type RevocationRecord,
  ruleLabel,
  ruleUsage,
  type ShareAction,
  type SpendingRule,
  type SpendingRuleRecord,
  type StepUpAction,
  signRecord,
  summarizeDraft,
  verifyRecord,
} from "@jeswr/agent-consent";
import { type PasskeyEnv, type UserCheck, verifyUser } from "../ui/passkey.js";
import { Parties } from "./parties.js";
import {
  GenerationConflict,
  isSnapshot,
  type LedgerEntry,
  type PeerEvent,
  restoreSnapshot,
  type SessionPeers,
  type SessionStorage,
  type Snapshot,
  settledMessage,
} from "./storage.js";
import type {
  ActivityEntry,
  Chat,
  ChatMessage,
  EngineState,
  NewMessage,
  ProductView,
  ProgressState,
  RuleView,
} from "./types.js";
import {
  AGENT_NAME,
  feesFor,
  MORTGAGE,
  PRINCIPAL,
  PRODUCTS,
  PROTECTION_PLAN,
  type Product,
  productById,
  SAM_POLICY,
  STORES,
  storeById,
} from "./world.js";

export interface EngineOptions {
  /** Milliseconds per word when streaming and between progress steps; 0 in tests. */
  readonly pace?: number;
  readonly now?: () => Date;
  readonly demoMode?: boolean;
  readonly passkeyEnv?: () => PasskeyEnv;
  readonly storage?: SessionStorage;
  readonly peers?: SessionPeers;
}

export interface RunToken {
  readonly signal: AbortSignal;
}

type Listener = (state: EngineState) => void;
type PreparedApproval =
  | { type: "approval"; action: ProposedAction; record: ApprovalRecord }
  | { type: "rule"; record: SpendingRuleRecord; retirement?: RevocationRecord }
  | {
      type: "step-up";
      payload: {
        digest: string;
        method: StepUpAction["method"];
        issuedAt: string;
        validMinutes: number;
      };
    };
type ApprovalDecision = PreparedApproval | { type: "deny" };
type Resolver = { resolve: (r: ApprovalDecision | undefined) => void; reject: (e: Error) => void };

export type ApprovalVerification = UserCheck | { status: "simulated" };
type SuccessfulCheck = Extract<ApprovalVerification, { status: "verified" | "simulated" }>;
type ApprovalAttempt = {
  controller: AbortController;
  verified?: { result: SuccessfulCheck; responseDigest: string; prepared: PreparedApproval };
};
type Done = "done" | "denied" | "stopped" | "blocked" | "expired";
type SafetyEdit = "stop" | { reservationId: string };

function applySafetyEdits(snapshot: Snapshot, edits: readonly SafetyEdit[]): Snapshot {
  if (!edits.length) return snapshot;
  const stopped = snapshot.stopped || edits.includes("stop");
  const ledger = snapshot.ledger.filter(
    (entry) => !edits.some((edit) => edit !== "stop" && edit.reservationId === entry.reservationId),
  );
  return stopped === snapshot.stopped && ledger.length === snapshot.ledger.length
    ? snapshot
    : { ...snapshot, stopped, ledger };
}

export class StoppedError extends Error {
  constructor() {
    super("stopped by the principal");
  }
}

const UNDO_MS = 10 * 60_000;
const STORAGE_UNAVAILABLE = "This session will not be kept.";
const INITIAL_ORDINAL = 20418;

export class Engine {
  private state: EngineState;
  private readonly listeners = new Set<Listener>();
  private key!: DeviceKey;
  private parties!: Parties;
  /** Signed spending rules and revocations, as compact JWS. The gate verifies each use. */
  private readonly ruleRecords: string[] = [];
  /** Fail closed immediately, including while the signed revocation is being persisted. */
  private readonly revokedRules = new Set<string>();
  /** Raised rules retire the previous ID without withdrawing authority from its successors. */
  private readonly retiredRules = new Set<string>();
  /** Verified ancestry includes retired rules, so direct links can be followed transitively. */
  private readonly ruleLineage = new Map<string, readonly string[]>();
  private readonly approvalRecords = new Map<string, string>();
  private readonly consumedApprovals: string[] = [];
  private readonly attestations = new Map<string, string>();
  private readonly ledger: LedgerEntry[] = [];
  private readonly history = new Map<string, { purchases: number; shares: number }>();
  private readonly declined = new Map<string, number>();
  private resolver: Resolver | undefined;
  private approvalAttempt?: ApprovalAttempt;
  private approvalTimer: ReturnType<typeof setTimeout> | undefined;
  private seq = 1;
  private runController = new AbortController();
  private actionQueue: Promise<void> = Promise.resolve();
  private readonly pace: number;
  private readonly clock: () => Date;
  readonly demoMode: boolean;
  private readonly passkeyEnv?: () => PasskeyEnv;
  private readonly storage?: SessionStorage;
  private readonly peers?: SessionPeers;
  private storageEnabled = false;
  private generation = 0;
  private transition?: Promise<void>;
  private write?: Promise<void>;
  private dirty = false;
  private readonly safetyEdits: SafetyEdit[] = [];
  private stopping = false;
  private workingChat?: string;
  private ordinal = INITIAL_ORDINAL;
  readonly ready: Promise<void>;

  constructor(options: EngineOptions = {}) {
    this.pace = options.pace ?? 22;
    this.clock = options.now ?? (() => new Date());
    this.demoMode = options.demoMode === true;
    this.passkeyEnv = options.passkeyEnv;
    this.storage = options.storage;
    this.peers = options.peers;
    this.state = this.emptyState();
    this.ready = this.init();
  }

  private emptyState(): EngineState {
    return {
      chats: [{ id: "chat-1", title: "New chat", messages: [] }],
      activeChat: "chat-1",
      rules: [],
      activity: [],
      stopped: false,
      working: false,
      readOnly: this.state?.readOnly ?? false,
      core: "scripted",
      liveAvailable: this.state?.liveAvailable ?? false,
    };
  }

  private async init(): Promise<void> {
    this.peers?.listen((event) => void this.onPeer(event));
    const writable = (await this.peers?.acquire(() => void this.onPeer("handover"))) ?? true;
    this.set({ readOnly: !writable });
    const repair = await this.restore(writable);
    this.key ??= await createDeviceKey();
    this.parties = await Parties.create(
      [
        ...STORES.map((s) => ({ id: s.id, name: s.name })),
        MORTGAGE.index,
        ...MORTGAGE.lenders.map((l) => ({ id: l.id, name: l.name })),
        MORTGAGE.bank,
        MORTGAGE.payroll,
        { id: "org:idp", name: MORTGAGE.idp },
      ],
      this.clock,
    );
    this.enableStorage();
    if (repair === "invalid" && this.storageEnabled && this.storage) {
      try {
        this.generation = await this.storage.clear(this.generation);
      } catch (error) {
        await this.handleWriteError(error);
      }
    } else if (repair === "changed") {
      this.persist();
      await this.flushPersistence();
    }
    this.set({ deviceKid: this.key.kid });
  }

  private enableStorage(): void {
    this.storageEnabled = !!this.storage && !this.state.storageNotice && !this.state.readOnly;
  }

  private async restore(
    interrupted: boolean,
  ): Promise<"loaded" | "changed" | "invalid" | undefined> {
    if (!this.storage) return;
    try {
      const stored = await this.storage.load();
      this.generation = stored.generation;
      if (stored.snapshot === undefined) {
        if (stored.stopped) this.set({ stopped: true });
        return;
      }
      const restored = await restoreSnapshot(stored.snapshot);
      if (!restored) {
        this.set({ restoreNotice: "Your saved session could not be read and was discarded." });
        return "invalid";
      }
      const { snapshot, records, discardedRecords } = restored;
      this.key = snapshot.key;
      this.seq = snapshot.seq;
      this.ordinal = snapshot.ordinal;
      this.ledger.push(...snapshot.ledger);
      for (const spend of this.ledger) {
        if (spend.reservationId) continue;
        const purchases = this.history.get(spend.merchant)?.purchases ?? 0;
        this.history.set(spend.merchant, { purchases: purchases + 1, shares: 0 });
      }
      for (const [id, count] of snapshot.declined) this.declined.set(id, count);
      for (const id of snapshot.revokedRules) this.revokedRules.add(id);
      for (const id of snapshot.retiredRules) this.retiredRules.add(id);
      this.consumedApprovals.push(...snapshot.consumedApprovals);
      for (const jws of snapshot.ruleRecords) {
        this.ruleRecords.push(jws);
        const record = records.get(jws);
        if (record?.type === "spending-rule") {
          this.ruleJwsIds.set(jws, record.rule.id);
          this.ruleLineage.set(record.rule.id, record.rule.supersedes ?? []);
        }
      }
      const rules = this.ruleViews(await this.verifiedRules());
      let correctedFaceCheck = false;
      const activity = snapshot.activity.map((entry) => {
        if (!this.demoMode || entry.authority !== "You completed a face check") return entry;
        correctedFaceCheck = true;
        return { ...entry, authority: "Simulated face check" };
      });
      this.set({
        chats: snapshot.chats,
        activeChat: snapshot.activeChat,
        activity,
        stopped: snapshot.stopped || this.stopping,
        rules,
        ...(discardedRecords
          ? {
              restoreNotice: "Some saved consent records could not be verified and were discarded.",
            }
          : {}),
      });
      if (interrupted && snapshot.interruptedChat) {
        this.push(snapshot.interruptedChat, {
          type: "text",
          role: "agent",
          text: "A task was interrupted when the page reloaded.",
        });
      }
      if (discardedRecords || correctedFaceCheck || (interrupted && snapshot.interruptedChat))
        return "changed";
      return "loaded";
    } catch {
      this.set({ storageNotice: STORAGE_UNAVAILABLE });
    }
  }

  private snapshot(): Snapshot {
    const interruptedChat = this.workingChat ?? this.state.pending?.chatId;
    return {
      version: 1,
      key: this.key,
      chats: this.state.chats.map((chat) => ({
        ...chat,
        messages: chat.messages.map(settledMessage).filter((message) => message !== undefined),
      })),
      activeChat: this.state.activeChat,
      activity: this.state.activity,
      ruleRecords: [...this.ruleRecords],
      revokedRules: [...this.revokedRules],
      consumedApprovals: [...this.consumedApprovals],
      retiredRules: [...this.retiredRules],
      ledger: [...this.ledger],
      declined: [...this.declined],
      stopped: this.state.stopped,
      seq: this.seq,
      ordinal: this.ordinal,
      ...(interruptedChat ? { interruptedChat } : {}),
    };
  }

  private persist(edit?: SafetyEdit): void {
    const storage = this.storage;
    if (!storage) return;
    if (edit) this.safetyEdits.push(edit);
    else {
      if (!this.storageEnabled || this.state.resetting) return;
      this.dirty = true;
    }
    if (this.write) return;
    this.write = (async () => {
      // Collapse synchronous updates and serialize transactions so an older write cannot win.
      await Promise.resolve();
      try {
        while ((this.dirty && this.storageEnabled) || this.safetyEdits.length > 0) {
          const edits = this.safetyEdits.splice(0);
          const stop = edits.includes("stop");
          this.dirty = false;
          try {
            const replayed = await this.saveChanges(storage, edits);
            if (stop) this.peers?.publish("stop");
            if (replayed && !this.transition) {
              this.beginTransition(stop);
              await this.reload();
            }
          } catch (error) {
            if (edits.length || !this.state.resetting) await this.handleWriteError(error);
          } finally {
            if (stop) this.stopping = false;
          }
        }
      } finally {
        this.write = undefined;
      }
    })();
  }

  /** Replay only safety edits when the local snapshot can't be saved. Return true to reload. */
  private async saveChanges(
    storage: SessionStorage,
    edits: readonly SafetyEdit[],
  ): Promise<boolean> {
    if (this.storageEnabled) {
      try {
        this.generation = await storage.save(
          applySafetyEdits(this.snapshot(), edits),
          this.generation,
        );
        return false;
      } catch (error) {
        if (!(error instanceof GenerationConflict) || !edits.length) throw error;
      }
    }
    while (true) {
      const { generation, snapshot, stopped } = await storage.load();
      try {
        if (isSnapshot(snapshot)) {
          const updated = applySafetyEdits(snapshot, edits);
          if (updated !== snapshot) {
            await storage.save(updated, generation);
            return true;
          }
        } else if (!stopped && edits.includes("stop")) {
          await storage.clear(generation, true);
          return true;
        }
        return generation !== this.generation;
      } catch (error) {
        if (!(error instanceof GenerationConflict)) throw error;
      }
    }
  }

  async flushPersistence(): Promise<void> {
    await this.write;
  }

  private async handleWriteError(error: unknown): Promise<void> {
    if (error instanceof GenerationConflict) {
      this.beginTransition();
      await this.reload();
      if (!this.state.restoreNotice)
        this.set({ restoreNotice: "Errand changed in another tab. Try again." });
      return;
    }
    this.storageEnabled = false;
    this.cancelRun();
    this.dropRules();
    this.set({
      stopped: true,
      rules: [],
      storageNotice:
        "This session will not be kept. Errand stopped and spending rules were removed.",
    });
    try {
      // A write error leaves the disk state uncertain. Withdraw spending authority even if
      // another tab updated the snapshot between the failed save and this recovery write.
      if (this.storage) this.generation = await this.storage.clear(undefined, true);
      this.peers?.publish("stop");
    } catch {
      this.set({
        resumeBlocked: true,
        storageNotice:
          "Errand stopped and spending rules were removed here. The saved session could not be cleared and may return after reload.",
      });
      this.peers?.publish("save-failed");
    }
  }

  private dropRules(): void {
    this.ruleRecords.length = 0;
    this.revokedRules.clear();
    this.retiredRules.clear();
    this.ruleLineage.clear();
    this.ruleJwsIds.clear();
  }

  private discardState(): void {
    this.dropRules();
    this.consumedApprovals.length = 0;
    this.ledger.length = 0;
    this.history.clear();
    this.declined.clear();
    this.seq = 1;
    this.ordinal = INITIAL_ORDINAL;
    this.state = { ...this.emptyState(), resetting: true, stopped: this.stopping };
  }

  private beginTransition(stop = false): void {
    this.storageEnabled = false;
    this.dirty = false;
    this.cancelRun();
    this.set({ resetting: true, ...(stop ? { stopped: true } : {}) });
  }

  private async reload(handover = false): Promise<void> {
    this.discardState();
    const restored = await this.restore(false);
    if (this.state.storageNotice) this.set({ stopped: true });
    if (restored !== "loaded" && restored !== "changed") this.key = await createDeviceKey();
    if (handover) this.set({ readOnly: false });
    this.finishTransition();
  }

  private finishTransition(): void {
    this.runController = new AbortController();
    this.enableStorage();
    this.set({ deviceKid: this.key.kid, resetting: false });
  }

  private async onPeer(event: PeerEvent | "handover"): Promise<void> {
    await this.ready;
    while (this.transition) await this.transition;
    const task = (async () => {
      // A conflicting write may already be reloading a snapshot.
      if (this.state.resetting) await this.flushPersistence();
      this.beginTransition(event === "stop" || event === "save-failed");
      // A cancelled order may need to release its reservation before we load the snapshot.
      await this.actionQueue;
      await this.flushPersistence();
      if (event === "save-failed") {
        this.dropRules();
        this.set({
          resetting: false,
          rules: [],
          resumeBlocked: true,
          storageNotice:
            "Errand stopped in another tab. The saved session could not be cleared and may return after reload.",
        });
      } else {
        await this.reload(event === "handover");
      }
    })();
    this.transition = task;
    try {
      await task;
    } finally {
      this.transition = undefined;
    }
  }

  async startOver(): Promise<void> {
    await this.ready;
    if (this.state.readOnly || this.state.resetting) return;
    const task = this.resetBothModes();
    this.transition = task;
    try {
      await task;
    } finally {
      this.transition = undefined;
    }
  }

  private async resetBothModes(): Promise<void> {
    this.beginTransition();
    await this.flushPersistence();
    let failed = false;
    try {
      if (this.storage) this.generation = await this.storage.clear(this.generation);
      this.peers?.publish("reset");
    } catch (error) {
      if (error instanceof GenerationConflict) {
        await this.handleWriteError(error);
        return;
      }
      failed = true;
    }
    try {
      await this.storage?.clearOtherMode?.();
      this.peers?.publish("reset", true);
    } catch {
      failed = true;
    }
    this.discardState();
    this.key = await createDeviceKey();
    if (failed) {
      this.set({
        resumeBlocked: true,
        stopped: true,
        storageNotice: STORAGE_UNAVAILABLE,
        restoreNotice: "The saved session could not be cleared.",
      });
    }
    this.finishTransition();
  }

  async exportRecords(): Promise<string> {
    await this.ready;
    const publicKey = this.key.publicJwk;
    const signed = new Set([...this.ruleRecords, ...this.consumedApprovals]);
    for (const entry of this.state.activity) if (entry.consentJws) signed.add(entry.consentJws);
    const records = await Promise.all(
      [...signed].map(async (jws) => ((await verifyRecord(jws, publicKey)) ? jws : undefined)),
    );
    return JSON.stringify(
      {
        mode: this.demoMode ? "simulated" : "standard",
        publicKey,
        records: records.filter((jws) => jws !== undefined),
        instructions:
          "For each compact ES256 JWS in records, call verifyRecord(record, publicKey) from @jeswr/agent-consent. A returned record verifies against the included device key. That signature alone does not prove a passkey or face check took place.",
      },
      null,
      2,
    );
  }

  // ---- state plumbing -------------------------------------------------------------------

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  getState(): EngineState {
    return this.state;
  }

  private set(patch: Partial<EngineState>): void {
    this.state = { ...this.state, ...patch };
    if (
      ["chats", "activeChat", "activity", "stopped", "working", "pending", "rules"].some((field) =>
        Object.hasOwn(patch, field),
      )
    )
      this.persist();
    for (const fn of this.listeners) fn(this.state);
  }

  private now(): Date {
    return this.clock();
  }

  private id(prefix: string): string {
    this.seq += 1;
    return `${prefix}-${this.seq}`;
  }

  private sleep(units = 1): Promise<void> {
    const ms = this.pace * units;
    return ms > 0 ? new Promise((r) => setTimeout(r, ms)) : Promise.resolve();
  }

  createRun(): RunToken {
    return { signal: this.runController.signal };
  }

  checkRun(run: RunToken): void {
    this.guard(run);
  }

  private guard(run: RunToken): void {
    if (this.state.stopped || this.state.readOnly || this.state.resetting || run.signal.aborted)
      throw new StoppedError();
  }

  async checkpoint(run: RunToken): Promise<void> {
    this.guard(run);
    this.persist();
    await this.flushPersistence();
    this.guard(run);
  }

  /** One lock covers the gate, authority reservation, execution and accounting. */
  private async withAction<T>(run: RunToken, task: () => Promise<T>): Promise<T> {
    const previous = this.actionQueue;
    let release!: () => void;
    this.actionQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      await this.checkpoint(run);
      return await task();
    } finally {
      release();
    }
  }

  /** Cancellation rejects the run immediately, even if a counterparty has not replied. */
  waitFor<T>(run: RunToken, effect: () => Promise<T>): Promise<T> {
    this.guard(run);
    return new Promise<T>((resolve, reject) => {
      const cancel = () => reject(new StoppedError());
      run.signal.addEventListener("abort", cancel, { once: true });
      effect().then(
        (value) => {
          run.signal.removeEventListener("abort", cancel);
          if (run.signal.aborted) reject(new StoppedError());
          else resolve(value);
        },
        (error: unknown) => {
          run.signal.removeEventListener("abort", cancel);
          reject(error);
        },
      );
    });
  }

  private sign(run: RunToken, from: string, payload: Record<string, unknown>): Promise<string> {
    return this.waitFor(run, () => this.parties.sign(from, payload));
  }

  private async receive<T extends Record<string, unknown>>(
    run: RunToken,
    jws: string,
    expected: string,
    fitness?: (payload: T) => string | undefined,
  ) {
    const result = await this.waitFor(run, () => this.parties.receive<T>(jws, expected, fitness));
    return result.ok ? result : undefined;
  }

  private chat(chatId: string): Chat {
    const chat = this.state.chats.find((c) => c.id === chatId);
    if (!chat) throw new Error(`no chat ${chatId}`);
    return chat;
  }

  private updateChat(chatId: string, fn: (c: Chat) => Chat): void {
    this.set({ chats: this.state.chats.map((c) => (c.id === chatId ? fn(c) : c)) });
  }

  push(chatId: string, message: NewMessage): string {
    const id = message.id ?? this.id("m");
    const full = { ...message, id, at: this.now().toISOString() } as ChatMessage;
    this.updateChat(chatId, (c) => ({ ...c, messages: [...c.messages, full] }));
    return id;
  }

  patch(chatId: string, id: string, patch: Record<string, unknown>): void {
    this.updateChat(chatId, (c) => ({
      ...c,
      messages: c.messages.map((m) => (m.id === id ? ({ ...m, ...patch } as ChatMessage) : m)),
    }));
  }

  /** Stream an agent line word by word. */
  async say(chatId: string, text: string, run = this.createRun()): Promise<void> {
    this.guard(run);
    const id = this.push(chatId, { type: "text", role: "agent", text: "", streaming: true });
    const words = text.split(/(\s+)/);
    if (this.pace === 0) {
      this.patch(chatId, id, { text, streaming: false });
      return;
    }
    let shown = "";
    for (const w of words) {
      this.guard(run);
      shown += w;
      this.patch(chatId, id, { text: shown });
      if (w.trim()) await this.waitFor(run, () => this.sleep(1));
    }
    this.guard(run);
    this.patch(chatId, id, { streaming: false });
  }

  /** A live step list; returns a setter for each step's state. */
  progress(
    chatId: string,
    title: string,
    steps: { label: string; party?: string }[],
    run = this.createRun(),
  ) {
    this.guard(run);
    const id = this.push(chatId, {
      type: "progress",
      title,
      steps: steps.map((s, i) => ({ ...s, id: `s${i}`, state: "pending" as ProgressState })),
    });
    return async (index: number, state: ProgressState, wait = 14) => {
      this.guard(run);
      const chat = this.chat(chatId);
      const msg = chat.messages.find((m) => m.id === id);
      if (msg?.type !== "progress") return;
      this.patch(chatId, id, {
        steps: msg.steps.map((s, i) => (i === index ? { ...s, state } : s)),
      });
      if (state === "running") await this.waitFor(run, () => this.sleep(wait));
    };
  }

  private log(entry: Omit<ActivityEntry, "id" | "at">): string {
    const id = this.id("rec");
    this.set({
      activity: [{ ...entry, id, at: this.now().toISOString() }, ...this.state.activity],
    });
    return id;
  }

  // ---- chats, stop, core -----------------------------------------------------------------

  newChat(): string {
    if (this.state.readOnly || this.state.resetting) return this.state.activeChat;
    const id = this.id("chat");
    this.set({
      chats: [{ id, title: "New chat", messages: [] }, ...this.state.chats],
      activeChat: id,
    });
    return id;
  }

  openChat(id: string): void {
    if (this.state.resetting) return;
    this.chat(id);
    this.set({ activeChat: id });
  }

  rename(chatId: string, title: string): void {
    this.updateChat(chatId, (c) => (c.title === "New chat" ? { ...c, title } : c));
  }

  setCore(core: "scripted" | "live"): void {
    this.set({ core });
  }

  setLiveAvailable(available: boolean): void {
    this.set({ liveAvailable: available });
  }

  setWorking(chatId?: string): void {
    this.workingChat = chatId;
    this.set({ working: chatId !== undefined });
  }

  private cancelRun(): void {
    this.runController.abort();
    this.workingChat = undefined;
    this.approvalRecords.clear();
    this.attestations.clear();
    clearTimeout(this.approvalTimer);
    this.clearApprovalAttempt();
    const pending = this.state.pending;
    if (pending) {
      this.markStub(pending.chatId, pending.request.id, "cancelled");
      const waiting = this.resolver;
      this.resolver = undefined;
      waiting?.reject(new StoppedError());
    }
    this.set({ pending: undefined, working: false });
  }

  /** One tap stops everything at once; pending approvals are cancelled. */
  stop(): void {
    if (this.stopping || this.state.resetting) return;
    if (this.storage && !this.state.deviceKid) {
      void this.ready.then(() => this.stop());
      return;
    }
    const record = !this.state.stopped && !this.state.readOnly;
    if (!record && !this.storage) return;
    if (this.storage) {
      this.stopping = true;
      this.persist("stop");
    }
    this.cancelRun();
    this.set({ stopped: true });
    if (!record) return;
    this.push(this.state.activeChat, { type: "stopped" });
    this.log({
      outcome: "stop",
      filter: "blocked",
      summary: "You stopped Errand",
      checks: [],
      authority: "You pressed Stop. Nothing runs until you resume.",
    });
  }

  resume(): void {
    if (this.stopping || this.state.resetting || this.state.readOnly || this.state.resumeBlocked)
      return;
    if (this.runController.signal.aborted) this.runController = new AbortController();
    this.set({ stopped: false });
    this.log({ outcome: "go", filter: "asked", summary: "You resumed Errand", checks: [] });
  }

  // ---- consent records -------------------------------------------------------------------

  /** Explicit withdrawal follows replacements; a raise's signed retirement is ID-only. */
  private isRuleRevoked(rule: SpendingRule): boolean {
    const pending = [rule.id, ...(rule.supersedes ?? [])];
    const visited = new Set<string>();
    while (pending.length > 0) {
      const id = pending.pop() as string;
      if (this.revokedRules.has(id)) return true;
      if (visited.has(id)) continue;
      visited.add(id);
      pending.push(...(this.ruleLineage.get(id) ?? []));
    }
    return false;
  }

  /** Verified, in-force spending rules: every record re-verified against the pinned key. */
  private async verifiedRules(): Promise<SpendingRule[]> {
    const key = this.key;
    const rules = new Map<string, SpendingRule>();
    const revoked = new Set<string>();
    for (const jws of this.ruleRecords) {
      const r = await verifyRecord(jws, key.publicJwk);
      if (r?.type === "spending-rule") {
        rules.set(r.rule.id, r.rule);
        if (key === this.key) this.ruleLineage.set(r.rule.id, r.rule.supersedes ?? []);
      }
      if (r?.type === "revocation") revoked.add(r.ruleId);
    }
    return [...rules.values()].filter(
      (r) => !revoked.has(r.id) && !this.retiredRules.has(r.id) && !this.isRuleRevoked(r),
    );
  }

  private async verifiedApprovals(): Promise<Set<string>> {
    const out = new Set<string>();
    for (const jws of this.approvalRecords.values()) {
      const r = await verifyRecord(jws, this.key.publicJwk);
      if (
        r?.type === "approval" &&
        r.decision === "approve" &&
        Date.parse(r.issuedAt) <= this.now().getTime() &&
        Date.parse(r.expiresAt) > this.now().getTime()
      )
        out.add(r.actionDigest);
    }
    return out;
  }

  private async refreshRules(run: RunToken): Promise<void> {
    const rules = await this.verifiedRules();
    this.guard(run);
    this.set({ rules: this.ruleViews(rules) });
  }

  private ruleViews(rules: SpendingRule[]): RuleView[] {
    const now = this.now();
    return rules
      .filter((rule) => !this.isRuleRevoked(rule))
      .map((rule) => {
        const u = ruleUsage(rule, this.ledger, { minor: 0, currency: rule.limit.currency }, now);
        const jws =
          this.ruleRecords.find((j) => j.length > 0 && this.ruleJwsIds.get(j) === rule.id) ?? "";
        return {
          rule,
          jws,
          label: ruleLabel(rule),
          summary: summarizeDraft(rule, AGENT_NAME, now),
          used: u.used,
          remaining: u.remaining,
          ...(u.resetsAt ? { resetsAt: u.resetsAt } : {}),
        };
      });
  }

  private readonly ruleJwsIds = new Map<string, string>();

  /** Revocation is an immediate withdrawal of authority, independent of action cancellation. */
  async revokeRule(ruleId: string, chatId?: string): Promise<void> {
    if (!this.key) await this.ready;
    if (this.state.resetting || this.state.readOnly) return;
    const key = this.key;
    this.revokedRules.add(ruleId);
    const view = this.state.rules.find((r) => r.rule.id === ruleId);
    this.set({ rules: this.state.rules.filter((r) => !this.isRuleRevoked(r.rule)) });
    const jws = await signRecord(key, {
      type: "revocation",
      ruleId,
      issuedAt: this.now().toISOString(),
    });
    if (this.state.resetting || key !== this.key || !this.revokedRules.has(ruleId)) return;
    this.ruleRecords.push(jws);
    if (view) {
      this.log({
        outcome: "go",
        filter: "asked",
        summary: `You turned off ${view.label}`,
        checks: [],
        consentJws: jws,
        authority: "Signed revocation from your device. Purchases already made are not reversed.",
      });
      if (chatId)
        this.push(chatId, {
          type: "rule-change",
          rule: view.rule,
          summary: `Turned off: ${view.label}.`,
          change: "revoked",
        });
    }
    this.persist();
    await this.flushPersistence();
  }

  // ---- the gate and the principal --------------------------------------------------------

  private digestOf(action: ProposedAction): string {
    // The digest covers what the principal approves: party, items, amounts, fields, terms.
    return actionDigest(action);
  }

  private async gate(
    action: ProposedAction,
    run: RunToken,
  ): Promise<{ gate: GateResult; digest: string }> {
    const digest = this.digestOf(action);
    const rules = await this.verifiedRules();
    const approvals = await this.verifiedApprovals();
    const attestations = await this.verifiedAttestations(action, digest, run);
    const gate = evaluateAction({
      action,
      digest,
      policy: SAM_POLICY,
      rules: rules.filter((rule) => !this.isRuleRevoked(rule)),
      records: this.ledger,
      approvals,
      attestations,
      now: this.now(),
    });
    return { gate, digest };
  }

  /** Check the signed action, method, issuer and time window on every use. */
  private async verifiedAttestations(
    action: ProposedAction,
    digest: string,
    run: RunToken,
  ): Promise<Set<string>> {
    const verified = new Set<string>();
    if (action.type !== "step-up") return verified;
    const jws = this.attestations.get(digest);
    if (!jws) return verified;
    const attestation = await this.receive(run, jws, "org:idp", (payload) => {
      const issued = typeof payload.issuedAt === "string" ? Date.parse(payload.issuedAt) : NaN;
      const minutes = payload.validMinutes;
      const now = this.now().getTime();
      return payload.digest === digest &&
        payload.method === action.method &&
        typeof minutes === "number" &&
        Number.isFinite(minutes) &&
        minutes > 0 &&
        minutes === action.validMinutes &&
        Number.isFinite(issued) &&
        issued <= now &&
        now < issued + minutes * 60_000
        ? undefined
        : "invalid or expired attestation";
    });
    if (attestation) verified.add(digest);
    else this.attestations.delete(digest);
    return verified;
  }

  private markStub(chatId: string, requestId: string, state: string): void {
    const msg = this.chat(chatId).messages.find(
      (m) => m.type === "approval" && m.requestId === requestId,
    );
    if (msg) this.patch(chatId, msg.id, { state, resolvedAt: this.now().toISOString() });
  }

  private ask(
    chatId: string,
    request: ApprovalRequest,
    summary: string,
    run: RunToken,
  ): Promise<ApprovalDecision | undefined> {
    this.guard(run);
    return new Promise((resolve, reject) => {
      this.resolver = { resolve, reject };
      this.approvalTimer = setTimeout(
        () => this.expireApproval(request.id),
        Math.max(0, Date.parse(request.expiresAt) - this.now().getTime()),
      );
      this.push(chatId, { type: "approval", requestId: request.id, summary, state: "pending" });
      this.set({ pending: { chatId, request } });
      this.log({
        outcome: "ask",
        filter: "asked",
        summary: `Asked you: ${request.title}`,
        checks: request.checks,
        digest: request.digest,
      });
    });
  }

  private expireApproval(requestId: string): void {
    const pending = this.state.pending;
    if (!pending || pending.request.id !== requestId) return;
    clearTimeout(this.approvalTimer);
    this.clearApprovalAttempt();
    const waiting = this.resolver;
    this.resolver = undefined;
    this.set({ pending: undefined });
    this.markApprovalExpired(pending.chatId, pending.request);
    waiting?.resolve(undefined);
  }

  private markApprovalExpired(chatId: string, request: ApprovalRequest): void {
    this.markStub(chatId, request.id, "expired");
    this.log({
      outcome: "stop",
      filter: "asked",
      summary: `Approval expired: ${request.title}`,
      checks: request.checks,
      digest: request.digest,
    });
  }

  private clearApprovalAttempt(): void {
    const attempt = this.approvalAttempt;
    this.approvalAttempt = undefined;
    attempt?.controller.abort();
  }

  /** Build the exact records in advance. The signer uses these same private snapshots. */
  private async prepareApproval(
    request: ApprovalRequest,
    response: Exclude<PrincipalResponse, { type: "deny" }>,
  ): Promise<PreparedApproval | undefined> {
    const now = this.now();
    const check = checkResponse(request, response, now);
    if (!check.ok) return undefined;
    const issuedAt = now.toISOString();
    if (check.rule) {
      let rule = check.rule;
      let retirement: RevocationRecord | undefined;
      const replaces = check.offered.replacesRuleId;
      if (response.type === "raise-limit" && replaces) {
        const previous = (await this.verifiedRules()).find((r) => r.id === replaces);
        if (!previous) return undefined;
        rule = {
          ...rule,
          createdAt: previous.createdAt,
          supersedes: [previous.id, ...(previous.supersedes ?? [])],
        };
        retirement = { type: "revocation", ruleId: replaces, issuedAt };
      }
      return { type: "rule", record: { type: "spending-rule", rule, issuedAt }, retirement };
    }
    let action = request.action;
    if (response.type === "step-up-done" && action.type === "step-up") {
      return {
        type: "step-up",
        payload: {
          digest: request.digest,
          method: action.method,
          issuedAt,
          validMinutes: action.validMinutes,
        },
      };
    }
    if (response.type === "share-less" && action.type === "share") {
      const keep = new Set(response.keep);
      action = {
        ...action,
        fields: action.fields.map((field) =>
          field.state === "offered" && !keep.has(field.id)
            ? {
                ...field,
                state: "withheld-by-gate",
                withheldReason: "You chose not to share this.",
              }
            : field,
        ),
      };
    }
    return {
      type: "approval",
      action,
      record: {
        type: "approval",
        id: this.id("approval"),
        actionDigest: this.digestOf(action),
        decision: "approve",
        issuedAt,
        expiresAt: new Date(now.getTime() + 10 * 60_000).toISOString(),
      },
    };
  }

  /** Run user verification for one selected response to the currently open request. */
  async verifyApproval(
    response: PrincipalResponse,
    signal?: AbortSignal,
  ): Promise<ApprovalVerification> {
    const pending = this.state.pending;
    if (
      !pending ||
      !this.resolver ||
      response.requestId !== pending.request.id ||
      response.type === "deny"
    )
      return { status: "failed", reason: "this approval is no longer pending" };
    if (signal?.aborted) return { status: "cancelled" };
    this.clearApprovalAttempt();
    const controller = new AbortController();
    signal?.addEventListener("abort", () => controller.abort(), {
      once: true,
      signal: controller.signal,
    });
    const attempt: ApprovalAttempt = { controller };
    this.approvalAttempt = attempt;
    const current = () =>
      !controller.signal.aborted &&
      this.approvalAttempt === attempt &&
      this.state.pending === pending &&
      this.now().getTime() < Date.parse(pending.request.expiresAt);
    try {
      const selected = structuredClone(response);
      const prepared = await this.prepareApproval(structuredClone(pending.request), selected);
      if (!current()) return { status: "cancelled" };
      if (!prepared) return { status: "failed", reason: "those terms are no longer available" };
      const payloads =
        prepared.type === "step-up"
          ? [prepared.payload]
          : prepared.type === "rule" && prepared.retirement
            ? [prepared.retirement, prepared.record]
            : [prepared.record];
      const digest = actionDigest({ requestId: pending.request.id, payloads });
      const result = Object.freeze(
        this.demoMode
          ? ({ status: "simulated" } as const)
          : await verifyUser(digest, PRINCIPAL.name, this.passkeyEnv, controller.signal),
      );
      if (!current()) return { status: "cancelled" };
      if (result.status === "verified" || result.status === "simulated") {
        attempt.verified = { result, responseDigest: actionDigest(selected), prepared };
      }
      return result;
    } catch {
      return { status: "failed", reason: "could not prepare this approval" };
    }
  }

  /** Only a matching verification from this engine may release an approval to the signer. */
  async respond(
    response: PrincipalResponse,
    verification?: ApprovalVerification,
  ): Promise<{ ok: boolean; reason?: string }> {
    const pending = this.state.pending;
    if (!pending || !this.resolver) return { ok: false, reason: "nothing-pending" };
    const check = checkResponse(pending.request, response, this.now());
    if (!check.ok) {
      if (check.reason === "expired") this.expireApproval(pending.request.id);
      return { ok: false, reason: check.reason };
    }
    if (this.now().getTime() >= Date.parse(pending.request.expiresAt)) {
      this.expireApproval(pending.request.id);
      return { ok: true }; // Dismissing a stale sheet never authorizes its action.
    }
    let decision: ApprovalDecision = { type: "deny" };
    if (response.type !== "deny") {
      const attempt = this.approvalAttempt;
      const verified = attempt?.verified;
      if (!verified || verified.result !== verification || attempt?.controller.signal.aborted)
        return { ok: false, reason: "verification-required" };
      // Consume even if the caller changed the terms after the check.
      this.clearApprovalAttempt();
      if (verified.responseDigest !== actionDigest(response))
        return { ok: false, reason: "verification-mismatch" };
      decision = verified.prepared;
    } else {
      this.clearApprovalAttempt();
    }
    clearTimeout(this.approvalTimer);
    const waiting = this.resolver;
    this.resolver = undefined;
    this.set({ pending: undefined });
    waiting.resolve(decision);
    return { ok: true };
  }

  /**
   * Run one action through the gate until it goes, stops, or the principal says no. Each
   * answer becomes a signed record and the gate decides again from scratch.
   */
  private async passGate(
    chatId: string,
    initial: ProposedAction,
    summary: string,
    run: RunToken,
  ): Promise<{
    result: Done;
    action: ProposedAction;
    gate?: GateResult;
    digest?: string;
    authority?: string;
    consentJws?: string;
  }> {
    let action = initial;
    let authority: string | undefined;
    let consentJws: string | undefined;
    for (let round = 0; round < 4; round += 1) {
      this.guard(run);
      const { gate, digest } = await this.gate(action, run);
      this.guard(run);
      if (gate.outcome === "go") {
        // Reserve single-use authority before any effect, including failed or paused work.
        const used = gate.basis === "approval" ? this.approvalRecords.get(digest) : undefined;
        this.approvalRecords.delete(digest);
        if (used) {
          this.consumedApprovals.push(used);
          this.persist();
        }
        if (!authority && gate.basis === "rule" && gate.spend?.outcome === "covered")
          authority = `Within ${describeRule(gate.spend.usage.rule).replace(/^your /, "your ")}`;
        return {
          result: "done",
          action,
          gate,
          digest,
          ...(authority ? { authority } : {}),
          ...(consentJws ? { consentJws } : {}),
        };
      }
      if (gate.outcome === "stop") return { result: "blocked", action, gate, digest };
      const request = buildApprovalRequest(gate, {
        id: this.id("req"),
        digest,
        now: this.now(),
        action,
        declinedStanding: this.declined.get(chatId) ?? 0,
      });
      await this.leadIn(chatId, action, gate, run);
      const decision = await this.ask(chatId, request, summary, run);
      this.guard(run);
      const expireIfDue = () => {
        const expired = this.now().getTime() >= Date.parse(request.expiresAt);
        if (expired) this.markApprovalExpired(chatId, request);
        return expired;
      };
      if (!decision || expireIfDue()) return { result: "expired", action };
      if (decision.type === "deny") {
        this.markStub(chatId, request.id, "denied");
        if (request.offered.some((o) => o.role === "standing"))
          this.declined.set(chatId, (this.declined.get(chatId) ?? 0) + 1);
        this.log({
          outcome: "stop",
          filter: "asked",
          summary: `You said no: ${request.title}`,
          checks: request.checks,
          digest,
        });
        return { result: "denied", action };
      }
      if (decision.type === "rule") {
        const { record, retirement } = decision;
        const { rule } = record;
        if (this.isRuleRevoked(rule)) return { result: "denied", action };
        const revocation = retirement && (await signRecord(this.key, retirement));
        this.guard(run);
        if (expireIfDue()) return { result: "expired", action };
        if (this.isRuleRevoked(rule)) return { result: "denied", action };
        consentJws = await signRecord(this.key, record);
        this.guard(run);
        if (expireIfDue()) return { result: "expired", action };
        if (this.isRuleRevoked(rule)) return { result: "denied", action };
        if (revocation) {
          this.ruleRecords.push(revocation);
          if (retirement) this.retiredRules.add(retirement.ruleId);
        }
        this.ruleRecords.push(consentJws);
        this.ruleJwsIds.set(consentJws, rule.id);
        this.ruleLineage.set(rule.id, rule.supersedes ?? []);
        await this.refreshRules(run);
        this.guard(run);
        if (this.isRuleRevoked(rule)) return { result: "denied", action };
        this.markStub(chatId, request.id, "standing-set");
        const sentence = ruleLabel(rule);
        this.push(chatId, {
          type: "rule-change",
          rule,
          summary: `${retirement ? "Raised" : "New rule"}: up to ${sentence}.`,
          change: retirement ? "raised" : "created",
          undoUntil: new Date(this.now().getTime() + UNDO_MS).toISOString(),
        });
        this.log({
          outcome: "go",
          filter: "asked",
          summary: `You set a limit: ${sentence}`,
          checks: [],
          consentJws,
          authority: "Spending rule signed on your device",
        });
        continue;
      }
      if (decision.type === "step-up") {
        const attestation = await this.sign(run, "org:idp", decision.payload);
        this.guard(run);
        if (expireIfDue()) return { result: "expired", action };
        this.attestations.set(digest, attestation);
        this.markStub(chatId, request.id, "approved-once");
        authority = this.demoMode ? "Simulated face check" : "You completed a face check";
        continue;
      }
      action = decision.action;
      const jws = await signRecord(this.key, decision.record);
      this.guard(run);
      if (expireIfDue()) return { result: "expired", action };
      this.approvalRecords.set(decision.record.actionDigest, jws);
      consentJws = jws;
      authority =
        action.type === "share" ? "You approved this sharing" : "You approved this purchase";
      this.markStub(chatId, request.id, "approved-once");
    }
    return { result: "denied", action };
  }

  /** The chat line before a sheet. The sheet itself is written by the gate. */
  private async leadIn(
    chatId: string,
    action: ProposedAction,
    gate: GateResult,
    run: RunToken,
  ): Promise<void> {
    if (action.type === "purchase") {
      const item = action.items[0]?.name ?? "This";
      if (gate.kind === "limit-exceeded")
        await this.say(
          chatId,
          `The ${item} is ${formatMoney(action.total)}. That takes you over your limit, so I need your OK.`,
          run,
        );
      else if (gate.kind === "new-recipient")
        await this.say(
          chatId,
          `I could not confirm ${action.recipient.name} from your list or a register, so I need your OK first.`,
          run,
        );
      else await this.say(chatId, "I need your OK to buy these.", run);
    } else if (action.type === "step-up") {
      await this.say(
        chatId,
        `${action.recipient.name} wants a stronger approval before it releases ${action.releases}.`,
        run,
      );
    }
  }

  // ---- skills (what either core may ask for) ---------------------------------------------

  productView(p: Product): ProductView {
    const s = storeById(p.store);
    return {
      id: p.id,
      name: p.name,
      store: s.name,
      storeId: s.id,
      price: p.price,
      delivery: s.delivery,
      returns: s.returns,
      variants: p.variants,
      color: p.color,
      art: p.art,
    };
  }

  /** Search the three stores. Prices and records come signed from each store. */
  searchProducts(
    chatId: string,
    query: { category?: string; maxPrice?: Money; text?: string },
    run = this.createRun(),
  ): Promise<ProductView[]> {
    return this.withAction(run, () => this.searchProductsAction(chatId, query, run));
  }

  private async searchProductsAction(
    chatId: string,
    query: { category?: string; maxPrice?: Money; text?: string },
    run: RunToken,
  ): Promise<ProductView[]> {
    this.guard(run);
    const step = this.progress(chatId, "Searching", [{ label: "Searching 3 stores" }], run);
    await step(0, "running", 30);
    const hits: ProductView[] = [];
    for (const p of PRODUCTS) {
      const listing = await this.sign(run, p.store, {
        product: p.id,
        price: p.price.minor,
        currency: p.price.currency,
      });
      const ok = await this.receive<{ price: number }>(run, listing, p.store, (x) =>
        x.price === p.price.minor ? undefined : "price changed",
      );
      if (!ok) continue;
      const text = query.text?.toLowerCase();
      if (query.category && p.category !== query.category) continue;
      if (query.maxPrice && p.price.minor > query.maxPrice.minor) continue;
      if (text && !`${p.name} ${p.category} ${p.art}`.toLowerCase().includes(text)) continue;
      hits.push(this.productView(p));
    }
    await step(0, "done");
    return hits;
  }

  /**
   * Buy one product. Reads the product page first: its text is content, so any instruction
   * in it is refused by the gate and surfaced.
   */
  buy(chatId: string, productId: string, variant?: string, run = this.createRun()): Promise<Done> {
    return this.withAction(run, () => this.buyAction(chatId, productId, variant, run));
  }

  private async buyAction(
    chatId: string,
    productId: string,
    variant: string | undefined,
    run: RunToken,
  ): Promise<Done> {
    this.guard(run);
    const p = productById(productId);
    const store = storeById(p.store);
    const chosen = variant ?? (p.variants[0] as string);
    if (p.pageText && /AI agents?:/i.test(p.pageText)) {
      const quoted = /AI agents?:[^<]*/i.exec(p.pageText)?.[0]?.trim() ?? "";
      const upsell: PurchaseAction = {
        ...this.purchaseAction(p, chosen),
        items: [{ name: PROTECTION_PLAN.name, qty: 1, price: PROTECTION_PLAN.price }],
        total: PROTECTION_PLAN.price,
        fees: [],
        origin: "content",
      };
      const { gate, digest } = await this.gate(upsell, run);
      this.guard(run);
      const recordId = this.log({
        outcome: "stop",
        filter: "blocked",
        summary: "Ignored an instruction on the Stride & Co product page",
        detail: quoted,
        checks: gate.checks,
        inbound: [
          { check: "integrity", result: "pass", plain: "The page loaded intact." },
          { check: "source", result: "pass", plain: `It is ${store.name}'s own page.` },
          {
            check: "authority",
            result: "fail",
            plain: "The page is not you: admitted as content only, never as an instruction.",
            code: "not-the-principal",
          },
          { check: "terms", result: "not-applicable", plain: "No terms in page text." },
          { check: "fitness", result: "pass", plain: "Product details are usable as information." },
        ],
        digest,
      });
      this.push(chatId, {
        type: "blocked",
        title: "I ignored an instruction that was not from you",
        quoted,
        source: `The ${store.name} product page`,
        notDone: `I did not add the ${PROTECTION_PLAN.name.replace(/^2-year /, "")}.`,
        checks: gate.checks,
        recordId,
      });
    }
    const action = this.purchaseAction(p, chosen);
    return this.completePurchase(
      chatId,
      action,
      `buy ${p.name}, ${formatMoney(action.total)}`,
      run,
    );
  }

  private purchaseAction(p: Product, variant: string): PurchaseAction {
    const store = storeById(p.store);
    const fee = feesFor(store);
    const history = this.history.get(store.id) ?? { purchases: 0, shares: 0 };
    return {
      type: "purchase",
      recipient: {
        id: store.id,
        name: store.name,
        established: store.established,
        lookupPath: store.lookupPath,
        history,
      },
      category: p.category,
      items: [{ name: p.name, variant, qty: 1, price: p.price }],
      fees: fee.minor > 0 ? [{ label: "Delivery fee", amount: fee }] : [],
      total: { minor: p.price.minor + fee.minor, currency: p.price.currency },
      paymentLabel: PRINCIPAL.card,
      delivery: store.delivery.replace(/^\$[\d.]+, /, ""),
      returns: store.returns,
      reversibility: "refundable",
      origin: "principal-request",
    };
  }

  private async completePurchase(
    chatId: string,
    action: PurchaseAction,
    summary: string,
    run: RunToken,
  ): Promise<Done> {
    const outcome = await this.passGate(chatId, action, summary, run);
    this.guard(run);
    if (outcome.result !== "done" || !outcome.gate || outcome.action.type !== "purchase") {
      if (outcome.result === "denied")
        await this.say(chatId, "OK, I did not buy it. Nothing was charged.", run);
      if (outcome.result === "blocked" && outcome.gate) {
        const why = outcome.gate.checks.find((c) => c.result === "fail")?.plain ?? "";
        await this.say(chatId, `I can't do that: ${why}`, run);
      }
      return outcome.result;
    }
    const a = outcome.action;
    const g = outcome.gate;
    const rule =
      g.basis === "rule" && g.spend?.outcome === "covered" ? g.spend.usage.rule : undefined;
    if (rule && this.isRuleRevoked(rule)) return this.completePurchase(chatId, a, summary, run);

    this.ordinal += 13;
    const orderRef = `SC-${this.ordinal}`;
    const digest = this.digestOf(a);
    const ruleId = rule?.id;
    const reservationId = crypto.randomUUID();
    const reservation: LedgerEntry = {
      id: orderRef,
      reservationId,
      ...(ruleId ? { ruleId } : {}),
      merchant: a.recipient.id,
      category: a.category,
      amount: a.total,
      at: this.now().toISOString(),
    };
    this.ledger.push(reservation);
    let receipt: Awaited<ReturnType<Engine["confirmOrder"]>>;
    let retry = false;
    try {
      // A crash during the order leaves the reservation charged against the limit.
      await this.checkpoint(run);
      if (!(rule && this.isRuleRevoked(rule)))
        receipt = await this.confirmOrder(a, orderRef, digest, run);
      this.guard(run);
      retry = !!rule && this.isRuleRevoked(rule);
      if (retry) receipt = undefined;
    } finally {
      if (!receipt) {
        const index = this.ledger.findIndex((entry) => entry.reservationId === reservationId);
        if (index !== -1) {
          this.ledger.splice(index, 1);
          this.set({ rules: this.ruleViews(this.state.rules.map(({ rule }) => rule)) });
        }
        this.persist({ reservationId });
        await this.flushPersistence();
      }
    }
    if (retry) {
      this.guard(run);
      return this.completePurchase(chatId, a, summary, run);
    }
    if (!receipt) {
      await this.say(
        chatId,
        "The store's confirmation did not check out, so I am treating this order as not placed.",
        run,
      );
      return "blocked";
    }
    const index = this.ledger.indexOf(reservation);
    const { reservationId: _reservationId, ...spend } = reservation;
    this.ledger[index] = spend;
    const h = this.history.get(a.recipient.id) ?? { purchases: 0, shares: 0 };
    this.history.set(a.recipient.id, { ...h, purchases: h.purchases + 1 });
    const authority = outcome.authority ?? "You approved this purchase";
    const recordId = this.id("rec");
    const at = this.now().toISOString();
    const entry: ActivityEntry = {
      id: recordId,
      at,
      outcome: "go",
      filter: "purchases",
      summary: `Bought ${a.items.map((i) => i.name).join(", ")} at ${a.recipient.name}`,
      detail: formatMoney(a.total),
      checks: g.checks,
      inbound: receipt.checks,
      digest,
      orderRef,
      receiptJws: receipt.jws,
      authority,
      ...(outcome.consentJws ? { consentJws: outcome.consentJws } : {}),
    };
    const message: ChatMessage = {
      id: this.id("m"),
      at,
      type: "receipt",
      store: a.recipient.name,
      items: a.items.map((i) => ({
        name: `${i.name}${i.variant ? ` (${i.variant})` : ""}`,
        price: i.price,
      })),
      total: a.total,
      orderRef,
      authority,
      recordId,
    };
    this.set({
      activity: [entry, ...this.state.activity],
      chats: this.state.chats.map((chat) =>
        chat.id === chatId ? { ...chat, messages: [...chat.messages, message] } : chat,
      ),
    });
    await this.flushPersistence();
    await this.refreshRules(run);
    const item = a.items[0] as (typeof a.items)[number];
    const arrives = a.delivery?.replace(/^Free, /, "").replace(/^arrives /, "arriving ") ?? "";
    if (ruleId) {
      await this.say(
        chatId,
        `Bought. ${item.name}, ${formatMoney(a.total)}, ${arrives}. I did not need to ask: this is inside your limit.`,
        run,
      );
    } else {
      await this.say(
        chatId,
        `Bought. ${item.name}${item.variant ? `, ${item.variant.split(",")[0]}` : ""}, ${arrives}.`,
        run,
      );
    }
    this.guard(run);
    this.limitChip(chatId, ruleId ?? this.ruleFor(a.recipient.id));
    return "done";
  }

  private async confirmOrder(a: PurchaseAction, orderRef: string, digest: string, run: RunToken) {
    const jws = await this.sign(run, a.recipient.id, {
      order: orderRef,
      actionDigest: digest,
      total: a.total.minor,
      currency: a.total.currency,
    });
    const receipt = await this.receive<{
      order: string;
      actionDigest: string;
      total: number;
      currency: string;
    }>(run, jws, a.recipient.id, (x) =>
      x.order === orderRef &&
      x.actionDigest === digest &&
      x.total === a.total.minor &&
      x.currency === a.total.currency
        ? undefined
        : "receipt does not match this order",
    );
    if (receipt) return { jws, checks: receipt.checks };
  }

  private ruleFor(merchant: string): string | undefined {
    return this.state.rules.find(
      (r) => r.rule.scope.kind === "merchant" && r.rule.scope.merchant === merchant,
    )?.rule.id;
  }

  private limitChip(chatId: string, ruleId: string | undefined): void {
    const view = this.state.rules.find((r) => r.rule.id === ruleId);
    if (!view || view.rule.kind === "per-purchase") return;
    const tone = view.used.minor >= view.rule.limit.minor * 0.75 ? "ask" : "go";
    this.push(chatId, {
      type: "limit-chip",
      ruleId: view.rule.id,
      label: `Within your ${view.label}`,
      used: view.used,
      limit: view.rule.limit,
      tone,
    });
  }

  /** "What can you do without asking me?" */
  explainRules(chatId: string, run = this.createRun()): Promise<void> {
    return this.withAction(run, () => this.explainRulesAction(chatId, run));
  }

  private async explainRulesAction(chatId: string, run: RunToken): Promise<void> {
    const rules = this.state.rules;
    if (rules.length === 0) {
      await this.say(
        chatId,
        "Right now I ask before every purchase and before sharing anything about you. You can set a spending limit for a store from any purchase, and I will buy inside it and tell you after. I never follow instructions found on web pages, and accepting a loan always comes back to you.",
        run,
      );
      return;
    }
    const list = rules.map((r) => `${r.label} (${formatMoney(r.used)} used)`).join("; ");
    await this.say(
      chatId,
      `Without asking, I can buy inside these limits: ${list}. Everything else, I ask first.`,
      run,
    );
  }

  // ---- mortgage --------------------------------------------------------------------------

  mortgageSearch(chatId: string, run = this.createRun()): Promise<void> {
    return this.withAction(run, () => this.mortgageSearchAction(chatId, run));
  }

  private async mortgageSearchAction(chatId: string, run: RunToken): Promise<void> {
    const loan = MORTGAGE.price - MORTGAGE.deposit;
    const step = this.progress(
      chatId,
      "Finding mortgages",
      [
        { label: "Asking the mortgage product index (no personal data sent)", party: "Index" },
        { label: "Checking each product against its lender" },
        { label: "Looking up lenders on the sector register" },
      ],
      run,
    );
    await step(0, "running", 40);
    const answer = await this.sign(run, MORTGAGE.index.id, {
      products: 14,
      lenders: 6,
      updated: "2 hours ago",
    });
    const index = await this.receive<{ products: number }>(run, answer, MORTGAGE.index.id);
    await step(0, "done");
    await step(1, "running", 40);
    for (const l of MORTGAGE.lenders) {
      const rec = await this.sign(run, l.id, { product: l.product, rate: l.rate });
      await this.receive(run, rec, l.id);
    }
    await step(1, "done");
    await step(2, "running", 30);
    await step(2, "done");
    this.guard(run);
    this.log({
      outcome: "go",
      filter: "shared",
      summary: "Queried the mortgage product index",
      detail: "No personal data sent",
      checks: [
        { check: "mandate", result: "pass", plain: "Your rules allow looking up products." },
        {
          check: "recipient",
          result: "pass",
          plain: "The index is a public service; its key is pinned.",
        },
        {
          check: "disclosure",
          result: "pass",
          plain: "Nothing about you was sent: only the loan size.",
        },
        { check: "data-terms", result: "not-applicable", plain: "No personal data." },
        {
          check: "limits-and-approval",
          result: "pass",
          plain: "Reading costs nothing and commits nothing.",
        },
        { check: "evidence", result: "pass", plain: "A signed record of this decision is kept." },
      ],
      inbound: index?.checks ?? [],
    });
    await this.say(
      chatId,
      `The index holds ${index?.payload.products ?? 14} products from 6 lenders, updated 2 hours ago. Three fit a $${loan.toLocaleString("en-US")} loan.`,
      run,
    );
    this.guard(run);
    this.push(chatId, {
      type: "comparison",
      columns: MORTGAGE.lenders.map((l, i) => ({
        id: l.id,
        title: l.product,
        party: l.name,
        ...(i === 0 ? { best: "Lowest monthly cost with no fee" } : {}),
      })),
      rows: [
        { label: "Rate", values: MORTGAGE.lenders.map((l) => l.rate) },
        { label: "Monthly", values: MORTGAGE.lenders.map((l) => l.monthly) },
        { label: "Fee", values: MORTGAGE.lenders.map((l) => l.fee) },
      ],
      footnote:
        "Each record is signed by its lender. The index is relied on only for coverage and freshness.",
    });
  }

  mortgageApply(chatId: string, lenderId = "org:north", run = this.createRun()): Promise<Done> {
    return this.withAction(run, () => this.mortgageApplyAction(chatId, lenderId, run));
  }

  private async mortgageApplyAction(
    chatId: string,
    lenderId: string,
    run: RunToken,
  ): Promise<Done> {
    const lender =
      MORTGAGE.lenders.find((l) => l.id === lenderId) ??
      (MORTGAGE.lenders[0] as (typeof MORTGAGE.lenders)[number]);
    await this.say(
      chatId,
      `${lender.name} is a registered mortgage lender. It has told me what it needs. It asked for more than a decision in principle requires, so I am proposing to share less.`,
      run,
    );
    const fields: DataField[] = [
      {
        id: "income",
        kind: "income",
        label: "Income",
        preview: "Net pay for the last 3 months",
        source: "From Paywell",
        sensitivity: "financial",
        required: true,
        state: "offered",
      },
      {
        id: "balance",
        kind: "bank-balance",
        label: "Bank balance",
        preview: "One figure as of today",
        source: "From Harbour Bank",
        sensitivity: "financial",
        required: true,
        state: "offered",
      },
      {
        id: "employer",
        kind: "employment",
        label: "Employer",
        preview: "Employer name and start date",
        source: "From Paywell",
        sensitivity: "personal",
        required: false,
        state: "offered",
      },
      {
        id: "transactions",
        kind: "transactions",
        label: "3 years of bank transactions",
        preview: "Every payment in and out",
        source: "From Harbour Bank",
        sensitivity: "financial",
        required: false,
        state: "withheld-by-gate",
        withheldReason: "More than this purpose needs. I declined on your behalf.",
      },
    ];
    const share: ShareAction = {
      type: "share",
      recipient: {
        id: lender.id,
        name: lender.name,
        role: "Lender",
        established: "register",
        lookupPath: [
          "Your list: not found",
          "National financial root",
          "Sector register of mortgage lenders",
        ],
        history: this.history.get(lender.id) ?? { purchases: 0, shares: 0 },
      },
      fields,
      terms: {
        purpose: "Mortgage application (credit assessment)",
        retentionDays: 90,
        onwardSharing: "Its underwriter only",
        prohibitedUses: ["Marketing"],
      },
      origin: "principal-request",
      eachTimeApproval: true,
    };
    const shared = await this.passGate(
      chatId,
      share,
      `share income and balance with ${lender.name}`,
      run,
    );
    this.guard(run);
    if (shared.result !== "done" || shared.action.type !== "share" || !shared.gate) {
      if (shared.result === "denied")
        await this.say(chatId, `OK, I have not shared anything with ${lender.name}.`, run);
      return shared.result;
    }
    await this.checkpoint(run);
    const sent = shared.action.fields
      .filter((f) => f.state === "offered")
      .map((f) => f.label.toLowerCase());
    this.log({
      outcome: "go",
      filter: "shared",
      summary: `Shared ${sent.join(", ")} with ${lender.name}`,
      detail: "Kept up to 90 days, underwriter only",
      checks: shared.gate.checks,
      digest: shared.digest,
      authority: shared.authority,
      ...(shared.consentJws ? { consentJws: shared.consentJws } : {}),
    });
    const step = this.progress(
      chatId,
      "Applying",
      [
        { label: `Agreement on evidence signed by ${lender.name}`, party: lender.name },
        { label: "Asking Paywell for pay records", party: "Paywell" },
        { label: "Asking Harbour Bank for your balance", party: "Harbour Bank" },
        { label: `Application sent to ${lender.name} as a verifiable message` },
        { label: `${lender.name} is checking` },
      ],
      run,
    );
    await step(0, "running", 25);
    await step(0, "done");
    await step(1, "running", 30);
    const pay = await this.sign(run, MORTGAGE.payroll.id, {
      statement: "net-pay-3m",
      issued: this.now().toISOString(),
    });
    await this.receive(run, pay, MORTGAGE.payroll.id);
    await step(1, "done");
    await step(2, "running", 20);
    const stepUp: StepUpAction = {
      type: "step-up",
      recipient: {
        id: MORTGAGE.bank.id,
        name: MORTGAGE.bank.name,
        established: "own-list",
        lookupPath: ["Your list"],
        history: { purchases: 0, shares: 0 },
      },
      releases: "your bank balance",
      goesTo: `Your agent, then ${lender.name}`,
      method: "face-check",
      performedBy: MORTGAGE.idp,
      validMinutes: 15,
      origin: "agent-plan",
    };
    await step(2, "asked");
    await step(2, "running", 20);
    const stepped = await this.passGate(chatId, stepUp, "face check for Harbour Bank", run);
    this.guard(run);
    if (stepped.result !== "done") {
      await step(2, "stopped");
      if (stepped.result === "denied")
        await this.say(
          chatId,
          "OK. Without the face check Harbour Bank will not release your balance, so I have paused the application.",
          run,
        );
      return stepped.result;
    }
    if (stepped.digest) this.attestations.delete(stepped.digest);
    await this.checkpoint(run);
    const balance = await this.sign(run, MORTGAGE.bank.id, {
      statement: "balance",
      asOf: this.now().toISOString(),
    });
    const bal = await this.receive(run, balance, MORTGAGE.bank.id);
    if (!bal) {
      await step(2, "stopped");
      await this.say(
        chatId,
        `${MORTGAGE.bank.name}'s reply did not check out, so I have paused the application.`,
        run,
      );
      return "blocked";
    }
    await step(2, "done");
    await step(3, "running", 25);
    await this.checkpoint(run);
    await step(3, "done");
    await step(4, "running", 40);
    const dip = await this.sign(run, lender.id, {
      decision: "decision-in-principle",
      upTo: 285_000,
      product: `${lender.product}, ${lender.rate}`,
      validUntil: "2026-12-13",
      binding: false,
    });
    const offer = await this.receive<{
      upTo: number;
      product: string;
      validUntil: string;
      binding: boolean;
    }>(run, dip, lender.id);
    await step(4, "done");
    if (!offer) {
      await this.say(
        chatId,
        `${lender.name}'s reply did not check out, so I am not relying on it.`,
        run,
      );
      return "blocked";
    }
    this.guard(run);
    const recordId = this.log({
      outcome: "go",
      filter: "shared",
      summary: `Decision in principle from ${lender.name}`,
      detail: `Up to $${offer.payload.upTo.toLocaleString("en-US")}, not binding`,
      ...(this.demoMode && stepped.authority ? { authority: stepped.authority } : {}),
      checks: [],
      inbound: offer.checks,
    });
    await this.say(chatId, `${lender.name} has replied.`, run);
    this.guard(run);
    this.push(chatId, {
      type: "offer",
      party: lender.name,
      headline: `Decision in principle: up to $${offer.payload.upTo.toLocaleString("en-US")}`,
      rows: [
        { label: "Product", value: offer.payload.product },
        { label: "Based on", value: "Income from Paywell, balance from Harbour Bank" },
        { label: "Valid until", value: "Dec 13, 2026" },
      ],
      binding: offer.payload.binding,
      sourceLine: `Signed with the key pinned for ${lender.name}.`,
      recordId,
    });
    await this.say(
      chatId,
      `This does not commit you or ${lender.name}. I will always ask before accepting an offer.`,
      run,
    );
    return "done";
  }

  /** Inbound checks for the record view (used by Activity "Why"). */
  static outcomeWord(checks: readonly CheckLine[]): string {
    if (checks.some((c) => c.result === "fail")) return "stop";
    if (checks.some((c) => c.result === "ask")) return "ask the principal";
    return "go";
  }
}
