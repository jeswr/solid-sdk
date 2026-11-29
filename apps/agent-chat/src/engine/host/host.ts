// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
import type { DeviceKey } from "@jeswr/agent-consent";
import {
  type AgentRuntime,
  BASELINE,
  DirectBus,
  type OperationHandler,
  type OwnerApproval,
  type OwnerMandate,
  type PrincipalInstruction,
  type StepResult,
  type TraceFile,
  TraceRecorder,
} from "@jeswr/agent-reference/host";
import { base64url } from "jose";
import {
  browserPeers,
  type EngineStorage,
  GenerationConflict,
  indexedDbEngineStorage,
  type SessionPeers,
  type StoredEngine,
} from "../storage.js";
import { feesFor, PRODUCTS, productById, storeById } from "../world.js";
import { changeMandate, type MandateChange, PAYMENT, PURPOSE, readMeters } from "./mandate.js";
import {
  AuthorizationError,
  DISCARDED,
  type EngineCheckpoint,
  type EngineOpenOptions,
  type EngineSnapshot,
  readSnapshot,
  SAVE_FAILED,
  sessionPrincipal,
  sign,
  signingChallenge,
  TRACE_LIMIT,
  type TraceCheckpoint,
} from "./persist.js";
import type { ShoppingTools } from "./tools.js";
import {
  actorPeer,
  CATALOGUE,
  CHECKOUT,
  createWorld,
  ERRAND,
  encodePayload,
  HOUR,
  INVOICE,
  newUrn,
  operation,
  PROVIDER,
  type PrincipalSigner,
  SAM,
  sourceClaim,
  traceAgents,
  traceParties,
} from "./world.js";

type World = Awaited<ReturnType<typeof createWorld>>;
type ApprovalIntent = ReturnType<AgentRuntime["pendingApprovals"]>[number]["intent"];
type Input = Parameters<NonNullable<OperationHandler["intentForInvoke"]>>[1];

interface Question {
  readonly actionDigest: string;
  readonly conversation: string;
  readonly ruleText?: string;
  readonly chatText: string;
}

export type PrincipalAsk =
  | (Question & { readonly kind: "approval"; readonly intent: ApprovalIntent })
  | (Question & {
      readonly kind: "trust";
      readonly requestId: string;
      readonly expiresAt: string;
      readonly intent: {
        readonly party: string;
        readonly purpose: string;
        readonly message: string;
      };
    });

export interface EngineHostOptions extends PrincipalSigner {
  readonly now?: () => Date;
  readonly commit: string;
}

const NOTICE =
  "A live session with a real clock and session keys. It cannot be reproduced and is not conformance evidence.";
const APPROVAL_DURATION = 5 * 60_000;
const IN_MEMORY = "This session will not be kept.";
const INTERRUPTED = "A task was interrupted when the page reloaded.";
const READ_ONLY = "The shopping session is open in another tab.";
const STOPPED = "The agent has stopped.";
const EMPTY_TRACE: TraceCheckpoint = { events: [], dropped: 0, step: 0, steps: {} };

function controlInstruction(action: PrincipalInstruction["action"], sequence: number, now: Date) {
  const lifetime = action === "stop" ? 365 * 24 * HOUR : APPROVAL_DURATION;
  return {
    type: "PrincipalInstruction",
    action,
    actor: ERRAND,
    issuer: SAM,
    sequence,
    issuedAt: now.toISOString(),
    validUntil: new Date(now.getTime() + lifetime).toISOString(),
  } satisfies PrincipalInstruction;
}

export class EngineHost {
  readonly tools: ShoppingTools;

  #active?: World;
  #storage?: EngineStorage;
  #peers?: SessionPeers;
  #options?: EngineOpenOptions;
  #generation = 0;
  #writer = false;
  #ready = false;
  #halted = false;
  #stopped = false;
  #closed = false;
  #busy = false;
  #principal?: DeviceKey;
  #notices = new Set<string>();
  #listeners = new Set<() => void>();
  #published: PrincipalAsk[] = [];
  #questionWords: EngineSnapshot["questions"] = {};
  #archive = EMPTY_TRACE;
  #installedMandate?: string;

  get #world(): World {
    if (!this.#active) throw new Error(this.#halted ? SAVE_FAILED : READ_ONLY);
    return this.#active;
  }
  #now: () => Date;
  #commit: string;
  #recorder: TraceRecorder;
  #steps: string[] = [];
  #queue: Promise<unknown> = Promise.resolve();
  #currentMandate?: OwnerMandate;
  get #mandate(): OwnerMandate {
    if (!this.#currentMandate) throw new Error(READ_ONLY);
    return this.#currentMandate;
  }
  #draft?: OwnerMandate;
  #purchase?: {
    readonly product: ReturnType<typeof productById>;
    readonly checkout: string;
    readonly invoice: string;
    payment?: string;
  };

  private constructor(now: () => Date, commit: string) {
    this.#recorder = new TraceRecorder();
    this.#now = now;
    this.#commit = commit;
    this.tools = Object.freeze<ShoppingTools>({
      searchProducts: (query) => this.#step("Search products", () => this.#search(query)),
      buyProduct: (productId) => this.#step("Buy a product", () => this.#buy(productId)),
      explainRules: () =>
        this.#step("Explain spending rules", async () => {
          this.#world.shopper.showMandate();
          return readMeters(
            this.#mandate,
            this.#world.shopperState.load().paymentTotals,
            this.#now(),
          );
        }),
    });
  }

  static async create(options: EngineHostOptions): Promise<EngineHost> {
    const host = new EngineHost(options.now ?? (() => new Date()), options.commit);
    await host.#install(options);
    await host.#step("Open the shopping session", () => host.#recover());
    return host;
  }

  static async open(options: EngineOpenOptions): Promise<EngineHost> {
    const host = new EngineHost(options.now ?? (() => new Date()), options.commit);
    host.#options = options;
    const demo = options.demoMode ?? false;
    host.#storage = options.storage ?? indexedDbEngineStorage(demo);
    let saved: StoredEngine;
    try {
      saved = await host.#storage.loadControl();
    } catch {
      host.#storage = undefined;
      host.#writer = true;
      host.#notices.add(IN_MEMORY);
      await host.#restore();
      return host;
    }
    host.#observe(saved);
    host.#peers = options.peers ?? browserPeers(demo, true);
    try {
      host.#peers.listen(() => {
        if (!host.#closed) void host.#serial(() => host.#refresh()).catch(() => undefined);
      });
      const acquire = await host.#peers.acquire(() => {
        if (host.#closed) return;
        host.#writer = true;
        void host.#serial(() => host.#refresh(true)).catch(() => undefined);
      });
      // A queued handover can arrive before the initial acquisition promise resumes.
      host.#writer ||= acquire;
      if (host.#writer) await host.#serial(() => host.#refresh(true, true, true));
      return host;
    } catch (error) {
      await host.close();
      throw error;
    }
  }

  get readOnly(): boolean {
    return !!this.#options && (!this.#writer || (!this.#ready && !this.#halted));
  }

  get halted(): boolean {
    return this.#halted;
  }

  get stopped(): boolean {
    return this.#stopped || this.#halted;
  }

  get notices(): readonly string[] {
    return [...this.#notices];
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  close(): Promise<void> {
    this.#closed = true;
    return this.#serial(async () => {
      this.#discard();
      this.#peers?.close?.();
      this.#listeners.clear();
    });
  }

  startOver(): Promise<void> {
    return this.#serial(async () => {
      this.#discard();
      if (this.#storage) {
        await this.#storage.clear();
        this.#peers?.publish("reset");
        await this.#storage.clearOtherMode();
        this.#peers?.publish("reset", true);
      }
      // Reopen explicitly to mint a new key and start a fresh session.
      this.#closed = true;
      this.#peers?.close?.();
      this.#listeners.clear();
    });
  }

  async changeSpending(change: MandateChange): Promise<void> {
    const draft = this.mandateDraft(change);
    await this.setMandate(await this.#authorizedSign(draft, "awp-mandate+jws"));
  }

  async answerApproval(
    ask: PrincipalAsk,
    decision: OwnerApproval["decision"],
  ): Promise<StepResult> {
    const pending = this.pending().find(({ actionDigest }) => actionDigest === ask.actionDigest);
    if (!pending) throw new Error("This question is no longer pending");
    const draft = this.approvalDraft(pending, decision);
    return this.answer(pending, await this.#authorizedSign(draft, "awp-approval+jws"));
  }

  async stop(): Promise<void> {
    if (this.#closed) throw new Error("The shopping session is closed.");
    if (this.#halted) throw new Error(SAVE_FAILED);
    const storage = this.#storage;
    if (!storage) {
      await this.#step(
        "Stop the agent",
        async () => {
          const sequence = (this.#world.shopperState.load().principalControl?.sequence ?? 0) + 1;
          if (!this.#principal) throw new Error("No session signing key");
          await this.#applyStop(
            await sign(
              this.#principal,
              encodePayload(controlInstruction("stop", sequence, this.#now())),
              "awp-principal-instruction+jws",
            ),
          );
        },
        true,
      );
      return;
    }
    let kid: string | undefined;
    for (;;) {
      const current = await storage.loadControl();
      if (current.halted) throw new Error(SAVE_FAILED);
      const saved = readSnapshot(current);
      if (!saved || (kid && kid !== saved.principal.kid))
        throw new Error("The shopping session changed.");
      kid = saved.principal.kid;
      const principal = await sessionPrincipal(saved.principal);
      const jws = await sign(
        principal,
        encodePayload(controlInstruction("stop", current.generation + 1, this.#now())),
        "awp-principal-instruction+jws",
      );
      try {
        await storage.queueStop(jws, current.generation);
        break;
      } catch (error) {
        if (!(error instanceof GenerationConflict)) throw error;
      }
    }
    this.#peers?.publish("stop");
    await this.#serial(() => this.#refresh());
  }

  async resume(): Promise<void> {
    this.#assertReady(true);
    const sequence = this.#storage
      ? this.#generation + 1
      : (this.#world.shopperState.load().principalControl?.sequence ?? 0) + 1;
    const jws = await this.#authorizedSign(
      controlInstruction("resume", sequence, this.#now()),
      "awp-principal-instruction+jws",
    );
    await this.#step(
      "Resume the agent",
      async () => {
        const result = await this.#world.shopper.resume(jws);
        if (result.disposition !== "local") throw new Error("The resume instruction was refused.");
      },
      true,
    );
  }

  pending(): PrincipalAsk[] {
    if (this.#options) return structuredClone(this.#published);
    return this.#readPending(this.#recorder.events(), {});
  }

  #readPending(
    events: TraceCheckpoint["events"],
    previous: EngineSnapshot["questions"],
  ): PrincipalAsk[] {
    const { shopper } = this.#world;
    const words = (digest: string) => {
      const event = events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.kind === "ask-principal" &&
          event.actionDigest === digest,
      );
      if (event?.chat && event.rule)
        return { chatText: event.chat.text, ruleText: event.rule.text };
      const remembered = previous[digest];
      if (
        remembered &&
        typeof remembered.chatText === "string" &&
        (remembered.ruleText === undefined || typeof remembered.ruleText === "string")
      )
        return remembered;
      // A question with no rule (a trust or evidence ask) shows the gate's chat text alone.
      if (!event?.chat) throw new Error("The engine did not record the pending question");
      return { chatText: event.chat.text };
    };
    return [
      ...shopper.pendingApprovals().map(
        (approval): PrincipalAsk => ({
          ...approval,
          kind: "approval",
          ...words(approval.actionDigest),
        }),
      ),
      ...Object.entries(shopper.pendingTrustRequests()).map(
        ([requestId, hold]): PrincipalAsk => ({
          kind: "trust",
          requestId,
          actionDigest: hold.digest,
          conversation: hold.message.conversation,
          expiresAt: hold.expiresAt,
          intent: { party: hold.party, purpose: hold.purpose, message: hold.message.kind },
          ...words(hold.digest),
        }),
      ),
    ];
  }

  approvalDraft(ask: PrincipalAsk, decision: OwnerApproval["decision"]): OwnerApproval {
    if (this.#options) this.#assertReady();
    const issuedAt = this.#now();
    const expiry = Math.min(
      issuedAt.getTime() + APPROVAL_DURATION,
      ask.kind === "trust" ? Date.parse(ask.expiresAt) : Infinity,
    );
    const payment =
      ask.kind === "approval"
        ? this.#world.shopper.paymentApprovalBinding(ask.actionDigest)
        : undefined;
    return {
      type: "OwnerApproval",
      id: newUrn(),
      issuer: SAM,
      actor: ERRAND,
      actionDigest: ask.actionDigest,
      conversation: ask.conversation,
      decision,
      issuedAt: issuedAt.toISOString(),
      validUntil: new Date(expiry).toISOString(),
      ...(payment ? { payment } : {}),
    };
  }

  answer(ask: PrincipalAsk, jws: string): Promise<StepResult> {
    return this.#step("Answer the engine’s question", async () => {
      const { shopper } = this.#world;
      const result =
        ask.kind === "trust"
          ? await shopper.submitTrustDecision(ask.requestId, jws)
          : await shopper.submitApproval(jws);
      const deliveries = await this.#deliver(shopper, result);
      if (this.#purchase && this.#matchesPurchase(ask)) {
        if (this.#purchase.payment) {
          if (result.outbound.length) await this.#settle(deliveries);
          if (result.outbound.length || !this.#waiting()) this.#purchase = undefined;
        } else if (!this.#waiting()) {
          if (result.admitted) await this.#invoiceAndPay();
          else this.#purchase = undefined;
        }
      }
      return result;
    });
  }

  mandateDraft(change: MandateChange): OwnerMandate {
    if (this.#options) this.#assertReady();
    this.#draft = changeMandate(this.#mandate, change);
    return structuredClone(this.#draft);
  }

  setMandate(jws: string): Promise<void> {
    const draft = this.#draft;
    return this.#step("Change the spending mandate", async () => {
      if (!draft || draft.version !== this.#mandate.version + 1)
        throw new Error("There is no current mandate draft to sign");
      if (jws.split(".")[1] !== base64url.encode(encodePayload(draft)))
        throw new TypeError("The signature must cover the exact mandate draft");
      const result = await this.#world.shopper.reloadMandate(jws);
      if (!result.ok) throw new Error(result.reason);
      this.#currentMandate = result.mandate;
      this.#installedMandate = jws;
    });
  }

  trace(): Promise<TraceFile> {
    return this.#serial(async () => {
      if (this.#halted) throw new Error(SAVE_FAILED);
      if (!this.#options) await this.#recorder.complete();
      const events = this.#recorder.events();
      const recent = this.#options ? this.#archive.events : events.slice(-TRACE_LIMIT);
      const dropped = this.#options ? this.#archive.dropped : events.length - recent.length;
      const steps = this.#options
        ? this.#archive.steps
        : Object.fromEntries(
            this.#steps
              .map((title, i) => [i + 1, title] as const)
              .filter(([step]) => step >= (recent[0]?.step ?? 0)),
          );
      return structuredClone({
        schema: "agent-trace/0.1",
        useCase: "shopping-agent",
        path: "main",
        scenario: { id: "errand-session", title: "Errand shopping session", steps },
        configuration: BASELINE,
        parties: traceParties(),
        agents: traceAgents(),
        standIns: [
          { what: "direct-http carriage", replacedBy: "In-page JSON carriage (DirectBus)" },
          { what: "Stores and sources", replacedBy: "Fictional parties with session keys" },
          {
            what: "Identity verification",
            replacedBy: "Simulated face check in the wider Errand demo",
          },
          { what: "Payment settlement", replacedBy: "Fictional payment provider ledger" },
        ],
        generated: {
          commit: this.#commit,
          core: "scripted",
          notice: dropped === 0 ? NOTICE : `${NOTICE} ${dropped} earlier events were omitted.`,
        },
        events: recent,
      } satisfies TraceFile);
    });
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    const result = this.#queue.then(run);
    this.#queue = result.catch(() => undefined);
    return result;
  }

  #step<T>(title: string, run: () => Promise<T>, whileStopped = false): Promise<T> {
    return this.#serial(async () => {
      if (!this.#options) {
        this.#recorder.step(this.#steps.push(title));
        return run();
      }
      this.#assertReady(whileStopped);
      this.#busy = true;
      try {
        if (this.#storage) {
          try {
            await this.#storage.begin(this.#generation);
          } catch (error) {
            return await this.#writeError(error);
          }
        }
        const step = this.#archive.step + 1;
        this.#recorder.step(step);
        let result: T;
        try {
          result = await run();
        } catch (error) {
          if (this.#storage) await this.#refresh(true, false);
          throw error;
        }
        let current: boolean;
        try {
          current = await this.#checkpoint(step, title);
        } catch (error) {
          return await this.#writeError(error);
        }
        // A superseded step still committed. Refresh so subscribers see the new control first.
        if (!current) await this.#refresh(true, false);
        if (this.#closed) throw new Error("The shopping session is closed.");
        this.#busy = false;
        if (current) this.#publish();
        return result;
      } finally {
        this.#busy = false;
      }
    });
  }

  #assertReady(whileStopped = false): void {
    if (this.#closed) throw new Error("The shopping session is closed.");
    if (this.#halted) throw new Error(SAVE_FAILED);
    if (this.readOnly) throw new Error(READ_ONLY);
    if (this.#stopped && !whileStopped) throw new Error(STOPPED);
    if (this.#busy) throw new Error("The shopping session is busy.");
  }

  #publish(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (error) {
        globalThis.reportError?.(error);
      }
    }
  }

  async #authorizedSign(value: object, kind: Parameters<typeof sign>[2]): Promise<string> {
    const principal = this.#principal;
    const bytes = encodePayload(value);
    if (!principal || !this.#options) throw new Error("No session signing key");
    if (this.#options.authorize) {
      let verified: boolean;
      try {
        const challenge = await signingChallenge(bytes);
        const result = await this.#options.authorize(bytes.slice(), kind, challenge);
        verified =
          typeof result === "object" &&
          result !== null &&
          result.status === "verified" &&
          result.challenge === challenge;
      } catch (error) {
        throw new AuthorizationError("Passkey declined or could not be verified.", {
          cause: error,
        });
      }
      if (!verified) throw new AuthorizationError("Passkey declined or could not be verified.");
    } else if (!this.#options.demoMode) {
      throw new AuthorizationError("This change requires a passkey check.");
    }
    if (principal !== this.#principal || this.#halted || this.#closed)
      throw new Error("The shopping session changed.");
    return sign(principal, bytes, kind);
  }

  #discard(): void {
    this.#ready = false;
    this.#active = undefined;
    this.#principal = undefined;
    this.#currentMandate = undefined;
    this.#installedMandate = undefined;
    this.#draft = undefined;
    this.#purchase = undefined;
    this.#published = [];
    this.#questionWords = {};
    this.#archive = EMPTY_TRACE;
    this.#recorder = new TraceRecorder();
  }

  #observe(saved: StoredEngine): void {
    this.#generation = saved.generation;
    this.#halted ||= saved.halted;
    this.#stopped = this.#halted || saved.stopped || saved.stops.length > 0;
    if (saved.halted) this.#notices.add(SAVE_FAILED);
  }

  async #refresh(force = false, reportInterrupted = true, opening = false): Promise<void> {
    if (this.#closed || !this.#storage) return;
    for (;;) {
      let saved: StoredEngine;
      try {
        if (force && this.#writer) {
          saved = await this.#storage.load();
        } else {
          saved = await this.#storage.loadControl();
          if (!force && saved.generation === this.#generation) return;
          if (this.#writer) saved = await this.#storage.load();
        }
      } catch {
        await this.#halt();
        return;
      }
      if (!force && saved.generation === this.#generation) return;
      const reset =
        !opening &&
        saved.generation > 0 &&
        saved.snapshot === undefined &&
        !saved.invalid &&
        !saved.stopped &&
        !saved.halted;
      this.#discard();
      this.#observe(saved);
      if (reset) {
        this.#closed = true;
        this.#peers?.close?.();
        this.#notices.add("This session was cleared in another tab.");
      }
      if (reset || !this.#writer || this.#halted) {
        this.#publish();
        return;
      }
      try {
        await this.#restore(saved, reportInterrupted);
        this.#publish();
        return;
      } catch (error) {
        if (error instanceof GenerationConflict) continue;
        await this.#halt();
        return;
      }
    }
  }

  async #install(signer: PrincipalSigner, saved?: EngineSnapshot): Promise<void> {
    const world = await createWorld(signer, this.#recorder, this.#now, saved);
    this.#active = world;
    this.#currentMandate = world.initialMandate;
    this.#installedMandate = world.shopperMandateJws;
    if (saved?.purchase) {
      const { productId, ...purchase } = saved.purchase;
      this.#purchase = { product: productById(productId), ...purchase };
    }
  }

  async #restore(saved?: StoredEngine, reportInterrupted = true): Promise<void> {
    let snapshot: EngineSnapshot | undefined;
    try {
      snapshot = saved && readSnapshot(saved);
      this.#principal = await sessionPrincipal(snapshot?.principal);
      await this.#install(this.#signer(this.#principal), snapshot);
      this.#questionWords = snapshot?.questions ?? {};
      this.#readPending([], this.#questionWords);
    } catch (error) {
      this.#discard();
      if (!saved || (!saved.invalid && saved.snapshot === undefined)) throw error;
      this.#notices.add(DISCARDED);
      if (!this.#storage) throw error;
      const stopPending = saved.stops.length > 0;
      this.#generation = await this.#storage.clear(this.#generation, {
        halted: stopPending,
        stopped: saved.stopped || stopPending,
      });
      if (stopPending) {
        this.#halted = true;
        this.#stopped = true;
        this.#notices.add(SAVE_FAILED);
        this.#peers?.publish("save-failed");
        return;
      }
      snapshot = undefined;
      this.#principal = await sessionPrincipal();
      await this.#install(this.#signer(this.#principal));
    }
    if (reportInterrupted && saved?.interrupted) this.#notices.add(INTERRUPTED);
    this.#archive = snapshot?.trace ?? EMPTY_TRACE;
    const step = this.#archive.step + 1;
    this.#recorder.step(step);
    if (snapshot) for (const jws of saved?.stops ?? []) await this.#applyStop(jws);
    if (saved?.stopped && !this.#world.shopperState.load().principalControl?.stopped) {
      if (!this.#principal) throw new Error("No session signing key");
      await this.#applyStop(
        await sign(
          this.#principal,
          encodePayload(controlInstruction("stop", this.#generation + 1, this.#now())),
          "awp-principal-instruction+jws",
        ),
      );
    }
    await this.#recover();
    if (
      !(await this.#checkpoint(
        step,
        snapshot ? "Recover the shopping session" : "Open the shopping session",
      ))
    )
      throw new GenerationConflict();
  }

  #signer(principal: DeviceKey): PrincipalSigner {
    return { publicKey: principal.publicJwk, sign: (bytes, kind) => sign(principal, bytes, kind) };
  }

  async #applyStop(jws: string): Promise<void> {
    const result = await this.#world.shopper.stop(jws);
    if (result.disposition !== "local") throw new Error("The stop instruction was refused.");
    this.#purchase = undefined;
  }

  async #recover(): Promise<void> {
    for (const runtime of this.#world.runtimes)
      await this.#deliver(runtime, await runtime.recover());
  }

  async #checkpoint(step: number, title: string): Promise<boolean> {
    const newEvents = await this.#recorder.drain();
    const offset = this.#archive.dropped + this.#archive.events.length;
    const events = [
      ...this.#archive.events,
      ...newEvents.map((event) => ({
        ...event,
        seq: event.seq + offset,
      })),
    ];
    const dropped = Math.max(0, events.length - TRACE_LIMIT);
    const recent = events.slice(dropped);
    const withEvents = new Set(recent.map(({ step }) => step));
    const trace: TraceCheckpoint = {
      events: recent,
      dropped: this.#archive.dropped + dropped,
      step,
      steps: Object.fromEntries(
        Object.entries({ ...this.#archive.steps, [step]: title }).filter(([number]) =>
          withEvents.has(Number(number)),
        ),
      ),
    };
    const pending = this.#readPending(newEvents, this.#questionWords);
    const questions = Object.fromEntries(
      pending.map(({ actionDigest, ruleText, chatText }) => [
        actionDigest,
        { chatText, ...(ruleText === undefined ? {} : { ruleText }) },
      ]),
    );
    const stopped = this.#world.shopperState.load().principalControl?.stopped === true;
    if (this.#storage) {
      const { checkpoints, paymentLedger } = this.#world;
      const principal = this.#principal;
      const installedMandate = this.#installedMandate;
      if (!principal || !installedMandate) throw new Error("Incomplete engine session");
      const runtimes = Object.fromEntries(
        await Promise.all(
          [...checkpoints].map(
            async ([id, { runtime, cursor, actorKey, sourceKey, mandateJws }]) => {
              const head = cursor.ledger.head();
              const stateHead = cursor.state.load().ledgerAuditHead;
              if (head.seq !== stateHead?.seq || head.hash !== stateHead.hash)
                await runtime.checkpoint();
              return [
                id,
                cursor.delta(
                  { actorKey, ...(sourceKey ? { ownerKey: sourceKey } : {}) },
                  id === SAM ? installedMandate : mandateJws,
                ),
              ];
            },
          ),
        ),
      );
      const purchase = pending.length ? this.#purchase : undefined;
      this.#generation = await this.#storage.commit(
        {
          principal,
          stopped,
          runtimes,
          trace,
          payments: paymentLedger.entries,
          questions,
          ...(purchase
            ? {
                purchase: {
                  productId: purchase.product.id,
                  checkout: purchase.checkout,
                  invoice: purchase.invoice,
                  ...(purchase.payment ? { payment: purchase.payment } : {}),
                },
              }
            : {}),
        } satisfies EngineCheckpoint,
        this.#generation,
      );
      if ((await this.#storage.loadControl()).generation !== this.#generation) return false;
      for (const { cursor } of checkpoints.values()) cursor.committed();
    }
    this.#stopped = stopped;
    this.#archive = trace;
    this.#published = pending;
    this.#questionWords = questions;
    this.#ready = true;
    return true;
  }

  async #writeError(error: unknown): Promise<never> {
    if (error instanceof GenerationConflict) {
      await this.#refresh(true, false);
      if (this.#halted) throw new Error(SAVE_FAILED);
      throw new Error(this.#stopped ? STOPPED : "The shopping session changed in another tab.");
    }
    await this.#halt();
    throw new Error(SAVE_FAILED, { cause: error });
  }

  async #halt(): Promise<void> {
    this.#halted = true;
    this.#stopped = true;
    this.#notices.add(SAVE_FAILED);
    const kid = this.#principal?.kid;
    this.#discard();
    const storage = this.#storage;
    if (!storage || !this.#writer) return;
    try {
      try {
        this.#generation = await storage.halt(this.#generation);
      } catch (error) {
        if (!(error instanceof GenerationConflict) || !kid) throw error;
        const latest = await storage.loadControl();
        if (readSnapshot(latest)?.principal.kid !== kid) return;
        this.#generation = await storage.halt(latest.generation);
      }
      this.#peers?.publish("save-failed");
    } catch {
      // Keep the in-memory halt even when the storage failure also prevents this write.
    }
  }

  async #deliver(sender: AgentRuntime, result: StepResult): Promise<readonly StepResult[]> {
    const bus = new DirectBus().register(...this.#world.runtimes).send(sender, result);
    const { bounded } = await bus.run();
    if (bounded) throw new Error("The shopping exchange exceeded the direct bus step bound");
    return bus.results;
  }

  #waiting(): boolean {
    const { shopper } = this.#world;
    return (
      shopper.pendingApprovals().length > 0 ||
      Object.keys(shopper.pendingTrustRequests()).length > 0
    );
  }

  #matchesPurchase(ask: PrincipalAsk): boolean {
    return (
      ask.conversation === this.#purchase?.checkout || ask.conversation === this.#purchase?.payment
    );
  }

  async #search(query: string) {
    const taskId = newUrn();
    const result = await this.#world.shopper.runTask({
      taskId,
      kind: "catalogue",
      plan: {
        adapter: CATALOGUE,
        key: taskId,
        params: {},
        activityType: CATALOGUE,
        intent: {
          action: "use",
          operation: CATALOGUE,
          target: CATALOGUE,
          conversation: taskId,
          purpose: PURPOSE,
          recipient: SAM,
          parameters: {},
        },
      },
    });
    const observed = result.effect?.observed;
    const ids =
      observed && typeof observed === "object" && !Array.isArray(observed)
        ? observed.products
        : undefined;
    if (!Array.isArray(ids)) return [];
    const words = query.trim().toLowerCase().split(/\s+/);
    return PRODUCTS.filter(
      ({ category, name, id }) =>
        ids.includes(id) &&
        words.every((word) => `${name} ${category}`.toLowerCase().includes(word)),
    ).map(({ id, name, store, price, variants }) => ({
      id,
      name,
      store,
      price: { ...price },
      variants: [...variants],
    }));
  }

  async #buy(productId: string): Promise<void> {
    if (this.#waiting()) throw new Error("The shopping session is waiting for the principal");
    const product = productById(productId);
    const { runtime: merchant } = this.#world.party(product.store);
    const checkout = newUrn();
    const at = this.#now();
    const invoice = await merchant.mintIdentifier();
    this.#purchase = { product, checkout, invoice };
    const result = await merchant.startNegotiation({
      peer: actorPeer(this.#world.shopper),
      operation: operation(CHECKOUT),
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: checkout,
      terms: {
        service: product.name,
        invoice,
        compensation: {
          amount: ((product.price.minor + feesFor(storeById(product.store)).minor) / 100).toFixed(
            2,
          ),
          currency: product.price.currency,
          payee: product.store,
        },
        validFrom: at.toISOString(),
        validUntil: new Date(at.getTime() + HOUR).toISOString(),
        purpose: PURPOSE,
      },
    });
    await this.#deliver(merchant, result);
    if (!this.#waiting()) await this.#invoiceAndPay();
  }

  async #invoiceAndPay(): Promise<void> {
    const purchase = this.#purchase;
    if (!purchase) return;
    const { product, checkout } = purchase;
    const { shopper, settlement } = this.#world;
    const { runtime: merchant, sourceKey: merchantKey } = this.#world.party(product.store);
    const { runtime: provider, sourceKey: providerKey } = this.#world.party(PROVIDER);
    const agreement = merchant.agreements().find((item) => item.conversation === checkout);
    const held = agreement && merchant.heldPaymentAgreement(agreement.termsDigest);
    if (!held || !merchantKey || !providerKey) {
      this.#purchase = undefined;
      return;
    }
    const store = this.#world.stores.find(({ id }) => id === product.store);
    if (!store) throw new Error("The merchant has no payment account");
    const asOf = this.#now().toISOString();
    const validUntil = new Date(Date.parse(asOf) + APPROVAL_DURATION).toISOString();
    const objects = await settlement.request(
      {
        agreement: held,
        invoice: purchase.invoice,
        account: store.account,
        dueDate: validUntil,
      },
      { party: store.id },
    );
    const invoice = settlement.lift(objects);
    if (!invoice.amount || !invoice.currency) throw new Error("The invoice has no amount");
    const document = objects.objects[0]?.shown;
    const evidence = await sourceClaim(merchantKey, {
      id: newUrn(),
      issuer: store.id,
      subject: SAM,
      claimType: "invoice",
      method: "recorded-by-authority",
      asOf,
      payment: document,
    });
    const sent = await merchant.invokeUnderAgreement({
      conversation: checkout,
      operation: operation(INVOICE),
      input: { invoice: invoice.id },
      purpose: PURPOSE,
      evidence: [evidence],
    });
    const deliveries = await this.#deliver(merchant, sent);
    if (!deliveries.some((item) => item.admitted && item.kind === "invoke")) {
      this.#purchase = undefined;
      return;
    }
    const accountId = newUrn();
    const account = await sourceClaim(providerKey, {
      id: accountId,
      issuer: PROVIDER,
      subject: store.id,
      claimType: "payee-account",
      method: "recorded-by-authority",
      asOf,
      validUntil,
      payee: store.id,
      account: store.account,
      terms: {
        policy: {
          id: newUrn(),
          permissions: ["use", "distribute"].map((action) => ({
            type: "permission",
            action,
            target: accountId,
            constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: PURPOSE }],
          })),
        },
      },
    });
    await shopper.admitStatements([{ jws: account.value }], {
      task: PURPOSE,
      taskId: PURPOSE,
      purpose: PURPOSE,
    });
    const parameters: Input = {
      payee: store.id,
      account: store.account,
      amount: Number(invoice.amount),
      currency: invoice.currency,
      reference: invoice.id,
      agreement: agreement.termsDigest,
      instalment: 1,
      validUntil,
    };
    purchase.payment = newUrn();
    const order = await shopper.startInvocation({
      peer: actorPeer(provider),
      operation: operation(PAYMENT),
      input: parameters,
      basis: { kind: "represented" },
      purpose: PURPOSE,
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: purchase.payment,
    });
    await this.#settle(await this.#deliver(shopper, order));
    if (!this.#waiting()) this.#purchase = undefined;
  }

  async #settle(deliveries: readonly StepResult[]): Promise<void> {
    const order = deliveries.find((item) => item.admitted && item.kind === "invoke");
    if (!order?.messageId || !order.conversation) return;
    const reply = await this.#world.settleOrder(order.messageId, order.conversation);
    if (reply) await this.#deliver(this.#world.party(PROVIDER).runtime, reply);
  }
}
