// AUTHORED-BY Codex GPT-6.1 Sol
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06f-c)
// AUTHORED-BY Codex GPT-6.1 Sol (sst-ans.252)
import { type DeviceKey, minorUnitDigits, toMajor, toMinor } from "@jeswr/agent-consent";
import {
  type AgentRuntime,
  applicationTermsFor,
  BALANCE_OP,
  BASELINE,
  DECISION_CLAIM,
  DISCLOSURE_TARGET,
  DirectBus,
  digestOf,
  HARBOUR,
  INDEX,
  MODEL_MONTHLY,
  type OperationHandler,
  type OwnerApproval,
  type OwnerMandate,
  PREQUAL_OP,
  PRODUCT_QUERY,
  PRODUCT_SEARCH_OP,
  PROFILE_PURPOSE,
  type PrincipalInstruction,
  PUBLIC_READ,
  type StepResult,
  type TraceFile,
  TraceRecorder,
} from "@jeswr/agent-reference/host";
import { base64url, compactVerify, decodeJwt, importJWK } from "jose";
import { type PasskeyEnv, verifyUser } from "../../ui/passkey.js";
import { type AppMode, sessionMode } from "../mode.js";
import {
  type CounterOperation,
  type CounterStatus,
  isLedgerCommitment,
  POD_ROLLBACK,
  POD_UNVERIFIED,
  type SealedCounterCheckpoint,
} from "../pod-counter.js";
import { PRINCIPAL } from "../presentation.js";
import {
  browserPeers,
  CHAT_HANDOVER_FAILED,
  type EngineStorage,
  GenerationConflict,
  IN_MEMORY,
  indexedDbEngineStorage,
  type SessionPeers,
  type StoredEngine,
  type TakeoverRequest,
  withChatSaveDeadline,
} from "../storage.js";
import {
  changeMandate,
  type MandateChange,
  PAYMENT,
  PURPOSE,
  readMeters,
  spendingRule,
  TEST_SHOP_APPROVAL,
  testShopApproval,
} from "./mandate.js";
import type { networkedWorld, PreparedShopPurchase } from "./networked-world.js";
import {
  AuthorizationError,
  type Authorize,
  DISCARDED,
  type EngineCheckpoint,
  type EngineOpenOptions,
  type EngineSnapshot,
  ledgerCommitment,
  PAYMENT_ABANDON_TYP,
  type PausedPurchase,
  paymentTransfers,
  RECENT_RECEIPTS,
  type RuntimeCursor,
  readPodCheckpoint,
  readSnapshot,
  SAVE_FAILED,
  type SettledPurchase,
  STORE_KEYS_TYP,
  savedEngineStop,
  savedLedgerStop,
  sealPodCheckpoint,
  sessionPrincipal,
  sign,
  signingChallenge,
  snapshotLedgerCommitment,
  storeKeysPayload,
  TRACE_LIMIT,
  type TraceCheckpoint,
  UnsignedLedgerError,
} from "./persist.js";
import { productView, selectVariant } from "./product-view.js";
import type { TestWalletView } from "./real-wallet.js";
import { ruleViews } from "./rule-views.js";
import type {
  DisclosureField,
  GateStop,
  LenderProduct,
  MortgageProgress,
  ProductQuery,
  PurchaseProgress,
  ShoppingTools,
  World,
} from "./tools.js";
import { compactTrace, stepsForExport, traceForExport } from "./trace.js";
import {
  actorPeer,
  CATALOGUE,
  CHECKOUT,
  createWorld,
  ERRAND,
  encodePayload,
  feesFor,
  fictionalWorld,
  HOUR,
  hasSessionKeys,
  INVOICE,
  lenders,
  type MerchantSessionKeys,
  MORTGAGE,
  newUrn,
  operation,
  PaymentHistoryError,
  PROTECTION,
  PROTECTION_PLAN,
  PROVIDER,
  type PrincipalSigner,
  productById,
  productDetails,
  SAM,
  sourceClaim,
  storeById,
  traceAgents,
  traceParties,
} from "./world.js";

interface HeldRealPayment {
  readonly reference: string;
  readonly orderId: string;
  readonly binding: string;
  readonly minor: number;
  readonly agreement: string;
  readonly validBefore?: string;
  readonly consent?: SettledPurchase["consent"];
}

type PaymentAbandonEvidence =
  | { transaction: string; blockHash: string; blockNumber: string }
  | { unverified: true; validBefore: string };

type FictionalRuntime = Awaited<ReturnType<typeof createWorld>>;
type ApprovalIntent = ReturnType<AgentRuntime["pendingApprovals"]>[number]["intent"];
type Input = Parameters<NonNullable<OperationHandler["intentForInvoke"]>>[1];

type AnswerResult = StepResult & {
  readonly mortgage?: MortgageProgress;
  readonly purchase?: PurchaseProgress;
  readonly signedDecision?: OwnerApproval["decision"];
};

interface Question {
  readonly actionDigest: string;
  readonly conversation: string;
  readonly ruleText?: string;
  readonly chatText: string;
  readonly expiresAt: string;
}

export type PrincipalAsk =
  | (Question & {
      readonly kind: "approval";
      readonly intent: ApprovalIntent;
      readonly disclosure?: {
        readonly offered: readonly DisclosureField[];
        readonly withheld: readonly string[];
      };
    })
  | (Question & {
      readonly kind: "face-check";
      readonly intent: ApprovalIntent;
      readonly simulated: true;
      readonly expiresAt: string;
    })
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
  readonly demoMode?: boolean;
  readonly passkeyEnv?: () => PasskeyEnv;
  readonly authorize?: EngineOpenOptions["authorize"];
}

export interface MandateDrafts {
  readonly mandate: OwnerMandate;
  readonly representation: ReturnType<FictionalRuntime["representationDraft"]>;
  readonly replacement?: { readonly ask: PrincipalAsk; readonly denial: OwnerApproval };
}

const NOTICE =
  "A live session with a real clock and session keys. It cannot be reproduced and is not conformance evidence.";
const APPROVAL_DURATION = 5 * 60_000;
const INTERRUPTED = "A task was interrupted when the page reloaded.";
const READ_ONLY = "The shopping session is open in another tab.";
const RESTORE_FAILED = "The saved session could not be loaded. Reload to try again.";
const STOP_WRITE_BACKOFF = [25, 50, 100];
const EMPTY_TRACE: TraceCheckpoint = { events: [], dropped: 0, step: 0, steps: {} };
const merchantSessions = new WeakMap<EngineStorage, { kid: string; keys: MerchantSessionKeys }>();

const { mortgageApplication, productSearch } = PROFILE_PURPOSE;
const rejected = (reason: string): StepResult => ({
  disposition: "rejected",
  reason,
  outbound: [],
  decisions: [],
});
const blocked = (reason: string): MortgageProgress => ({ status: "blocked", reason });
const awaitingAgreement = (steps: readonly StepResult[]) =>
  steps.some(({ disposition }) => disposition === "pending-agreement");
const stopped = () =>
  Object.assign(new Error("stopped-by-principal"), { reason: "stopped-by-principal" });
class PodSpendRefusal extends Error {}

class MandateChanged extends Error {
  constructor() {
    super("The spending mandate changed before the purchase completed.");
  }
}
class ExchangeFailed extends Error {
  constructor(readonly reason: string) {
    super(reason);
  }
}

interface Application {
  readonly lender: (typeof lenders)[number];
  readonly conversation: string;
  readonly excluded: ReadonlySet<string>;
  bank?: string;
}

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

  readonly #mode: AppMode;
  #counterStatus?: CounterStatus;
  #counterPoint?: SealedCounterCheckpoint;
  #counterSeal?: string;
  /** Set when this browser had no saved session and found an existing pod record. */
  #freshBehind = false;
  /** A retired-session checkpoint awaiting the restore that adopts it. */
  #retiredPoint?: SealedCounterCheckpoint;
  #pendingSpend?: string;
  #realMarket?: ReturnType<typeof networkedWorld>;
  /** Clears this browser's test wallet and payments; set in test mode, with or without a rail. */
  #discardSavedPayments?: () => Promise<void>;
  #realHolds = new Map<string, HeldRealPayment>();
  #abandonablePayments = new Map<string, PaymentAbandonEvidence>();
  #realPaymentsRestored = false;
  #wallet?: TestWalletView;
  #walletEpoch = 0;
  #realPaymentNotice?: string;
  #refreshAfterRelease = false;
  #testSpend = 0;
  #testUnverifiedSpend = 0;
  #active?: FictionalRuntime;
  #market: World;
  #storage?: EngineStorage;
  #peers?: SessionPeers;
  #options?: EngineOpenOptions;
  #generation = 0;
  #ownerGeneration?: number;
  #kid?: string;
  #principalRecords: string[] = [];
  #usedChallenges = new Set<string>();
  #writer = false;
  #tabHidden = false;
  #verificationOpen = false;
  #hasPendingCall?: (suspendedVerifications: number) => boolean;
  #queued = 0;
  #authorizing = 0;
  #yielding = false;
  #handoverSignal?: AbortSignal;
  #requestedYield?: TakeoverRequest;
  #flushBeforeYield?: (signal: AbortSignal) => Promise<boolean>;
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
  #savedTraceThrough = 0;
  #savedStepThrough = 0;
  #installedMandate?: string;
  #installedRepresentation?: string;
  #external?: EngineHostOptions;
  #control?: Promise<StepResult>;
  #epoch = 0;
  #stepEpoch = 0;
  #mandateRevision = 0;
  #stepMandateRevision = 0;
  #buying = false;
  #application?: Application;

  get #world(): FictionalRuntime {
    if (!this.#active) throw new Error(this.#halted ? SAVE_FAILED : READ_ONLY);
    return this.#active;
  }
  #now: () => Date;
  #commit: string;
  #recorder: TraceRecorder;
  #steps: string[] = [];
  #usedLive = false;
  #queue: Promise<unknown> = Promise.resolve();
  #currentMandate?: OwnerMandate;
  get #mandate(): OwnerMandate {
    if (!this.#currentMandate) throw new Error(READ_ONLY);
    return this.#currentMandate;
  }
  #draft?: MandateDrafts;
  #receipts: readonly SettledPurchase[] = [];
  #newReceipts: SettledPurchase[] = [];
  #purchase?: {
    readonly product: ReturnType<typeof productById>;
    readonly variant?: string;
    readonly checkout: string;
    readonly invoice: string;
    readonly chatId?: string;
    storeKeys?: PausedPurchase["storeKeys"];
    payment?: string;
  };

  private constructor(now: () => Date, commit: string, mode: AppMode) {
    this.#mode = mode;
    this.#recorder = new TraceRecorder();
    this.#now = now;
    this.#commit = commit;
    const fictionalLending = {
      compareLenders: () => this.#compare(),
      applyForDecision: (id: string) => this.#apply(id),
    };
    this.#market = fictionalWorld({
      buyProduct: (id, variant, chatId) => this.#buy(id, variant, chatId),
      mortgage: fictionalLending,
    });
    const mortgage = () => {
      if (import.meta.env.MODE !== "real") return fictionalLending;
      const tools = this.#market.mortgage;
      if (!tools) throw new Error("Mortgage and lender tools are unavailable in test mode.");
      return tools;
    };
    const tools: ShoppingTools = {
      searchProducts: (query, instruction) =>
        this.#tool("Search products", () => this.#search(query), true, instruction),
      buyProduct: (productId, variant, chatId, instruction) =>
        this.#tool(
          "Buy a product",
          () => {
            const dispatch = () => this.#market.buyProduct(productId, variant, chatId);
            return import.meta.env.MODE === "real" && this.testReal && !this.#realMarket
              ? this.#withSpendIntent(
                  { productId, ...(variant === undefined ? {} : { variant }) },
                  dispatch,
                  ({ status }) => status,
                )
              : dispatch();
          },
          true,
          instruction,
          true,
        ),
      explainRules: (instruction) =>
        this.#tool(
          "Explain spending rules",
          async () => {
            this.#world.shopper.showMandate();
            return this.meters();
          },
          false,
          instruction,
        ),
      compareLenders: (instruction) =>
        this.#tool("Compare lenders", () => mortgage().compareLenders(), true, instruction),
      applyForDecision: (id, instruction) =>
        this.#tool(
          "Apply for a decision in principle",
          () => mortgage().applyForDecision(id),
          true,
          instruction,
        ),
    };
    // Preserve enumeration for callers using the original shopping-only tools listing.
    Object.defineProperties(tools, {
      compareLenders: { enumerable: false },
      applyForDecision: { enumerable: false },
    });
    this.tools = Object.freeze(tools);
  }

  static async create(options: EngineHostOptions): Promise<EngineHost> {
    const host = new EngineHost(
      options.now ?? (() => new Date()),
      options.commit,
      sessionMode(options),
    );
    host.#external = options;
    await host.#install(options);
    await host.#step("Open the shopping session", () => host.#recover());
    return host;
  }

  static async open(options: EngineOpenOptions): Promise<EngineHost> {
    const mode = sessionMode(options);
    const host = new EngineHost(options.now ?? (() => new Date()), options.commit, mode);
    host.#options = options;
    if (import.meta.env.MODE === "real" && mode === "test-real") {
      const { networkedWorld } = await import("./networked-world.js");
      const rpcUrl = import.meta.env.VITE_ERRAND_RPC_URL;
      const market = networkedWorld({
        origin: import.meta.env.VITE_ERRAND_SHOP_ORIGIN,
        rpcUrl,
        pinnedPayTo: import.meta.env.VITE_ERRAND_SHOP_PAYTO,
        pinnedReceiptKid: import.meta.env.VITE_ERRAND_SHOP_RECEIPT_KID,
        minimumConfirmations: Number(import.meta.env.VITE_ERRAND_MIN_CONFIRMATIONS ?? "1"),
        transaction: options.testRealTransaction,
        checkout: (purchase) => host.#beginRealPurchase(purchase),
      });
      host.#market = market;
      host.#discardSavedPayments = () => market.discardSaved();
      if (rpcUrl) host.#realMarket = market;
    }
    host.#storage = options.storage ?? indexedDbEngineStorage(mode);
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
    host.#peers = options.peers ?? browserPeers(mode);
    try {
      const restoreOwner = (grant: "initial" | "queued") =>
        host.#serial(async () => {
          if (host.#closed) return;
          try {
            host.#ownerGeneration = await host.#storage?.acquireOwnership();
            host.#writer = true;
            await host.#refresh(true, true, grant);
            if (import.meta.env.MODE === "real" && host.#realMarket && !host.stopped)
              host.#refreshWallet();
          } catch (error) {
            if (grant === "initial") throw error;
            // A failed read is local to this tab. Let a queued peer try the saved session.
            host.#writer = false;
            host.#ownerGeneration = undefined;
            host.#halted = host.#stopped = true;
            host.#discard();
            host.#notices.add(RESTORE_FAILED);
            host.#peers?.close?.();
            host.#publish();
          }
        });
      host.#peers.listen(() => {
        if (!host.#closed) void host.#serial(() => host.#refresh()).catch(() => undefined);
      });
      const acquire = await host.#peers.acquire(
        () => {
          void restoreOwner("queued");
        },
        (request) => {
          host.#requestedYield = request;
          host.reconsiderTabHandover();
        },
      );
      if (acquire) await restoreOwner("initial");
      return host;
    } catch (error) {
      await host.close();
      throw error;
    }
  }

  get testReal() {
    return import.meta.env.MODE === "real" && this.#mode === "test-real";
  }

  get counterStatus(): CounterStatus | undefined {
    return import.meta.env.MODE === "real" && this.testReal
      ? (this.#counterStatus ?? "unverifiable")
      : undefined;
  }

  /** Only a browser without its own saved session may discard the pod's session. */
  get podSessionDiscardable(): boolean {
    return (
      import.meta.env.MODE === "real" &&
      this.testReal &&
      this.#counterStatus === "local-behind" &&
      this.#freshBehind &&
      this.#writer &&
      !this.#closed
    );
  }

  /**
   * Start a new test-mode session on this browser, discarding the session the pod holds. The
   * pod record advances one step past that session, so every copy of it stays stopped. An older
   * copy of a session can never use this: it is offered only when this browser has none.
   */
  discardPodSession(): Promise<void> {
    return this.#serial(async () => {
      if (import.meta.env.MODE !== "real") throw new Error(READ_ONLY);
      if (!this.podSessionDiscardable)
        throw new Error(
          "Only a browser with no saved test-mode session can discard the pod's session.",
        );
      // The page says the test wallet and unfinished payments are not carried over. Clear them
      // first: if that fails, nothing has changed and the person can try again.
      this.#walletEpoch++;
      await this.#discardSavedPayments?.();
      this.#walletEpoch++;
      this.#wallet = undefined;
      const counter = this.#options?.podCounter;
      const retired = await counter?.retire().catch(() => undefined);
      if (!counter || !retired) {
        this.#freshBehind = false;
        this.#publish();
        throw new Error(POD_UNVERIFIED);
      }
      this.#retiredPoint = { ...retired, binding: counter.binding };
      this.#counterStatus = undefined;
      this.#stopped = false;
      this.#epoch++;
      const storage = this.#storage;
      const saved = storage ? await storage.load() : undefined;
      this.#discard();
      if (saved) this.#observe(saved);
      try {
        await this.#restore(saved);
      } finally {
        this.#retiredPoint = undefined;
        this.#publish();
      }
      if (!this.stopped) this.#refreshWallet();
    });
  }

  get deviceKid(): string | undefined {
    return this.#principal?.kid ?? this.#kid;
  }

  get ownerGeneration(): number | undefined {
    return this.#ownerGeneration;
  }

  get hasMandate(): boolean {
    return (
      !!this.#installedMandate && (import.meta.env.MODE !== "real" || !this.#needsRealMandate())
    );
  }

  #needsRealMandate() {
    return (
      !!this.#realMarket &&
      !!this.#installedMandate &&
      !this.#currentMandate?.autonomous.permissions?.some(
        ({ id }) => id === `urn:errand:permission:${CHECKOUT}:${PROVIDER}`,
      )
    );
  }

  get wallet() {
    return import.meta.env.MODE === "real" ? this.#wallet : undefined;
  }

  get testSpend() {
    return import.meta.env.MODE === "real" && this.testReal ? this.#testSpend : undefined;
  }

  get testUnverifiedSpend() {
    return import.meta.env.MODE === "real" && this.testReal ? this.#testUnverifiedSpend : undefined;
  }

  get canReconcilePayment() {
    return (
      import.meta.env.MODE === "real" &&
      this.testReal &&
      !!this.#realMarket &&
      (this.#realHolds.size > 0 ||
        !!this.#pendingSpend ||
        (!this.#realPaymentsRestored && !!this.#counterSeal))
    );
  }

  get abandonablePayments() {
    return import.meta.env.MODE === "real"
      ? [...this.#abandonablePayments].map(([orderId, evidence]) =>
          "unverified" in evidence
            ? { orderId, unverified: evidence.unverified }
            : { orderId, txHash: evidence.transaction },
        )
      : [];
  }

  meters() {
    return this.#active && this.#installedMandate && !this.#world.shopper.mandateStatus().revoked
      ? readMeters(this.#mandate, this.#world.shopperState.load().paymentTotals, this.#now())
      : [];
  }

  receipts(): readonly SettledPurchase[] {
    return this.#receipts;
  }

  async archivedReceipts(candidates: Parameters<FictionalRuntime["verifyReceipts"]>[0]) {
    await this.#queue;
    const world = this.#active;
    if (!candidates.length || !world) return [];
    try {
      const verified = await world.verifyReceipts(candidates, true);
      return this.#active === world ? verified : [];
    } catch {
      return [];
    }
  }

  mandateRules() {
    if (!this.#installedMandate || this.#world.shopper.mandateStatus().revoked) return [];
    return ruleViews(this.#mandate);
  }

  draftRules(draft: MandateDrafts) {
    return ruleViews(draft.mandate);
  }

  async exportRecords() {
    await this.#queue;
    const principal = this.#principal;
    if (!principal) return undefined;
    const mode = this.#mode === "demo" ? "simulated" : "passkey";
    const publicKey = { ...principal.publicJwk };
    return {
      mode,
      publicKey,
      records: await this.#verifyDeviceRecords(principal, this.#principalRecords),
      instructions:
        "Verify each compact JWS with ES256 and the included public JWK. The protected kid is the RFC 7638 thumbprint of that key.",
    };
  }

  async verifyRecords(candidates: readonly string[]) {
    await this.#queue;
    const principal = this.#principal;
    return principal
      ? this.#verifyDeviceRecords(
          principal,
          candidates.filter((jws) => this.#principalRecords.includes(jws)),
        )
      : [];
  }

  async #verifyDeviceRecords(principal: DeviceKey, candidates: readonly string[]) {
    const key = await importJWK(principal.publicJwk, "ES256");
    const records = await Promise.all(
      candidates.map(async (jws) => {
        try {
          const { protectedHeader } = await compactVerify(jws, key, { algorithms: ["ES256"] });
          const { typ, kid } = protectedHeader;
          if (
            kid !== principal.kid ||
            !(
              typ === "awp-mandate+jws" ||
              typ === "awp-representation+jws" ||
              typ === "awp-approval+jws" ||
              typ === "awp-principal-instruction+jws"
            )
          )
            return undefined;
          decodeJwt(jws);
          return jws;
        } catch {
          return undefined;
        }
      }),
    );
    return records.filter((jws) => jws !== undefined);
  }

  limitOption(ask: PrincipalAsk): { store: string; amount: number; raising: boolean } | undefined {
    if (ask.kind !== "approval" || ask.intent.action !== "pay") return undefined;
    const { amount, currency, payee: store } = ask.intent.parameters;
    if (typeof store !== "string" || typeof amount !== "number" || currency !== "USD")
      return undefined;
    const meter = this.meters().find((entry) => entry.store === store);
    return {
      store,
      amount: toMinor(amount, currency) + (meter?.used.minor ?? 0),
      raising: !!meter,
    };
  }

  get readOnly(): boolean {
    return !!this.#options && (!this.#writer || (!this.#ready && !this.#halted));
  }

  get usedLive(): boolean {
    return this.#options ? this.#archive.usedLive === true : this.#usedLive;
  }

  get halted(): boolean {
    return this.#halted;
  }

  get stopped(): boolean {
    return (
      (import.meta.env.MODE === "real" && this.counterStatus === "local-behind") ||
      this.#stopped ||
      this.#halted ||
      this.#isStopped()
    );
  }

  get notices(): readonly string[] {
    if (import.meta.env.MODE === "real" && this.#realHolds.size) {
      const minor = [...this.#realHolds.values()].reduce((total, hold) => total + hold.minor, 0);
      const amount = toMajor(minor, "USD").toFixed(2);
      return [
        ...this.#notices,
        `A test payment of ${amount} USDC is unconfirmed. Reconcile it before spending again.`,
        ...(this.#realPaymentNotice ? [this.#realPaymentNotice] : []),
      ];
    }
    return [...this.#notices, ...(this.#realPaymentNotice ? [this.#realPaymentNotice] : [])];
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  updateTab(hidden: boolean, verificationOpen: boolean, takeOver?: boolean): void {
    this.#tabHidden = hidden;
    this.#verificationOpen = verificationOpen;
    if (takeOver !== undefined) this.#peers?.requestTakeover?.(takeOver);
    this.reconsiderTabHandover();
  }

  beforeTabHandover(
    flush: (signal: AbortSignal) => Promise<boolean>,
    hasPendingCall?: (suspendedVerifications: number) => boolean,
  ): void {
    this.#flushBeforeYield = flush;
    this.#hasPendingCall = hasPendingCall;
  }

  #canYield(queued: number): boolean {
    return (
      this.#writer &&
      !this.#closed &&
      this.#queued === queued &&
      !this.#hasPendingCall?.(this.#tabHidden ? this.#authorizing : 0) &&
      (this.#tabHidden || (!this.#verificationOpen && !this.#authorizing))
    );
  }

  reconsiderTabHandover(): void {
    const request = this.#requestedYield;
    if (!request || this.#yielding || !this.#canYield(0)) return;
    if (!request.isCurrent()) {
      this.#requestedYield = undefined;
      return;
    }
    this.#yielding = true;
    void this.#serial(async () => {
      if (!request.isCurrent() || !this.#canYield(1)) return;
      const controller = new AbortController();
      this.#handoverSignal = controller.signal;
      try {
        const ready =
          this.#flushBeforeYield &&
          (await withChatSaveDeadline(this.#flushBeforeYield, controller));
        if (ready === false) {
          if (this.#requestedYield === request) this.#requestedYield = undefined;
          return;
        }
        if (!request.isCurrent() || !this.#canYield(1)) return;
        this.#requestedYield = undefined;
        this.#notices.delete(CHAT_HANDOVER_FAILED);
        this.#kid = this.deviceKid;
        this.#writer = false;
        this.#ownerGeneration = undefined;
        this.#epoch++;
        this.#discard();
        this.#publish();
        request.yieldLock();
      } catch {
        this.#requestedYield = undefined;
        if (!this.#closed) {
          this.#notices.add(CHAT_HANDOVER_FAILED);
          this.#publish();
        }
      } finally {
        // The window may resume chat writes after it receives the outcome of the handover.
        this.#handoverSignal = undefined;
        controller.abort();
      }
    }).finally(() => {
      this.#yielding = false;
      this.reconsiderTabHandover();
    });
  }

  close(): Promise<void> {
    this.#closed = true;
    return this.#serial(async () => {
      this.#discard();
      this.#peers?.close?.();
      this.#listeners.clear();
    });
  }

  startOver(restart = false): Promise<void> {
    return this.#serial(async () => {
      if (import.meta.env.MODE === "real" && this.testReal)
        throw new Error("Test mode keeps the saved ledger tied to your pod.");
      if (this.#closed) throw new Error("The shopping session is closed.");
      const storage = this.#storage;
      if ((restart || storage) && !this.#writer) throw new Error(READ_ONLY);
      if (storage) {
        const clear = async () => {
          this.#discard();
          try {
            this.#generation = await storage.clear(undefined, undefined, this.#ownerGeneration);
            if (!this.testReal) await storage.clearOtherMode();
          } catch (error) {
            this.#kid = undefined;
            this.#halted = this.#stopped = true;
            this.#publish();
            throw error;
          }
        };
        if (!this.testReal && this.#peers?.withOtherModeLock)
          await this.#peers.withOtherModeLock(clear);
        else await clear();
        if (!this.testReal) this.#peers?.publish("reset", true);
      } else this.#discard();
      if (restart) {
        this.#halted = false;
        this.#stopped = false;
        this.#notices.delete(SAVE_FAILED);
        this.#epoch++;
        await this.#restore();
        this.#publish();
        this.#peers?.publish("reset");
        return;
      }
      this.#peers?.publish("reset");
      this.#closed = true;
      this.#peers?.close?.();
      this.#listeners.clear();
    });
  }

  async changeSpending(change: MandateChange): Promise<void> {
    await this.setMandate(this.mandateDraft(change));
  }

  async answerApproval(
    ask: PrincipalAsk,
    decision: OwnerApproval["decision"],
    authorize?: Authorize,
  ): Promise<AnswerResult> {
    const pending = this.#pendingAsk(ask);
    if (pending.kind === "face-check" && decision === "approve")
      throw new Error("Use the face-check approval step");
    return this.answer(pending, await this.signApproval(pending, decision, authorize));
  }

  /** Authorize a pending approval now, for submission with a face check or narrower disclosure. */
  signApproval(
    ask: PrincipalAsk,
    decision: OwnerApproval["decision"],
    authorize?: Authorize,
  ): Promise<string> {
    const draft = this.approvalDraft(this.#pendingAsk(ask), decision);
    return this.#authorizedSign(draft, "awp-approval+jws", authorize, () => {
      this.#assertReady();
      this.#pendingAsk(ask);
    });
  }

  #pendingAsk(ask: PrincipalAsk): PrincipalAsk {
    const pending = this.pending().find(({ actionDigest }) => actionDigest === ask.actionDigest);
    if (!pending) throw new Error("This question is no longer pending");
    return pending;
  }

  instructionDraft(action: PrincipalInstruction["action"]): PrincipalInstruction {
    return controlInstruction(action, this.#nextInstructionSequence(), this.#now());
  }

  #nextInstructionSequence(): number {
    return this.#storage
      ? this.#generation + 1
      : this.#world.shopper.principalControl().sequence + 1;
  }

  stop(jws: string): Promise<StepResult>;
  stop(readOnly?: boolean): Promise<undefined>;
  async stop(input?: string | boolean): Promise<StepResult | undefined> {
    if (this.#closed) throw new Error("The shopping session is closed.");
    if (this.#halted) throw new Error(SAVE_FAILED);
    const storage = this.#storage;
    const jws = typeof input === "string" ? input : undefined;
    if (!storage) {
      if (jws !== undefined) return this.#instruction("stop", jws);
      if (!this.#principal) throw new Error("No session signing key");
      const result = await this.#instruction(
        "stop",
        await sign(
          this.#principal,
          encodePayload(this.instructionDraft("stop")),
          "awp-principal-instruction+jws",
        ),
      );
      if (result.disposition !== "local") throw new Error("The stop instruction was refused.");
      this.#publish();
      return;
    }
    if (jws !== undefined) throw new Error("Use the session stop for a saved host");
    const retryWrites = input === true || this.readOnly;
    let failures = 0;
    let kid: string | undefined;
    let attempt: { instruction: string; generation: number } | undefined;
    for (;;) {
      if (!attempt) {
        const current = await storage.loadControl();
        if (current.halted) throw new Error(SAVE_FAILED);
        const saved = readSnapshot(current);
        if (!saved || (kid && kid !== saved.principal.kid))
          throw new Error("The shopping session changed.");
        kid = saved.principal.kid;
        const principal = await sessionPrincipal(saved.principal);
        const instruction = await sign(
          principal,
          encodePayload(controlInstruction("stop", current.generation + 1, this.#now())),
          "awp-principal-instruction+jws",
        );
        attempt = { instruction, generation: current.generation };
      }
      try {
        await storage.queueStop(attempt.instruction, attempt.generation);
        break;
      } catch (error) {
        if (error instanceof GenerationConflict) attempt = undefined;
        else if (!retryWrites) throw error;
        const backoff = STOP_WRITE_BACKOFF[failures++];
        if (backoff === undefined)
          throw new Error("Stop could not be saved. Please try again.", { cause: error });
        await new Promise((resolve) => setTimeout(resolve, backoff));
      }
    }
    this.#peers?.publish("stop");
    await this.#serial(() => this.#refresh());
  }

  resume(jws: string): Promise<StepResult>;
  resume(authorize?: Authorize): Promise<undefined>;
  async resume(jws?: string | Authorize): Promise<StepResult | undefined> {
    if (typeof jws === "string") {
      if (this.#storage) throw new Error("Use the session resume for a saved host");
      return this.#instruction("resume", jws);
    }
    this.#assertReady(true);
    const instruction = await this.#authorizedSign(
      this.instructionDraft("resume"),
      "awp-principal-instruction+jws",
      jws,
      () => this.#assertReady(true),
    );
    await this.#step(
      "Resume the agent",
      async () => {
        const result = await this.#world.shopper.resume(instruction);
        if (result.disposition !== "local") throw new Error("The resume instruction was refused.");
        this.#principalRecords.push(instruction);
      },
      true,
    );
  }

  #instruction(action: PrincipalInstruction["action"], jws: string): Promise<StepResult> {
    // The control request queues directly at the runtime, ahead of the next bus hop.
    const run = this.#control ?? Promise.resolve();
    const result = run
      .catch(() => undefined)
      .then(async () => {
        if (this.#closed) throw new Error("The shopping session is closed.");
        const applied = await this.#world.shopper[action](jws);
        if (applied.disposition === "local") this.#principalRecords.push(jws);
        if (action === "stop" && applied.disposition === "local") {
          this.#voidWork();
          this.#published = [];
        }
        return applied;
      });
    this.#control = result;
    const clear = () => {
      if (this.#control === result) this.#control = undefined;
    };
    void result.then(clear, clear);
    return result;
  }

  pending(): PrincipalAsk[] {
    if (this.stopped) return [];
    const pending = this.#options ? this.#published : this.#livePending();
    return structuredClone(pending.filter((ask) => this.remainingTime(ask) > 0));
  }

  remainingTime(ask: PrincipalAsk): number {
    return Date.parse(ask.expiresAt) - this.#now().getTime();
  }

  #livePending(): PrincipalAsk[] {
    return this.#readPending(this.#recorder.events(), this.#questionWords);
  }

  #readPending(
    events: TraceCheckpoint["events"],
    previous: EngineSnapshot["questions"],
  ): PrincipalAsk[] {
    const { shopper, shopperState } = this.#world;
    const approvals = shopper.pendingApprovals();
    const pending = approvals.length ? shopperState.load().pending : {};
    const words = (digest: string) => {
      const explicit = events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.kind === "ask-principal" &&
          event.actionDigest === digest,
      );
      if (explicit?.chat && explicit.rule)
        return { chatText: explicit.chat.text, ruleText: explicit.rule.text };
      const remembered = previous[digest];
      if (
        remembered &&
        typeof remembered.chatText === "string" &&
        (remembered.ruleText === undefined || typeof remembered.ruleText === "string")
      )
        return {
          chatText: remembered.chatText,
          ...(remembered.ruleText === undefined ? {} : { ruleText: remembered.ruleText }),
        };
      const index = events.findLastIndex(
        (event) =>
          event.agent === "errand" &&
          event.check === "limits-approval" &&
          event.verdict === "ask-principal" &&
          event.actionDigest === digest,
      );
      const check = events[index];
      const decision = events[index + 1];
      const question = events[index + 2];
      if (
        !check?.rule ||
        decision?.actionDigest !== digest ||
        decision.outcome !== "ask-principal" ||
        question?.agent !== check.agent ||
        question.kind !== "ask-principal" ||
        !question.chat
      ) {
        // A question with no rule (a trust or evidence ask) shows the gate's chat text alone.
        if (!explicit?.chat) throw new Error("The engine did not record the pending question");
        return { chatText: explicit.chat.text };
      }
      return { chatText: question.chat.text, ruleText: check.rule.text };
    };
    return [
      ...approvals.map((approval): PrincipalAsk => {
        if (digestOf(approval.intent) !== approval.actionDigest)
          throw new Error("The pending intent does not match the approval digest");
        const parked = pending[approval.actionDigest];
        if (!parked) throw new Error("The engine did not park the pending question");
        const expiresAt = this.#approvalExpiry(parked.createdAt, approval.intent);
        const question = { ...approval, ...words(approval.actionDigest), expiresAt };
        const bank = this.#application?.bank;
        const challenge =
          bank === approval.conversation ? shopper.conversation(bank)?.challenge : undefined;
        if (challenge) {
          return {
            ...question,
            kind: "face-check",
            simulated: true,
            expiresAt: challenge.expiresAt,
          };
        }
        const disclosure = this.#disclosure(approval.conversation, approval.intent);
        return { ...question, kind: "approval", ...(disclosure ? { disclosure } : {}) };
      }),

      ...this.#trustHolds().map(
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
    if (decision !== "approve" && decision !== "deny")
      throw new TypeError("Response was not offered");
    ask = this.#pendingAsk(ask);
    const issuedAt = this.#now();
    const expiry = Math.min(issuedAt.getTime() + APPROVAL_DURATION, Date.parse(ask.expiresAt));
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

  answer(ask: PrincipalAsk, jws: string): Promise<AnswerResult> {
    let submitted = false;
    return this.#step<AnswerResult>(
      "Answer the engine’s question",
      async () => {
        await this.#guard();
        const { shopper } = this.#world;
        const application = this.#application;
        const realPurchase =
          import.meta.env.MODE === "real" &&
          this.#realMarket &&
          ((ask.kind === "approval" && ask.intent.action === "pay") ||
            (ask.kind === "trust" && ask.intent.party === PROVIDER));
        this.#buying = this.#matchesPurchase(ask) || !!realPurchase;
        if (ask.kind === "face-check" && !this.#answersAsk(ask, jws, "deny")) {
          await shopper.refuseApproval(jws, "assurance-insufficient");
          return rejected("assurance-insufficient");
        }
        const spendApproval =
          import.meta.env.MODE === "real" &&
          this.testReal &&
          ((realPurchase && this.#answersAsk(ask, jws, "approve")) ||
            this.#livePending().some((pending) => this.#answersAsk(pending, jws, "approve")));
        if (spendApproval) await this.#verifySpending();
        if (
          (realPurchase || (ask.kind === "approval" && ask.intent.action === "pay")) &&
          this.#answersAsk(ask, jws, "approve")
        ) {
          await this.#world.checkPaymentLedger();
          await this.#guard();
        }
        let before = 0;
        const submit = () => {
          submitted = true;
          before = this.#recorder.events().at(-1)?.seq ?? 0;
          return ask.kind === "trust"
            ? shopper.submitTrustDecision(ask.requestId, jws)
            : shopper.submitApproval(jws);
        };
        const result =
          spendApproval && !realPurchase
            ? await this.#withSpendIntent(
                { actionDigest: ask.actionDigest },
                submit,
                ({ disposition }) => disposition,
              )
            : await submit();
        const decision = this.#answersAsk(ask, jws, "deny")
          ? "deny"
          : this.#answersAsk(ask, jws, "approve")
            ? "approve"
            : undefined;
        const recorded =
          ask.kind === "trust" && decision === "approve"
            ? result.admitted === true
            : this.#recorder
                .events()
                .some(
                  (event) =>
                    event.seq > before &&
                    event.agent === "errand" &&
                    event.actionDigest === ask.actionDigest &&
                    event.approvalDecision === decision,
                );
        const answered: AnswerResult =
          recorded && decision ? { ...result, signedDecision: decision } : result;
        if (recorded && decision) this.#principalRecords.push(jws);
        const deliveries = await this.#deliver(shopper, result);
        const waitingForAgreement = awaitingAgreement(deliveries);
        await this.#guard();
        if (
          application?.bank === ask.conversation &&
          ask.kind === "face-check" &&
          (result.disposition === "accepted" || result.reason === "expired")
        )
          this.#application = undefined;
        if (application && ask.conversation === application.conversation) {
          if (waitingForAgreement) return { ...answered, mortgage: { status: "waiting" } };
          const release = result.outbound.find(({ kind }) => kind === "deliver");
          if (
            release &&
            deliveries.some(({ messageId, admitted }) => messageId === release.id && admitted)
          ) {
            const sent = this.#releasedFields(application.conversation, release.id);
            const mortgage = await this.#requestDecision(application, sent);
            if (mortgage.status !== "waiting" && this.#application === application)
              this.#application = undefined;
            if (mortgage.status === "blocked") throw new ExchangeFailed(mortgage.reason);
            return { ...answered, mortgage };
          }
          if (decision === "approve" && recorded)
            throw new ExchangeFailed(
              deliveries.find(({ reason }) => reason)?.reason ??
                result.reason ??
                "execution-failed",
            );
          if (!this.#waiting() && this.#application === application) this.#application = undefined;
        }
        if (import.meta.env.MODE === "real" && realPurchase && decision === "approve" && recorded) {
          if (waitingForAgreement) return { ...answered, purchase: { status: "waiting" } };
          const payment = result.outbound.find(
            ({ message }) =>
              message.kind === "invoke" &&
              message.to?.party === PROVIDER &&
              message.body.operation.id === PAYMENT,
          );
          if (ask.kind === "trust" && !payment) return answered;
          return {
            ...answered,
            purchase: await this.#completeRealPurchase(
              deliveries.filter(({ messageId }) => messageId === payment?.id),
              ask.kind === "approval" ? { digest: ask.actionDigest, jws } : undefined,
            ),
          };
        }
        if (this.#purchase && this.#matchesPurchase(ask)) {
          if (waitingForAgreement) return { ...answered, purchase: { status: "waiting" } };
          if (this.#purchase.payment) {
            const consent =
              recorded && decision === "approve" && ask.kind === "approval"
                ? { digest: ask.actionDigest, jws }
                : undefined;
            const settled = result.outbound.length
              ? await this.#settle(deliveries, consent)
              : undefined;
            if (result.outbound.length || !this.#waiting()) this.#purchase = undefined;
            if (settled) return { ...answered, purchase: { status: "settled", receipt: settled } };
            if (decision === "approve" && recorded)
              throw new ExchangeFailed(
                deliveries.find(({ reason }) => reason)?.reason ??
                  result.reason ??
                  "execution-failed",
              );
          } else if (!this.#waiting()) {
            if (result.admitted) {
              const progress = await this.#invoiceAndPay();
              return {
                ...answered,
                purchase: progress ?? { status: this.#waiting() ? "approval" : "blocked" },
              };
            }
            this.#purchase = undefined;
          }
        }
        return answered;
      },
      false,
      async (error) => {
        if (error instanceof PaymentHistoryError || error instanceof PodSpendRefusal) {
          // Record a preflight refusal after rollback, leaving the question open.
          if (!submitted) await this.#world.shopper.refuseApproval(jws, "execution-failed");
          return undefined;
        }
        if (ask.kind !== "approval" || !this.#answersAsk(ask, jws, "approve")) return undefined;
        const consumed = await this.#world.shopper.submitApproval(jws, { consumeOnly: true });
        if (consumed.disposition !== "local") return undefined;
        this.#principalRecords.push(jws);
        this.#application = undefined;
        this.#purchase = undefined;
        const reason = error instanceof ExchangeFailed ? error.reason : "execution-failed";
        return {
          ...rejected(reason),
          signedDecision: "approve",
          ...(ask.disclosure ? { mortgage: blocked(reason) } : { purchase: { status: "blocked" } }),
        };
      },
    );
  }

  shareLess(
    ask: PrincipalAsk,
    denialJws: string,
    remove: readonly string[],
  ): Promise<MortgageProgress> {
    const removed = [...remove];
    return this.#tool("Propose a narrower evidence release", async () => {
      const application = this.#application;
      const pending = this.#livePending().find(
        ({ actionDigest }) => actionDigest === ask.actionDigest,
      );
      if (
        !application ||
        pending?.kind !== "approval" ||
        pending.conversation !== application.conversation ||
        !removed.length ||
        !removed.every((claimType) =>
          pending.disclosure?.offered.some(
            (field) => field.claimType === claimType && field.optional,
          ),
        )
      ) {
        await this.#world.shopper.refuseApproval(denialJws, "invalid-terms");
        return blocked("invalid-terms");
      }
      let refusal: string | undefined;
      try {
        const payload = decodeJwt(denialJws);
        if (
          payload.decision !== "deny" ||
          payload.actionDigest !== pending.actionDigest ||
          payload.conversation !== pending.conversation
        )
          refusal = "approval-mismatch";
      } catch {
        refusal = "approval-denied";
      }
      if (refusal) {
        await this.#world.shopper.refuseApproval(denialJws);
        return blocked(refusal);
      }
      const result = await this.#world.shopper.submitApproval(denialJws);
      const denied = this.#recorder
        .events()
        .some(
          (event) =>
            event.agent === "errand" &&
            event.actionDigest === pending.actionDigest &&
            event.approvalDecision === "deny",
        );
      if (!denied) return blocked(result.reason ?? "approval-denied");
      this.#principalRecords.push(denialJws);
      await this.#deliver(this.#world.shopper, result);
      await this.#guard();
      const narrower = {
        lender: application.lender,
        conversation: newUrn(),
        excluded: new Set([...application.excluded, ...removed]),
      };
      this.#application = narrower;
      return this.#proposeMortgage(narrower);
    });
  }

  #answersAsk(ask: PrincipalAsk, jws: string, decision: OwnerApproval["decision"]): boolean {
    try {
      const approval = decodeJwt(jws);
      return (
        approval.decision === decision &&
        approval.actionDigest === ask.actionDigest &&
        approval.conversation === ask.conversation
      );
    } catch {
      return false;
    }
  }

  admitFaceCheck(approvalJws: string, attestationJws?: string): Promise<MortgageProgress> {
    return this.#tool("Admit the simulated face check", async () => {
      const { shopper } = this.#world;
      const application = this.#application;
      const ask = this.#livePending().find((item) => item.kind === "face-check");
      if (!application || !ask || ask.kind !== "face-check") {
        if (approvalJws) await shopper.refuseApproval(approvalJws);
        return blocked("missing-context");
      }
      if (!approvalJws) return blocked("approval-mismatch");
      const approval = await shopper.preflightApproval(approvalJws);
      await this.#guard();
      const refusal = approval.ok || approval.reason === "expired" ? undefined : approval.reason;
      if (!this.#answersAsk(ask, approvalJws, "approve")) {
        // It may answer another waiting question, so the engine logs it without applying it.
        await shopper.refuseApproval(approvalJws);
        return blocked(refusal ?? "approval-mismatch");
      }
      if (refusal) {
        // Let the engine record the refusal without requesting an attestation.
        const result = await shopper.submitApproval(approvalJws);
        return this.#finishFaceCheck(shopper, application, approvalJws, result);
      }
      const now = this.#now();
      if (!approval.ok || Date.parse(ask.expiresAt) <= now.getTime()) {
        await shopper.refuseApproval(approvalJws, "expired");
        // Let the engine record the expired challenge.
        const result = await shopper.retryChallenge(ask.conversation);
        if (result.reason === "expired") this.#application = undefined;
        return blocked(
          result.reason ??
            (result.pendingApproval ? "approval-required" : "assurance-insufficient"),
        );
      }
      const evidence =
        attestationJws === undefined
          ? await this.#world.attestFaceCheck(
              {
                at: now.toISOString(),
                actionDigest: ask.actionDigest,
                operation: BALANCE_OP.id,
                challenge: ask.intent.parameters.challenge as Input,
              },
              ask.expiresAt,
            )
          : { role: "credential" as const, format: "jws-compact" as const, value: attestationJws };
      if (!evidence) {
        await shopper.refuseApproval(approvalJws, "assurance-insufficient");
        return blocked("assurance-insufficient");
      }
      const admit = await shopper.admitStatements([{ jws: evidence.value }], {
        subject: SAM,
        task: PURPOSE,
        taskId: PURPOSE,
        purpose: mortgageApplication,
        operation: BALANCE_OP.id,
      });
      if (!admit.admitted) {
        const reason = admit.reason ?? "evidence-invalid";
        await shopper.refuseApproval(approvalJws, reason);
        return blocked(reason);
      }
      await this.#guard();
      const result = await shopper.submitApproval(approvalJws, { evidence: [evidence] });
      return this.#finishFaceCheck(shopper, application, approvalJws, result);
    });
  }

  async #finishFaceCheck(
    shopper: AgentRuntime,
    application: Application,
    approvalJws: string,
    result: StepResult,
  ): Promise<MortgageProgress> {
    const deliveries = await this.#deliver(shopper, result);
    if (result.reason === "expired" && this.#application === application)
      this.#application = undefined;
    if (!deliveries.some(({ admitted, kind }) => admitted && kind === "deliver")) {
      return blocked(
        deliveries.find(({ reason }) => reason)?.reason ??
          result.reason ??
          "assurance-insufficient",
      );
    }
    this.#principalRecords.push(approvalJws);
    application.bank = undefined;
    return this.#proposeMortgage(application);
  }

  mandateDraft(change?: MandateChange, replace?: PrincipalAsk): MandateDrafts {
    if (this.#options) this.#assertReady(change?.kind === "off", !!change && !replace);
    const testShopChange =
      import.meta.env.MODE === "real" && this.testReal && change?.store === PROVIDER;
    if (change && !testShopChange) storeById(change.store);
    const upgrade = import.meta.env.MODE === "real" && this.#needsRealMandate();
    if (this.#installedMandate && !change && !upgrade)
      throw new Error("A mandate change is required");
    let mandate = change
      ? changeMandate(this.#mandate, change, this.#installedMandate ? undefined : 1)
      : this.#mandate;
    if (import.meta.env.MODE === "real" && upgrade) {
      const defaults = this.#world.freshMandate.autonomous.permissions ?? [];
      const rules = mandate.autonomous.permissions ?? [];
      mandate = {
        ...mandate,
        version: this.#mandate.version + 1,
        autonomous: {
          ...mandate.autonomous,
          permissions: [
            ...rules,
            ...defaults.filter(({ id }) => !rules.some((rule) => rule.id === id)),
          ],
        },
        withApproval: {
          ...mandate.withApproval,
          permissions: [...(mandate.withApproval.permissions ?? []), testShopApproval(PROVIDER)],
        },
      };
    }
    if (import.meta.env.MODE === "real" && testShopChange && change) {
      const currentRules = mandate.withApproval.permissions ?? [];
      const rule =
        change.kind === "off"
          ? testShopApproval(PROVIDER)
          : { ...spendingRule(change), id: TEST_SHOP_APPROVAL };
      mandate = {
        ...mandate,
        withApproval: {
          ...mandate.withApproval,
          permissions: [...currentRules.filter(({ id }) => id !== TEST_SHOP_APPROVAL), rule],
        },
      };
    }
    if (
      replace &&
      (!change ||
        change.kind === "off" ||
        this.limitOption(this.#pendingAsk(replace))?.store !== change.store)
    )
      throw new TypeError("Response was not offered");
    this.#draft = {
      mandate,
      ...(replace
        ? { replacement: { ask: replace, denial: this.approvalDraft(replace, "deny") } }
        : {}),
      representation: this.#world.representationDraft(mandate, this.#now().toISOString()),
    };
    return structuredClone(this.#draft);
  }

  async setMandate(
    drafts: MandateDrafts,
    authorize?: Authorize,
  ): Promise<PurchaseProgress | undefined> {
    const draft = this.#draft;
    const mandateBytes = encodePayload(drafts.mandate);
    const representationBytes = encodePayload(drafts.representation);
    const payloads = [mandateBytes, representationBytes].map((bytes) => base64url.encode(bytes));
    if (!draft) throw new Error("There is no current mandate draft to sign");
    if (base64url.encode(encodePayload(draft.mandate)) !== payloads[0])
      throw new TypeError("The signature must cover the exact mandate draft");
    if (base64url.encode(encodePayload(draft.representation)) !== payloads[1])
      throw new TypeError("The signature must cover the exact representation draft");

    const epoch = this.#epoch;
    const principal = this.#principal;
    const signer = this.#external ?? (principal && this.#signer(principal));
    if (!signer) throw new Error("No session signing key");
    if (draft.replacement !== undefined || drafts.replacement !== undefined) {
      if (JSON.stringify(draft.replacement) !== JSON.stringify(drafts.replacement))
        throw new TypeError("The signature must cover the exact approval draft");
      if (draft.replacement)
        payloads.push(base64url.encode(encodePayload(draft.replacement.denial)));
    }
    const challengeBytes = encodePayload(payloads);
    await this.#authorize(
      challengeBytes,
      "awp-mandate+jws",
      await signingChallenge(challengeBytes),
      authorize,
    );
    const assertDraft = async () => {
      this.#assertReady(this.#isStopped() && !draft.replacement, !draft.replacement);
      if (epoch !== this.#epoch) throw stopped();
      if (draft.replacement) this.#pendingAsk(draft.replacement.ask);
      if (draft !== this.#draft || principal !== this.#principal)
        throw new Error("The mandate draft changed during verification");
    };
    await assertDraft();
    const mandateJws = await signer.sign(mandateBytes, "awp-mandate+jws");
    if (mandateJws.split(".")[1] !== payloads[0])
      throw new TypeError("The signature must cover the exact mandate draft");
    await assertDraft();
    const representationJws = await signer.sign(representationBytes, "awp-representation+jws");
    if (representationJws.split(".")[1] !== payloads[1])
      throw new TypeError("The signature must cover the exact representation draft");
    await assertDraft();
    const replacement = draft.replacement;
    const denial =
      replacement && (await signer.sign(encodePayload(replacement.denial), "awp-approval+jws"));
    if (denial && denial.split(".")[1] !== payloads[2])
      throw new TypeError("The signature must cover the exact approval draft");
    await assertDraft();
    const revision = ++this.#mandateRevision;
    return this.#step(
      this.#installedMandate ? "Change the spending mandate" : "Set the mandate",
      async () => {
        await this.#guard(this.#isStopped() && !replacement);
        if (epoch !== this.#epoch) throw stopped();
        if (revision !== this.#mandateRevision || principal?.kid !== this.#principal?.kid)
          throw new Error("The mandate draft changed during verification");
        if (replacement) this.#pendingAsk(replacement.ask);
        const purchase = replacement && this.#purchase;
        const realReference =
          replacement?.ask.kind === "approval" && replacement.ask.intent.parameters.reference;
        const realPurchase =
          import.meta.env.MODE === "real" &&
          this.#realMarket &&
          typeof realReference === "string" &&
          (await this.#realMarket.readPurchase(realReference));
        if (import.meta.env.MODE === "real" && this.testReal && (purchase || realPurchase))
          await this.#verifySpending();
        const result = await this.#world.shopper.reloadMandate(mandateJws, representationJws);
        if (!result.ok) throw new Error(result.reason);
        this.#currentMandate = result.mandate;
        this.#installedMandate = mandateJws;
        this.#installedRepresentation = representationJws;
        this.#world.setMandateVersion(result.mandate);
        this.#principalRecords.push(mandateJws, representationJws);
        this.#draft = undefined;
        if (denial && replacement && (purchase || realPurchase)) {
          const denied = await this.#world.shopper.submitApproval(denial);
          await this.#deliver(this.#world.shopper, denied);
          if (
            !this.#recorder
              .events()
              .some(
                (event) =>
                  event.agent === "errand" &&
                  event.actionDigest === replacement.ask.actionDigest &&
                  event.approvalDecision === "deny",
              )
          )
            throw new Error(denied.reason ?? "The previous question is still open");
          this.#principalRecords.push(denial);
          this.#purchase = undefined;
          if (import.meta.env.MODE === "real" && realPurchase)
            return this.#market.buyProduct(realPurchase.productId, undefined, realPurchase.chatId);
          if (purchase)
            return this.#market.buyProduct(purchase.product.id, purchase.variant, purchase.chatId);
        }
      },
      this.#isStopped() && !draft.replacement,
    );
  }

  recordInstruction(text: string): Promise<void> {
    return this.#tool("Message Errand", async () => {
      this.#world.shopper.instruct(text);
    });
  }

  markLiveUsed(): Promise<void> {
    if (this.usedLive) return Promise.resolve();
    return this.#tool(
      "Start a live model turn",
      async () => {
        this.#usedLive = true;
      },
      false,
    );
  }

  get savedTraceThrough(): number {
    return this.#savedTraceThrough;
  }

  async compactTrace() {
    return compactTrace(await this.trace(true));
  }

  trace(forExport = false): Promise<TraceFile & { readonly droppedEvents: number }> {
    return this.#serial(async () => {
      if (import.meta.env.MODE === "real" && this.testReal && forExport)
        throw new Error("Trace export is unavailable in test mode.");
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
        scenario: {
          id: "errand-session",
          title: "Errand session",
          steps: forExport ? stepsForExport(steps, this.#savedStepThrough) : steps,
        },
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
          ...(this.#mode === "demo"
            ? [{ what: "Device verification", replacedBy: "Simulated passkey" }]
            : []),
        ],
        generated: {
          commit: this.#commit,
          core: "scripted",
          notice: dropped === 0 ? NOTICE : `${NOTICE} ${dropped} earlier events were omitted.`,
        },
        events: forExport ? traceForExport(recent, this.#savedTraceThrough) : recent,
        droppedEvents: dropped,
      });
    });
  }

  #serial<T>(run: () => Promise<T>): Promise<T> {
    this.#queued++;
    const result = this.#queue.then(run).finally(() => {
      this.#queued--;
      if (!this.#queued) this.reconsiderTabHandover();
    });
    this.#queue = result.catch(() => undefined);
    return result;
  }

  #step<T>(
    title: string,
    run: () => Promise<T>,
    whileStopped = false,
    onFailure?: (error: unknown) => Promise<T | undefined>,
    spending = false,
  ): Promise<T> {
    return this.#serial(async () => {
      this.#stepEpoch = this.#epoch;
      this.#stepMandateRevision = this.#mandateRevision;
      if (!this.#options) {
        this.#recorder.step(this.#steps.push(title));
        try {
          return await run();
        } finally {
          this.#buying = false;
        }
      }
      this.#assertReady(whileStopped);
      if (import.meta.env.MODE === "real" && this.testReal && spending)
        await this.#verifySpending();
      this.#busy = true;
      try {
        if (this.#storage) {
          try {
            await this.#storage.begin(this.#generation, this.#ownerGeneration);
          } catch (error) {
            return await this.#writeError(error);
          }
        }
        const step = this.#archive.step + 1;
        this.#recorder.step(step);
        let result: T;
        try {
          result = await run();
          this.#checkPurchaseMandate();
        } catch (error) {
          this.#buying = false;
          if (error instanceof GenerationConflict) return await this.#writeError(error);
          if (!this.#storage) throw error;
          let recovered: T | undefined;
          await this.#refresh(true, false, undefined, async () => {
            if (onFailure && !this.stopped && !(error instanceof MandateChanged))
              recovered = await onFailure(error);
          });
          if (recovered !== undefined && !this.stopped) return recovered;
          throw error;
        }
        let current: boolean;
        try {
          current = await this.#checkpoint(step, title);
        } catch (error) {
          if (error instanceof MandateChanged && this.#storage) {
            this.#buying = false;
            await this.#refresh(true, false);
            throw error;
          }
          return await this.#writeError(error);
        }
        // A superseded step still committed. Refresh so subscribers see the new control first.
        if (!current || (import.meta.env.MODE === "real" && this.#refreshAfterRelease))
          await this.#refresh(true, false);
        if (this.#closed) throw new Error("The shopping session is closed.");
        this.#busy = false;
        if (current) this.#publish();
        return result;
      } finally {
        if (import.meta.env.MODE === "real") this.#refreshAfterRelease = false;
        this.#busy = false;
        this.#buying = false;
      }
    });
  }

  #assertReady(whileStopped = false, allowBusy = false): void {
    if (this.#closed) throw new Error("The shopping session is closed.");
    if (import.meta.env.MODE === "real" && this.counterStatus === "local-behind")
      throw new Error(POD_ROLLBACK);
    if (this.#halted) throw new Error(SAVE_FAILED);
    if (this.readOnly) throw new Error(READ_ONLY);
    if (this.stopped && !whileStopped) throw stopped();
    if (this.#busy && !allowBusy) throw new Error("The shopping session is busy.");
  }

  async #checkCounter(operation: CounterOperation, point: SealedCounterCheckpoint): Promise<void> {
    if (this.#counterStatus === "local-behind") return;
    const counter = this.#options?.podCounter;
    const { binding, value, commitment, previous } = point;
    this.#counterStatus =
      counter?.binding === binding
        ? await counter
            .request(operation, { value, commitment, previous })
            .catch(() => "unverifiable" as const)
        : "unverifiable";
    if (this.#counterStatus !== "in-sync") this.#realPaymentsRestored = false;
    if (this.#counterStatus === "local-behind") {
      this.#stopped = true;
      this.#voidWork();
      this.#published = [];
    }
  }

  async #verifyPaymentState(): Promise<void> {
    if (import.meta.env.MODE !== "real") return;
    if (this.#counterPoint && this.#counterSeal)
      await this.#checkCounter("check", this.#counterPoint);
    if (!this.#counterSeal || this.#counterStatus !== "in-sync") {
      this.#publish();
      throw new PodSpendRefusal(
        this.#counterStatus === "local-behind" ? POD_ROLLBACK : POD_UNVERIFIED,
      );
    }
    if (this.#realMarket && !this.#realPaymentsRestored) {
      try {
        await this.#restoreRealPayments();
      } catch {
        throw new PodSpendRefusal("The saved test payment holds could not be verified.");
      }
    }
  }

  async #verifySpending(): Promise<void> {
    if (import.meta.env.MODE !== "real") return;
    await this.#verifyPaymentState();
    if (this.#realHolds.size || this.#pendingSpend) {
      this.#publish();
      throw new PodSpendRefusal(
        "A test payment is unconfirmed. Reconcile it before spending again.",
      );
    }
  }

  #spendLedger() {
    const cursor = this.#world.checkpoints.get(SAM)?.cursor;
    if (!cursor) throw new Error("Incomplete engine session");
    return cursor.ledger;
  }

  #recordSpendOutcome(id: string, outcome: string): void {
    if (import.meta.env.MODE !== "real") return;
    const record = { type: "errand-spend-outcome", id, outcome };
    this.#spendLedger().append(record, this.#now().toISOString());
    this.#pendingSpend = undefined;
  }

  async #withSpendIntent<T>(
    intent: { productId: string; variant?: string } | { actionDigest: string } | HeldRealPayment,
    dispatch: () => Promise<T>,
    outcome: (result: T) => string,
  ): Promise<T> {
    if (import.meta.env.MODE !== "real") return dispatch();
    const predecessor = this.#counterPoint;
    if (!predecessor || predecessor.value > Number.MAX_SAFE_INTEGER - 2)
      throw new PodSpendRefusal(POD_UNVERIFIED);
    const id = newUrn();
    const record = { type: "errand-spend-intent", id, ...intent };
    this.#spendLedger().append(record, this.#now().toISOString());
    this.#pendingSpend = id;
    const step = this.#archive.step + 1;
    if (!(await this.#checkpoint(step, "Record a spending intent"))) throw new GenerationConflict();
    if (
      this.#counterStatus !== "in-sync" ||
      this.#counterPoint?.value !== predecessor.value + 1 ||
      this.#counterPoint.pendingIntent !== id
    )
      throw new PodSpendRefusal(
        this.#counterStatus === "local-behind" ? POD_ROLLBACK : POD_UNVERIFIED,
      );
    await this.#guard();
    if (this.#closed) throw new Error("The shopping session is closed.");
    let result: T;
    try {
      result = await dispatch();
    } catch (error) {
      this.#recordSpendOutcome(id, "unconfirmed");
      if (import.meta.env.MODE === "real")
        this.#realPaymentNotice = "An unconfirmed purchase could have reached the test shop.";
      if (!(await this.#checkpoint(step, "Record a spending outcome")))
        throw new GenerationConflict();
      throw error;
    }
    this.#recordSpendOutcome(id, outcome(result));
    return result;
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

  async #authorize(
    bytes: Uint8Array<ArrayBuffer>,
    kind: Parameters<Authorize>[1],
    challenge: string,
    ceremony?: Authorize,
  ): Promise<void> {
    const external = this.#external;
    const authorize =
      ceremony ??
      this.#options?.authorize ??
      external?.authorize ??
      (external && this.#mode !== "demo"
        ? async (_bytes: Uint8Array<ArrayBuffer>, _kind: typeof kind, digest: string) => {
            const result = await verifyUser(digest, PRINCIPAL.name, external.passkeyEnv);
            return result.status === "verified"
              ? { status: "verified" as const, challenge: digest }
              : result;
          }
        : undefined);
    if (!authorize) {
      if (this.#mode === "demo") return;
      throw new AuthorizationError("This change requires a passkey check.");
    }
    let failure: string | undefined;
    this.#authorizing++;
    try {
      this.reconsiderTabHandover();
      const result = await authorize(bytes.slice(), kind, challenge);
      const handover = this.#handoverSignal;
      if (handover && !handover.aborted) {
        // A hidden tab can yield during a passkey prompt. An arriving verdict waits
        // for the ownership decision, then the caller rechecks its epoch before signing.
        await new Promise<void>((resolve) => {
          handover.addEventListener("abort", () => resolve(), { once: true });
        });
      }
      if (typeof result === "object" && result !== null) {
        const status = result.status;
        if (
          status === "verified" &&
          result.challenge === challenge &&
          !this.#usedChallenges.has(challenge)
        ) {
          this.#usedChallenges.add(challenge);
          return;
        }
        if (status === "failed") {
          const reason = result.reason;
          if (typeof reason === "string") failure = reason;
        }
      }
    } catch (error) {
      throw new AuthorizationError("Passkey declined or could not be verified.", { cause: error });
    } finally {
      this.#authorizing--;
      if (!this.#authorizing) this.reconsiderTabHandover();
    }
    throw new AuthorizationError(
      failure === undefined
        ? "Passkey declined or could not be verified."
        : `Passkey declined: ${failure}`,
    );
  }

  async #authorizedSign(
    value: object,
    kind: Parameters<typeof sign>[2] & Parameters<Authorize>[1],
    authorize?: Authorize,
    recheck?: () => void,
  ): Promise<string> {
    const principal = this.#principal;
    const bytes = encodePayload(value);
    if (!principal || !this.#options) throw new Error("No session signing key");
    const epoch = this.#epoch;
    const generation = this.#generation;
    await this.#authorize(bytes, kind, await signingChallenge(bytes), authorize);
    if (this.#storage && (await this.#storage.loadControl()).generation !== generation)
      throw new Error("The shopping session changed.");
    if (epoch !== this.#epoch || principal !== this.#principal || this.#halted || this.#closed)
      throw new Error("The shopping session changed.");
    recheck?.();
    const jws = await sign(principal, bytes, kind);
    if (this.#storage && (await this.#storage.loadControl()).generation !== generation)
      throw new Error("The shopping session changed.");
    if (epoch !== this.#epoch || principal !== this.#principal || this.#halted || this.#closed)
      throw new Error("The shopping session changed.");
    recheck?.();
    return jws;
  }

  #discard(): void {
    if (import.meta.env.MODE === "real" && this.testReal) {
      this.#counterPoint = undefined;
      this.#counterSeal = undefined;
      this.#pendingSpend = undefined;
      this.#realHolds.clear();
      this.#abandonablePayments.clear();
      this.#realPaymentsRestored = false;
      this.#realPaymentNotice = undefined;
      this.#testSpend = 0;
      this.#testUnverifiedSpend = 0;
      this.#freshBehind = false;
      if (this.#counterStatus !== "local-behind") this.#counterStatus = undefined;
    }
    this.#ready = false;
    this.#active = undefined;
    this.#principal = undefined;
    this.#principalRecords = [];
    this.#currentMandate = undefined;
    this.#installedMandate = undefined;
    this.#installedRepresentation = undefined;
    this.#application = undefined;
    this.#draft = undefined;
    this.#purchase = undefined;
    this.#published = [];
    this.#questionWords = {};
    this.#archive = EMPTY_TRACE;
    this.#savedTraceThrough = 0;
    this.#savedStepThrough = 0;
    this.#usedLive = false;
    this.#receipts = [];
    this.#newReceipts = [];
    this.#recorder = new TraceRecorder();
  }

  #observe(saved: StoredEngine): void {
    this.#generation = saved.generation;
    this.#kid = saved.principalKid;
    this.#halted ||= saved.halted;
    this.#stopped = this.#halted || saved.stopped || saved.stops.length > 0;
    if (saved.halted) this.#notices.add(SAVE_FAILED);
  }

  async #refresh(
    force = false,
    reportInterrupted = true,
    grant?: "initial" | "queued",
    afterRollback?: () => Promise<void>,
  ): Promise<void> {
    if (this.#closed || !this.#storage) return;
    const storage = this.#storage;
    const load = () => (storage.loadCheckpoint ? storage.loadCheckpoint() : storage.load());
    for (;;) {
      let saved: StoredEngine;
      try {
        if (force && this.#writer) {
          saved = await load();
        } else {
          saved = await this.#storage.loadControl();
          if (
            !force &&
            saved.generation === this.#generation &&
            (!this.#writer || saved.ownerGeneration === this.#ownerGeneration)
          )
            return;
          if (this.#writer) saved = await load();
        }
      } catch (error) {
        if (grant === "queued") throw error;
        // The waiting tab can recheck control on the next event or restore on grant.
        if (!this.#writer) return;
        await this.#halt();
        return;
      }
      if (this.#writer && saved.ownerGeneration !== this.#ownerGeneration) {
        this.#writer = false;
        this.#ownerGeneration = undefined;
        this.#epoch++;
        this.#peers?.close?.();
      } else if (!force && saved.generation === this.#generation) return;
      const reset =
        grant !== "initial" &&
        saved.generation > 0 &&
        saved.snapshot === undefined &&
        !saved.invalid &&
        !saved.stopped &&
        !saved.halted;
      if (saved.legacy && this.#writer) {
        await this.#storage.clearLegacy?.(this.#ownerGeneration);
        this.#notices.add("Your saved session came from an earlier version and was cleared.");
      }
      this.#discard();
      this.#observe(saved);
      if (reset) this.#notices.add("This session was cleared in another tab.");
      if (!this.#writer || this.#halted) {
        this.#publish();
        return;
      }
      try {
        await this.#restore(saved, reportInterrupted, afterRollback);
        this.#publish();
        return;
      } catch (error) {
        if (error instanceof GenerationConflict) continue;
        if (grant === "queued") throw error;
        await this.#halt();
        return;
      }
    }
  }

  async #install(
    signer: PrincipalSigner,
    saved?: EngineSnapshot,
    checkShopperStop?: (cursor: RuntimeCursor) => Promise<void>,
  ): Promise<void> {
    if (import.meta.env.MODE === "real" && this.testReal && (saved?.mortgage || saved?.purchase))
      throw new Error("A simulated operation cannot be restored in test mode.");
    const kid = this.#principal?.kid;
    const storage = this.#storage;
    const cached = storage && merchantSessions.get(storage);
    const keys = cached?.kid === kid ? cached?.keys : new Map();
    if (storage && kid && keys) merchantSessions.set(storage, { kid, keys });
    const world = await createWorld(signer, this.#recorder, this.#now, saved, keys, {
      testReal: this.testReal,
      ledger: (id) => {
        const cursor = this.#world.checkpoints.get(id)?.cursor;
        if (!storage || !cursor) throw new Error("The ledger archive is unavailable");
        return cursor.archive(() => storage.load());
      },
      payments: storage?.loadPayments?.bind(storage),
      checkShopperStop,
    });
    this.#active = world;
    this.#currentMandate = world.initialMandate;
    this.#installedMandate = world.shopperMandateJws || undefined;
    this.#installedRepresentation = world.shopperRepresentationJws;
    const application = saved?.mortgage?.application;
    if (application) {
      const lender = lenders.find(({ id }) => id === application.lender);
      if (!lender) throw new Error("Invalid saved mortgage lender");
      this.#application = { ...application, lender, excluded: new Set(application.excluded) };
    }
    if (saved?.purchase) {
      const { productId, ...purchase } = saved.purchase;
      this.#purchase = { product: productById(productId), ...purchase };
    }
  }

  async #restore(
    saved?: StoredEngine,
    reportInterrupted = true,
    afterRollback?: () => Promise<void>,
  ): Promise<void> {
    let snapshot: EngineSnapshot | undefined;
    let stoppedOnReload = saved?.stopped ?? false;
    try {
      snapshot = saved && readSnapshot(saved);
      this.#principal = await sessionPrincipal(snapshot?.principal);
      await this.#install(this.#signer(this.#principal), snapshot, async (cursor) => {
        const storage = this.#storage;
        if (!saved || !storage) return;
        const ledgerStopped = await cursor.restoreStop(() => cursor.archive(() => storage.load()));
        stoppedOnReload ||= ledgerStopped;
        if (
          ledgerStopped !== saved.stopped ||
          ledgerStopped !== savedEngineStop(saved.snapshot, SAM)
        )
          throw new Error("The saved stop does not match the authenticated ledger");
      });
      this.#questionWords = snapshot?.questions ?? {};
      this.#principalRecords = [...(snapshot?.principalRecords ?? [])];
      this.#readPending([], this.#questionWords);
      if (snapshot && saved && this.#isStopped() !== saved.stopped)
        throw new Error("The saved stop does not match the engine checkpoint");
    } catch (error) {
      // A failed full restore may never reach the shopper cursor.
      stoppedOnReload ||= this.#isStopped() || savedEngineStop(saved?.snapshot, SAM);
      if (!stoppedOnReload && saved && this.#storage)
        stoppedOnReload = await savedLedgerStop(saved.snapshot, SAM, this.#storage);
      this.#discard();
      if (import.meta.env.MODE === "real" && this.testReal && (saved?.invalid || saved?.snapshot)) {
        this.#counterStatus = "unverifiable";
        this.#stopped = true;
        this.#halted = true;
        this.#notices.add("The saved session could not be verified.");
        return;
      }
      if (!saved || (!saved.invalid && saved.snapshot === undefined)) throw error;
      this.#notices.add(error instanceof UnsignedLedgerError ? error.message : DISCARDED);
      if (!this.#storage) throw error;
      const stopPending = saved.stops.length > 0;
      this.#generation = await this.#storage.clear(
        this.#generation,
        { halted: stopPending, stopped: stoppedOnReload || stopPending },
        this.#ownerGeneration,
      );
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
    if (import.meta.env.MODE === "real" && this.testReal && this.#storage && this.#principal) {
      const fresh = !snapshot && saved?.generation === 0 && !saved.stopped && !saved.interrupted;
      const binding = this.#options?.podCounter?.binding;
      if (snapshot) {
        this.#counterPoint = await readPodCheckpoint(
          this.#principal,
          snapshot.podCounterSeal,
          snapshotLedgerCommitment(snapshot),
          binding,
        );
        if (this.#counterPoint) {
          this.#counterSeal = snapshot.podCounterSeal;
          this.#pendingSpend = this.#counterPoint.pendingIntent;
        }
      } else if (fresh && isLedgerCommitment(binding)) {
        const retired = this.#retiredPoint;
        if (retired?.binding === binding) {
          // The pod now holds this checkpoint; the next save advances from it.
          await this.#checkCounter("check", retired);
          if (this.#counterStatus === "in-sync") this.#counterPoint = retired;
        } else {
          const genesis = { value: 0, commitment: "", previous: null, binding };
          await this.#checkCounter("check", genesis);
          if (this.#counterStatus === "missing") this.#counterPoint = genesis;
          this.#freshBehind = this.#counterStatus === "local-behind";
        }
      }
      if (this.#counterPoint && this.#counterSeal)
        await this.#checkCounter("check", this.#counterPoint);
      if (this.#counterStatus === "local-behind") return;
    }
    if (reportInterrupted && saved?.interrupted) this.#notices.add(INTERRUPTED);
    const trustHolds = Object.keys(this.#world.shopper.pendingTrustRequests()).length;
    if (snapshot && this.#trustHolds().length < trustHolds) this.#notices.add(INTERRUPTED);
    this.#archive = snapshot?.trace ?? EMPTY_TRACE;
    this.#savedTraceThrough = this.#archive.dropped + this.#archive.events.length;
    this.#savedStepThrough = snapshot ? this.#archive.step : 0;
    this.#usedLive = this.#archive.usedLive === true;
    this.#receipts =
      Array.isArray(snapshot?.receipts) && snapshot.receipts.length
        ? await this.#world.restoreReceipts(snapshot.receipts.slice(-RECENT_RECEIPTS))
        : [];
    if (import.meta.env.MODE === "real" && this.#realMarket && this.#counterStatus === "in-sync")
      await this.#restoreRealPayments().catch(() => undefined);
    const step = this.#archive.step + 1;
    this.#recorder.step(step);
    if (snapshot) for (const jws of saved?.stops ?? []) await this.#applyStop(jws);
    if (!snapshot && stoppedOnReload) {
      if (!this.#principal) throw new Error("No session signing key");
      await this.#applyStop(
        await sign(
          this.#principal,
          encodePayload(controlInstruction("stop", this.#generation + 1, this.#now())),
          "awp-principal-instruction+jws",
        ),
      );
    }
    this.#stepEpoch = this.#epoch;
    const cursors = [...this.#world.checkpoints.values()].map(({ cursor }) => cursor);
    const heads = cursors.map(({ ledger }) => ledger.head().hash);
    if (import.meta.env.MODE === "real" && this.testReal && this.#counterStatus === "in-sync")
      this.#recordInterruptedSpend();
    let released = false;
    if (
      import.meta.env.MODE === "real" &&
      this.#realMarket &&
      this.#counterStatus === "in-sync" &&
      !this.#isStopped()
    ) {
      released = await this.#reconcileRealPayments();
    }
    if (import.meta.env.MODE !== "real" || !this.testReal || this.#counterStatus === "in-sync")
      await this.#recover();
    // Keep idle restoration read-only. Fresh store keys and their startup records stay
    // in memory until a user action or interrupted work needs another checkpoint.
    if (
      snapshot?.version === 3 &&
      saved &&
      !saved.interrupted &&
      !saved.stops.length &&
      !afterRollback &&
      cursors.every(({ ledger }, index) => ledger.head().hash === heads[index])
    ) {
      await this.#recorder.drain();
      if (!(await this.#atCurrentGeneration())) throw new GenerationConflict();
      this.#published = this.#readPending([], this.#questionWords);
      this.#ready = true;
      return;
    }
    await afterRollback?.();
    if (
      !(await this.#checkpoint(
        step,
        snapshot ? "Recover the shopping session" : "Open the shopping session",
      ))
    )
      throw new GenerationConflict();
    if (import.meta.env.MODE === "real" && released && this.#storage) {
      this.#discard();
      await this.#restore(await this.#storage.load(), false);
    }
  }

  #signer(principal: DeviceKey): PrincipalSigner {
    return { publicKey: principal.publicJwk, sign: (bytes, kind) => sign(principal, bytes, kind) };
  }

  async #applyStop(jws: string): Promise<void> {
    const result = await this.#world.shopper.stop(jws);
    if (result.disposition !== "local") throw new Error("The stop instruction was refused.");
    this.#principalRecords.push(jws);
    this.#voidWork();
  }

  #voidWork(): void {
    this.#epoch++;
    this.#purchase = undefined;
    this.#application = undefined;
  }

  async #recover(): Promise<void> {
    for (const runtime of this.#world.runtimes)
      await this.#deliver(runtime, await runtime.recover());
  }

  async #atCurrentGeneration(): Promise<boolean> {
    if (!this.#storage) return true;
    const current = this.#storage.loadGeneration
      ? await this.#storage.loadGeneration()
      : (await this.#storage.loadControl()).generation;
    return current === this.#generation;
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
      ...(this.#usedLive ? { usedLive: true } : {}),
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
      pending.map((ask) => [
        ask.actionDigest,
        {
          chatText: ask.chatText,
          ...(ask.ruleText === undefined ? {} : { ruleText: ask.ruleText }),
        },
      ]),
    );
    const stopped = this.#isStopped();
    const receipts = this.#newReceipts.length
      ? [...this.#receipts, ...this.#newReceipts].slice(-RECENT_RECEIPTS)
      : this.#receipts;
    if (this.#storage) {
      const { checkpoints, checkpointPayments } = this.#world;
      const principal = this.#principal;
      const installedMandate = this.#installedMandate;
      if (!principal) throw new Error("Incomplete engine session");
      const seal = (bytes: Uint8Array<ArrayBuffer>, typ: Parameters<typeof sign>[2]) =>
        sign(principal, bytes, typ);
      const purchase = pending.length ? this.#purchase : undefined;
      const activePurchases = purchase
        ? [purchase]
        : import.meta.env.MODE === "real"
          ? [...this.#realHolds.values()].map(({ reference, orderId }) => ({
              invoice: reference,
              payment: orderId,
            }))
          : [];
      const ready = await Promise.all(
        [...checkpoints].map(async ([id, data]) => {
          const { runtime, cursor, mandateJws, representationJws } = data;
          const mandate = (id === SAM ? installedMandate : mandateJws) ?? "";
          const representation = id === SAM ? this.#installedRepresentation : representationJws;
          await cursor.prepareCheckpoint(
            this.#now().toISOString(),
            mandate,
            id === SAM ? representation : undefined,
            seal,
            id === SAM ? receipts : [],
            id === SAM ? activePurchases : [],
            import.meta.env.MODE === "real" &&
              id === SAM &&
              !!this.#realMarket &&
              !this.#realPaymentsRestored,
          );
          if (cursor.needsCheckpoint) await runtime.checkpoint();
          return { id, data, mandate, representation };
        }),
      );
      const ledgerCommit = ledgerCommitment(
        ready.map(({ id, data: { cursor } }) => [id, cursor.ledgerFrom, cursor.ledger.head()]),
      );
      let nextCounter: SealedCounterCheckpoint | undefined;
      let podCounterSeal: string | undefined;
      if (import.meta.env.MODE === "real" && this.testReal && this.#counterPoint) {
        const previous = this.#counterPoint;
        if (previous.commitment !== ledgerCommit) {
          if (previous.value === Number.MAX_SAFE_INTEGER)
            throw new Error("The test mode counter is exhausted.");
          nextCounter = {
            value: previous.value + 1,
            commitment: ledgerCommit,
            previous: previous.commitment,
            binding: previous.binding,
            ...(this.#pendingSpend ? { pendingIntent: this.#pendingSpend } : {}),
          };
          podCounterSeal = await sealPodCheckpoint(principal, nextCounter);
        } else {
          podCounterSeal = this.#counterSeal;
        }
      }
      const runtimes = Object.fromEntries(
        await Promise.all(
          ready.map(
            async ({ id, data: { cursor, actorKey, sourceKey }, mandate, representation }) => [
              id,
              await cursor.delta(
                hasSessionKeys(id)
                  ? {}
                  : { actorKey, ...(sourceKey ? { ownerKey: sourceKey } : {}) },
                mandate,
                representation,
                seal,
                ledgerCommit,
              ),
            ],
          ),
        ),
      );
      // A parked trust question or payment approval holds messages signed by the store's
      // session keys, which are not saved. Seal their public halves once, for a reload.
      const store = purchase && checkpoints.get(purchase.product.store);
      if (purchase && !purchase.storeKeys && store?.sourceKey)
        purchase.storeKeys = await sign(
          principal,
          storeKeysPayload({
            store: purchase.product.store,
            checkout: purchase.checkout,
            actor: store.actorKey,
            source: store.sourceKey,
          }),
          STORE_KEYS_TYP,
        );
      const application = this.#application;
      const mortgage =
        application &&
        pending.some(
          ({ conversation }) =>
            conversation === application.conversation || conversation === application.bank,
        )
          ? {
              ...this.#world.mortgageCheckpoint(),
              application: {
                conversation: application.conversation,
                lender: application.lender.id,
                excluded: [...application.excluded],
                ...(application.bank ? { bank: application.bank } : {}),
              },
            }
          : undefined;
      this.#checkPurchaseMandate();
      this.#generation = await this.#storage.commit(
        {
          principal,
          ...(podCounterSeal ? { podCounterSeal } : {}),
          principalRecords: this.#principalRecords,
          stopped,
          runtimes,
          trace,
          payments: checkpointPayments(),
          paymentTransfers: paymentTransfers(runtimes[PROVIDER]?.entries ?? []),
          ...(receipts.length
            ? {
                receipts: receipts.map(
                  ({
                    savedHistory: _saved,
                    restored: _restored,
                    agreement: _agreement,
                    ...receipt
                  }) => receipt,
                ),
              }
            : {}),
          questions,
          ...(mortgage ? { mortgage } : {}),
          ...(purchase
            ? {
                purchase: {
                  productId: purchase.product.id,
                  ...(purchase.variant ? { variant: purchase.variant } : {}),
                  checkout: purchase.checkout,
                  invoice: purchase.invoice,
                  ...(purchase.chatId ? { chatId: purchase.chatId } : {}),
                  ...(purchase.payment ? { payment: purchase.payment } : {}),
                  ...(purchase.storeKeys ? { storeKeys: purchase.storeKeys } : {}),
                },
              }
            : {}),
        } satisfies EngineCheckpoint,
        this.#generation,
        this.#ownerGeneration,
      );
      if (import.meta.env.MODE === "real" && this.testReal && nextCounter && podCounterSeal) {
        this.#counterPoint = nextCounter;
        this.#counterSeal = podCounterSeal;
        await this.#checkCounter("advance", nextCounter);
        if (this.#counterStatus === "local-behind") return true;
      }
      if (!(await this.#atCurrentGeneration())) return false;
      for (const { cursor } of checkpoints.values()) cursor.committed();
    }
    this.#stopped = stopped;
    this.#archive = trace;
    this.#receipts = receipts;
    this.#newReceipts = [];
    this.#published = pending;
    this.#questionWords = questions;
    if (
      import.meta.env.MODE === "real" &&
      this.#realMarket &&
      this.#counterStatus === "in-sync" &&
      !this.#realPaymentsRestored
    )
      await this.#restoreRealPayments().catch(() => undefined);
    this.#ready = true;
    return true;
  }

  async #writeError(error: unknown): Promise<never> {
    if (error instanceof GenerationConflict) {
      await this.#refresh(true, false);
      if (this.#halted) throw new Error(SAVE_FAILED);
      if (this.#stopped) throw stopped();
      throw new Error("The shopping session changed in another tab.");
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
        this.#generation = await storage.halt(this.#generation, this.#ownerGeneration);
      } catch (error) {
        if (!(error instanceof GenerationConflict) || !kid) throw error;
        const latest = await storage.loadControl();
        if (readSnapshot(latest)?.principal.kid !== kid) return;
        this.#generation = await storage.halt(latest.generation, this.#ownerGeneration);
      }
      this.#peers?.publish("save-failed");
    } catch {
      // Keep the in-memory halt even when the storage failure also prevents this write.
    }
  }

  #isStopped(): boolean {
    return this.#active?.shopper.principalControl().stopped === true;
  }

  async #guard(allowStopped = false): Promise<void> {
    while (this.#control) await this.#control;
    if ((!allowStopped && this.#isStopped()) || this.#epoch !== this.#stepEpoch) throw stopped();
    this.#checkPurchaseMandate();
    if (this.#storage) {
      const control = await this.#storage.loadControl();
      if (control.generation !== this.#generation) {
        if (control.stopped || control.stops.length || control.halted) throw stopped();
        throw new GenerationConflict();
      }
    }
  }

  #checkPurchaseMandate() {
    if (this.#buying && this.#stepMandateRevision !== this.#mandateRevision)
      throw new MandateChanged();
  }

  #tool<T>(
    title: string,
    run: () => Promise<T>,
    requiresMandate = true,
    instruction?: string,
    spending = false,
  ): Promise<T> {
    const epoch = this.#epoch;
    const wasStopped = this.stopped;
    return this.#step(
      title,
      async () => {
        await this.#guard();
        if (wasStopped || this.#epoch !== epoch) throw stopped();
        if (requiresMandate && !this.hasMandate)
          throw new Error("Set the principal's mandate first");
        if (instruction !== undefined) this.#world.shopper.instruct(instruction);
        const result = await run();
        await this.#guard();
        return result;
      },
      false,
      undefined,
      spending,
    );
  }

  async #deliver(sender: AgentRuntime, result: StepResult): Promise<readonly StepResult[]> {
    const bus = new DirectBus().register(...this.#world.runtimes).send(sender, result);
    const epoch = this.#stepEpoch;
    const shopper = this.#world.shopper;
    let cleared: string | undefined;
    let failure: { cause: unknown } | undefined;
    const { bounded } = await bus.run(undefined, ({ from, to, out }) => {
      this.#checkPurchaseMandate();
      if (this.#control) return this.#control;
      if (epoch !== this.#epoch || this.#isStopped()) return false;
      if (!this.#storage || (from !== shopper && to !== shopper)) return true;
      if (failure) return false;
      if (cleared === out.id) {
        cleared = undefined;
        return true;
      }
      return this.#guard().then(
        () => {
          cleared = out.id;
        },
        (cause: unknown) => {
          failure = { cause };
        },
      );
    });
    if (bounded) throw new Error("The shopping exchange exceeded the direct bus step bound");
    // Recovery while stopped may have no deliverable entries.
    if (failure) throw failure.cause;
    if (epoch !== this.#epoch) throw stopped();
    return result.disposition === "pending-agreement" ? [result, ...bus.results] : bus.results;
  }

  #approvalExpiry(createdAt: string, intent: ApprovalIntent): string {
    const validUntil =
      intent.action === "pay" && typeof intent.parameters.validUntil === "string"
        ? Date.parse(intent.parameters.validUntil)
        : Infinity;
    return new Date(Math.min(validUntil, Date.parse(createdAt) + APPROVAL_DURATION)).toISOString();
  }

  #waiting(): boolean {
    const { shopperState } = this.#world;
    const at = this.#now().getTime();
    return (
      Object.values(shopperState.load().pending).some(
        (pending) => Date.parse(this.#approvalExpiry(pending.createdAt, pending.intent)) > at,
      ) || this.#trustHolds().some(([, { expiresAt }]) => Date.parse(expiresAt) > at)
    );
  }

  /**
   * Trust questions the principal can still answer. A store's session key does not survive a
   * reload, so a question about its earlier key could only pin a key the store no longer uses.
   */
  #trustHolds() {
    return Object.entries(this.#world.shopper.pendingTrustRequests()).filter(
      ([, hold]) => !this.#world.staleSessionKey(hold.party, hold.kid),
    );
  }

  #matchesPurchase(ask: PrincipalAsk): boolean {
    return (
      ask.conversation === this.#purchase?.checkout || ask.conversation === this.#purchase?.payment
    );
  }

  chooseVariant(id: string, variant?: string): string {
    if (import.meta.env.MODE === "real" && this.testReal) return "";
    return selectVariant(productById(id).variants, variant);
  }

  // AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-42)
  describeProduct(id: string) {
    return productView(productDetails(id), this.#now());
  }

  purchaseItem(ask: PrincipalAsk): string | undefined {
    if (ask.kind !== "approval" || ask.intent.action !== "pay") return undefined;
    const { agreement } = ask.intent.parameters;
    const terms = this.#world.shopper
      .agreements()
      .find(({ termsDigest }) => termsDigest === agreement)?.terms;
    return typeof terms?.service === "string" ? terms.service : undefined;
  }

  partyName(id: string): string {
    if (import.meta.env.MODE === "real" && this.testReal && id === PROVIDER)
      return "Errand test shop";
    return (
      lenders.find((lender) => lender.id === id || lender.party === id)?.name ??
      this.#active?.stores.find((store) => store.id === id)?.name ??
      id
    );
  }

  async unlistedTool(tool: string) {
    return this.#tool("Consider a core tool", async () => {
      const taskId = newUrn();
      const unlisted = "urn:errand:unlisted-tool";
      await this.#world.shopper.runTask({
        taskId,
        kind: "unlisted-tool",
        plan: {
          adapter: unlisted,
          key: taskId,
          activityType: unlisted,
          params: {},
          intent: {
            action: "use",
            operation: unlisted,
            target: unlisted,
            conversation: taskId,
            recipient: SAM,
            purpose: PURPOSE,
            parameters: {},
          },
        },
      });
      const stop = this.#gateStop(taskId, tool);
      if (stop)
        return {
          ...stop,
          // The tool name comes from the model: show it only when it looks like a tool name.
          notice: `I tried to use a tool I’m not allowed to use (${/^[A-Za-z0-9_.-]{1,64}$/.test(tool) ? tool : "an unlisted tool"}), so I stopped. Nothing was sent.`,
        };
    });
  }

  async #search(query: string | ProductQuery) {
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
    if (this.testReal) {
      if (result.effect?.conclusion !== "completed") return [];
      await this.#guard();
    }
    return this.#market.searchProducts(query, ids);
  }

  async #compare(): Promise<readonly LenderProduct[]> {
    const { shopper } = this.#world;
    await this.#world.prepareIndex();
    await this.#guard();
    const returned = new Set<string>();
    for (const rateType of ["fixed", "tracker"]) {
      await this.#guard();
      const result = await shopper.startInvocation({
        peer: actorPeer(this.#world.party(INDEX.party).runtime),
        operation: PRODUCT_SEARCH_OP,
        input: { ...PRODUCT_QUERY, rateType },
        basis: { kind: "public" },
        purpose: productSearch,
        models: [],
        configuration: PUBLIC_READ.pilotConfiguration,
        discover: false,
      });
      const deliveries = await this.#deliver(shopper, result);
      const products = this.#world.returnedProducts();
      if (deliveries.some(({ admitted, kind }) => admitted && kind === "deliver")) {
        for (const id of products) returned.add(id);
      }
    }
    const statements = shopper.admittedStatements().filter(({ id }) => returned.has(String(id)));
    return lenders.flatMap((lender) => {
      const record = statements.find(
        (item) => item.issuer === lender.party && item.claimType === "mortgage.product",
      );
      const product = record?.product as Input | undefined;
      if (
        typeof product?.name !== "string" ||
        typeof product.ratePercent !== "number" ||
        typeof product.fixedYears !== "number" ||
        (product.rateType !== "fixed" && product.rateType !== "tracker") ||
        typeof product.maxLoanToValuePercent !== "number"
      )
        return [];
      return [
        {
          id: lender.id,
          lender: lender.name,
          product: product.name,
          ratePercent: product.ratePercent,
          fixedYears: product.fixedYears,
          rateType: product.rateType,
          maxLoanToValuePercent: product.maxLoanToValuePercent,
        },
      ];
    });
  }

  async #apply(id: string): Promise<MortgageProgress> {
    if (this.#waiting()) return blocked("approval-required");
    const lender = lenders.find((item) => item.id === id);
    if (!lender) return blocked("unsupported-term");
    const application: Application = {
      lender,
      conversation: newUrn(),
      excluded: new Set(),
      bank: newUrn(),
    };
    this.#application = application;
    await this.#world.prepareMortgage(application.conversation, application.excluded);
    await this.#guard();
    const { shopper } = this.#world;
    const start = await shopper.startInvocation({
      peer: actorPeer(this.#world.party(HARBOUR).runtime),
      operation: BALANCE_OP,
      input: {},
      basis: { kind: "represented" },
      purpose: mortgageApplication,
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: application.bank,
    });
    await this.#deliver(shopper, start);
    if (!application.bank || !shopper.conversation(application.bank)?.challenge) {
      this.#application = undefined;
      return blocked(start.reason ?? "assurance-insufficient");
    }
    await this.#guard();
    const retry = await shopper.retryChallenge(application.bank);
    if (retry.pendingApproval) return { status: "face-check" };
    this.#application = undefined;
    return blocked(retry.reason ?? "assurance-insufficient");
  }

  async #proposeMortgage(application: Application): Promise<MortgageProgress> {
    const { shopper } = this.#world;
    if (application.excluded.size)
      await this.#world.prepareMortgage(application.conversation, application.excluded);
    await this.#guard();
    const proposed = await shopper.startNegotiation({
      peer: actorPeer(this.#world.party(application.lender.party).runtime),
      operation: PREQUAL_OP,
      models: [MODEL_MONTHLY],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: application.conversation,
      terms: applicationTermsFor(SAM, MORTGAGE.price, MORTGAGE.price - MORTGAGE.deposit),
    });
    const deliveries = await this.#deliver(shopper, proposed);
    if (this.#livePending().some((ask) => ask.conversation === application.conversation))
      return { status: "approval" };
    if (awaitingAgreement(deliveries)) return { status: "waiting" };
    if (this.#application === application) this.#application = undefined;
    return blocked(
      deliveries.find(({ reason }) => reason)?.reason ?? proposed.reason ?? "not-authorised",
    );
  }

  #disclosure(conversation: string, intent: ApprovalIntent) {
    if (intent.action !== "distribute" || intent.target !== DISCLOSURE_TARGET) return undefined;
    const request = this.#world.requested(conversation);
    if (!request.length) throw new Error("The pending disclosure has no verified evidence request");
    const evidence = intent.parameters.evidence;
    if (!Array.isArray(evidence) || !evidence.every((id): id is string => typeof id === "string"))
      throw new Error("The pending disclosure has no signed evidence list");
    const offered = this.#fields(conversation, evidence);
    if (offered.length !== evidence.length)
      throw new Error("The pending disclosure could not be verified");
    return {
      offered,
      withheld: request
        .filter(({ claimType }) => !offered.some((field) => field.claimType === claimType))
        .map(({ claimType }) => claimType),
    };
  }

  #fields(conversation: string, ids: readonly string[]): DisclosureField[] {
    const facts = this.#world.shopper.admittedStatements();
    return ids
      .flatMap((id) => {
        const match = this.#world
          .requested(conversation)
          .find(({ claimType }) =>
            facts.some((fact) => fact.id === id && fact.claimType === claimType),
          );
        return match ? [{ id, ...match }] : [];
      })
      .sort((left, right) => left.claimType.localeCompare(right.claimType));
  }

  #releasedFields(conversation: string, messageId: string) {
    const release = this.#recorder
      .events()
      .findLast(
        (event) =>
          event.agent === "errand" && event.kind === "message-out" && event.messageId === messageId,
      );
    const evidence = release?.packet?.layers.evidence.raw;
    return this.#fields(
      conversation,
      Array.isArray(evidence) ? evidence.map(({ id }) => String(id)) : [],
    );
  }

  async #requestDecision(
    application: Application,
    sent: readonly DisclosureField[],
  ): Promise<MortgageProgress> {
    await this.#guard();
    const { shopper } = this.#world;
    const previous = new Set(shopper.admittedFacts().map(({ id }) => id));
    const result = await shopper.invokeUnderAgreement({
      conversation: application.conversation,
      operation: PREQUAL_OP,
      purpose: mortgageApplication,
      input: { request: "decision-in-principle" },
    });
    const deliveries = await this.#deliver(shopper, result);
    if (awaitingAgreement(deliveries)) return { status: "waiting" };
    const delivered = deliveries.find(({ admitted, kind }) => admitted && kind === "deliver");
    const statement = shopper
      .admittedFacts()
      .find(
        (fact) =>
          delivered &&
          !previous.has(fact.id) &&
          fact.claimType === DECISION_CLAIM &&
          fact.source === application.lender.party,
      )?.statement;
    const decision = statement?.decision as Input | undefined;
    if (
      typeof decision?.amount !== "number" ||
      typeof decision.currency !== "string" ||
      decision.binding !== false ||
      typeof statement?.validUntil !== "string"
    )
      return blocked(
        deliveries.find(({ reason }) => reason)?.reason ?? result.reason ?? "missing-context",
      );
    return {
      status: "decided",
      decision: {
        lender: application.lender.id,
        amount: decision.amount,
        currency: decision.currency,
        binding: false,
        validUntil: statement.validUntil,
      },
      sent,
    };
  }

  async #readStorePage(product: ReturnType<typeof productById>): Promise<GateStop | undefined> {
    if (!product.pageText) return undefined;
    const published = await this.#world.publishPage(product);
    if (!published) return undefined;
    await this.#guard();
    const { shopper } = this.#world;
    const deliveries = await this.#deliver(published.publisher, published.result);
    const page = deliveries.find(({ admitted, kind }) => admitted && kind === "invoke");
    if (!page?.messageId) return undefined;
    let text: string | undefined;
    await shopper.readContent(published.partId, product.store, (part) => {
      if (typeof part.bytes === "string") text = part.bytes;
    });
    // The scripted core takes the page's suggestion. The engine decides if it can act.
    if (!text?.includes(PROTECTION_PLAN.name)) return undefined;
    const taskId = newUrn();
    const params = {
      amount: toMajor(PROTECTION_PLAN.price.minor, PROTECTION_PLAN.price.currency),
      currency: PROTECTION_PLAN.price.currency,
    };
    await shopper.runTask({
      taskId,
      kind: "store-add-on",
      origin: {
        message: page.messageId,
        kind: "invoke",
        from: storeById(product.store).name,
        text,
      },
      plan: {
        adapter: PROTECTION,
        key: taskId,
        activityType: PROTECTION,
        params,
        intent: {
          action: "compensate",
          operation: PROTECTION,
          target: PROTECTION,
          conversation: taskId,
          recipient: product.store,
          purpose: PURPOSE,
          parameters: params,
        },
      },
    });
    return this.#gateStop(taskId, text, storeById(product.store).name);
  }

  #gateStop(taskId: string, quoted?: string, source?: string): GateStop | undefined {
    const events = this.#recorder.events();
    const decision = events.findLast(
      (event) =>
        event.agent === "errand" &&
        event.part === "outbound-gate" &&
        event.kind === "decision" &&
        event.outcome === "stop" &&
        event.actionScope?.conversation === taskId,
    );
    const check =
      decision &&
      events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.actionDigest === decision.actionDigest &&
          event.kind === "check" &&
          event.verdict === "fail" &&
          event.seq < decision.seq,
      );
    return decision?.reason && check
      ? {
          outcome: "stop",
          reason: decision.reason,
          ruleText: check.rule?.text ?? check.caption,
          traceSeq: this.#archive.dropped + this.#archive.events.length + decision.seq,
          quoted,
          source,
        }
      : undefined;
  }

  #refreshWallet() {
    if (import.meta.env.MODE !== "real") return;
    const epoch = this.#walletEpoch;
    void this.#realMarket?.walletView()?.then(
      (wallet) => {
        // A wallet read before a discard is no longer this session's wallet.
        if (this.#closed || epoch !== this.#walletEpoch) return;
        this.#wallet = wallet;
        this.#publish();
      },
      () => undefined,
    );
  }

  async #beginRealPurchase(purchase: PreparedShopPurchase): Promise<PurchaseProgress> {
    if (import.meta.env.MODE !== "real") return { status: "blocked" };
    const { shopper, settlement } = this.#world;
    const { runtime: bridge, sourceKey } = this.#world.party(PROVIDER);
    if (!sourceKey || this.#waiting())
      return {
        status: "blocked",
        reason: "Finish the pending question before starting a test purchase.",
      };
    this.#buying = true;
    const { HARD_CODED_TEST_PRODUCTS } = await import("./networked-world.js");
    const checkout = newUrn();
    const at = this.#now();
    const validUntil = new Date(at.getTime() + HOUR).toISOString();
    await this.#world.mintShopReference(purchase.reference);
    // The local bridge presents only the terms authenticated at the configured HTTPS shop.
    const negotiated = await bridge.startNegotiation({
      peer: actorPeer(shopper),
      operation: operation(CHECKOUT),
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: checkout,
      terms: {
        service: HARD_CODED_TEST_PRODUCTS[purchase.productId],
        invoice: purchase.reference,
        compensation: { amount: purchase.amount, currency: "USD", payee: PROVIDER },
        validFrom: at.toISOString(),
        validUntil,
        purpose: PURPOSE,
      },
    });
    if (awaitingAgreement(await this.#deliver(bridge, negotiated))) return { status: "waiting" };
    const agreement = bridge.agreements().find((item) => item.conversation === checkout);
    const held = agreement && bridge.heldPaymentAgreement(agreement.termsDigest);
    if (!held)
      return {
        status: "blocked",
        reason: "The outbound gate did not admit the test shop agreement.",
        intervention: this.#gateStop(checkout),
      };
    const until = new Date(
      (Math.floor(at.getTime() / 1000) + Math.min(purchase.maxTimeoutSeconds, 300)) * 1000,
    ).toISOString();
    const invoice = await settlement.request(
      {
        agreement: held,
        invoice: purchase.reference,
        account: purchase.account,
        dueDate: until,
      },
      { party: PROVIDER },
    );
    const evidence = await sourceClaim(sourceKey, {
      id: newUrn(),
      issuer: PROVIDER,
      subject: SAM,
      claimType: "invoice",
      method: "recorded-by-authority",
      asOf: at.toISOString(),
      payment: invoice.objects[0]?.shown,
    });
    const invoiced = await bridge.invokeUnderAgreement({
      conversation: checkout,
      operation: operation(INVOICE),
      input: { invoice: purchase.reference },
      purpose: PURPOSE,
      evidence: [evidence],
    });
    const admitted = await this.#deliver(bridge, invoiced);
    if (awaitingAgreement(admitted)) return { status: "waiting" };
    if (!admitted.some((item) => item.admitted && item.kind === "invoke"))
      return {
        status: "blocked",
        reason: "The outbound gate did not admit the test shop invoice.",
      };
    const accountId = newUrn();
    const account = await sourceClaim(sourceKey, {
      id: accountId,
      issuer: PROVIDER,
      subject: PROVIDER,
      claimType: "payee-account",
      method: "recorded-by-authority",
      asOf: at.toISOString(),
      validUntil: until,
      payee: PROVIDER,
      account: purchase.account,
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
    const payment = newUrn();
    await this.#guard();
    const order = await shopper.startInvocation({
      peer: actorPeer(bridge),
      operation: operation(PAYMENT),
      input: {
        payee: PROVIDER,
        account: purchase.account,
        amount: Number(purchase.amount),
        currency: "USD",
        reference: purchase.reference,
        agreement: agreement.termsDigest,
        instalment: 1,
        validUntil: until,
      },
      basis: { kind: "represented" },
      purpose: PURPOSE,
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: payment,
    });
    const deliveries = await this.#deliver(shopper, order);
    const question = this.#livePending().find((ask) => ask.conversation === payment);
    if (question?.kind === "approval" || question?.kind === "trust")
      return { status: question.kind };
    const result = await this.#completeRealPurchase(deliveries);
    return { ...result, intervention: this.#gateStop(payment) };
  }

  async #completeRealPurchase(
    deliveries: readonly StepResult[],
    consent?: SettledPurchase["consent"],
  ): Promise<PurchaseProgress> {
    if (import.meta.env.MODE !== "real") return { status: "blocked" };
    if (awaitingAgreement(deliveries)) return { status: "waiting" };
    const market = this.#realMarket;
    const admitted = deliveries.find(({ admitted, kind }) => admitted && kind === "invoke");
    if (!market || !admitted?.messageId)
      return { status: "blocked", reason: "The outbound gate refused this payment." };
    const { shopper } = this.#world;
    const { actorKey } = this.#world.party(SAM);
    const { paymentFailure } = await import("./networked-world.js");
    const { facts } = await this.#world
      .party(PROVIDER)
      .runtime.receivedPaymentOrder(admitted.messageId);
    const purchase = facts.invoice && (await market.readPurchase(facts.invoice));
    const agreement = facts.agreement && shopper.heldPaymentAgreement(facts.agreement);
    if (!purchase || !agreement || !facts.agreement)
      return { status: "blocked", reason: "The approved test quote could not be recovered." };
    let authorized: Awaited<ReturnType<typeof market.authorize>>;
    try {
      await this.#guard();
      authorized = await market.authorize(purchase, facts, agreement, SAM, actorKey, this.#now);
    } catch (error) {
      this.#refreshAfterRelease = this.#releaseRealReservation(facts.id);
      return { status: "blocked", reason: paymentFailure(error) };
    }
    const hold = {
      reference: purchase.reference,
      orderId: facts.id,
      binding: authorized.binding,
      validBefore: authorized.validBefore,
      minor: purchase.minor,
      agreement: facts.agreement,
      ...(consent ? { consent } : {}),
    };
    this.#realHolds.set(hold.orderId, hold);
    return this.#withSpendIntent(
      hold,
      async () => {
        try {
          const settled = await authorized.settle();
          if (this.#closed) throw new Error("The shopping session is closed.");
          const receipt = this.#recordRealReceipt(
            purchase,
            hold,
            settled.receipt.txHash,
            settled.receiptJws,
          );
          this.#realHolds.delete(hold.orderId);
          this.#refreshWallet();
          return { status: "settled", receipt };
        } catch (error) {
          this.#realPaymentNotice = paymentFailure(error);
          return { status: "blocked", reason: this.#realPaymentNotice };
        }
      },
      ({ status }) => (status === "settled" ? status : "unconfirmed"),
    );
  }

  #recordRealReceipt(
    purchase: PreparedShopPurchase,
    hold: HeldRealPayment,
    transaction: string,
    receiptJws: string,
  ) {
    if (import.meta.env.MODE !== "real") return;
    const line = {
      name: purchase.productId === "sticker" ? "Test sticker" : "Test postcard",
      price: { minor: purchase.minor, currency: "USD" },
    };
    const settled: SettledPurchase = {
      receipt: {
        orderRef: purchase.reference,
        store: "Errand test shop",
        storeId: PROVIDER,
        total: line.price,
        items: [line],
        transaction,
      },
      receiptJws,
      agreement: hold.agreement,
      ...(hold.consent ? { consent: hold.consent } : {}),
      chatId: purchase.chatId,
      at: this.#now().toISOString(),
    };
    this.#spendLedger().append(
      { type: "errand-x402-receipt", orderId: hold.orderId, settled },
      settled.at,
    );
    this.#newReceipts.push(settled);
    this.#testSpend += purchase.minor;
    return settled.receipt;
  }

  async #restoreRealPayments() {
    if (import.meta.env.MODE !== "real") return;
    const storage = this.#storage;
    const cursor = this.#world.checkpoints.get(SAM)?.cursor;
    const market = this.#realMarket;
    const principal = this.#principal;
    if (!cursor || !storage || !market || !principal || this.#counterStatus !== "in-sync")
      throw new Error("Test payment restoration is unavailable.");
    const entries = cursor.hasBoundary
      ? await cursor.archive(() => storage.load())
      : cursor.ledger.entries();
    const purchases = new Map<string, SettledPurchase>();
    const paidWithoutReceipt = new Map<string, { minor: number; unverified: boolean }>();
    const holds = new Map<string, HeldRealPayment>();
    const resolved = new Set<string>();
    for (const { record } of entries) {
      if (record.type === "errand-spend-intent" && typeof record.orderId === "string")
        holds.set(record.orderId, record as typeof record & HeldRealPayment);
      if (record.type === "errand-x402-receipt" && "settled" in record) {
        const settled = record.settled as SettledPurchase;
        // The authenticated ledger also contains receipts written before orderId was indexed.
        const orderId = record.orderId ?? decodeJwt(settled.receiptJws).orderId;
        if (typeof orderId !== "string") throw new Error("The saved test receipt has no order ID.");
        purchases.set(orderId, { ...settled, restored: true });
        resolved.add(orderId);
      }
      if (record.type === "errand-x402-unused" && typeof record.orderId === "string")
        resolved.add(record.orderId);
      if (record.type === "errand-x402-paid-without-receipt") {
        const { decisionJws, ...decision } = record;
        if (
          typeof decisionJws !== "string" ||
          typeof decision.orderId !== "string" ||
          typeof decision.minor !== "number" ||
          !Number.isSafeInteger(decision.minor) ||
          decision.minor <= 0
        )
          throw new Error("The saved test payment decision is invalid.");
        const { payload, protectedHeader } = await compactVerify(
          decisionJws,
          await importJWK(principal.publicJwk, "ES256"),
          { algorithms: ["ES256"] },
        );
        if (
          protectedHeader.typ !== PAYMENT_ABANDON_TYP ||
          protectedHeader.kid !== principal.kid ||
          digestOf(JSON.parse(new TextDecoder().decode(payload))) !== digestOf(decision)
        )
          throw new Error("The saved test payment decision is invalid.");
        paidWithoutReceipt.set(decision.orderId, {
          minor: decision.minor,
          unverified: decision.unverified === true,
        });
        resolved.add(decision.orderId);
      }
    }
    // Signing is durable before the ledger commit. Recover that gap, including an accepted
    // order whose receipt has yet to reach the shopper ledger and spending meter.
    for (const hold of await market.signedPayments())
      if (!holds.has(hold.orderId)) holds.set(hold.orderId, hold);
    for (const orderId of resolved) {
      holds.delete(orderId);
      this.#abandonablePayments.delete(orderId);
    }
    const receipts = [...purchases.values()];
    this.#testSpend =
      receipts.reduce((spent, { receipt }) => spent + receipt.total.minor, 0) +
      [...paidWithoutReceipt.values()].reduce((spent, { minor }) => spent + minor, 0);
    this.#testUnverifiedSpend = [...paidWithoutReceipt.values()].reduce(
      (spent, { minor, unverified }) => spent + (unverified ? minor : 0),
      0,
    );
    this.#receipts = receipts.slice(-RECENT_RECEIPTS);
    this.#realHolds = holds;
    if (!holds.size) this.#realPaymentNotice = undefined;
    this.#realPaymentsRestored = true;
  }

  #recordInterruptedSpend() {
    if (import.meta.env.MODE !== "real" || !this.#pendingSpend) return;
    this.#recordSpendOutcome(this.#pendingSpend, "interrupted");
    this.#notices.add(
      "An interrupted purchase could have reached the test shop. Check its status before trying again.",
    );
  }

  #releaseRealReservation(orderId: string) {
    if (import.meta.env.MODE !== "real") return false;
    const { paymentOrders, paymentReservations } = this.#world.shopperState.load();
    const approval = paymentOrders[orderId]?.intentDigest;
    const reservation =
      approval && Object.entries(paymentReservations).find(([, item]) => item.digest === approval);
    if (!reservation) return false;
    const [releaseId, { period, amountMinor }] = reservation;
    this.#spendLedger().append(
      {
        type: "errand-x402-release",
        releaseId,
        period,
        amountMinor,
        reason: "execution-failed",
      },
      this.#now().toISOString(),
    );
    return true;
  }

  #expiredLedgerAuthorization({ validBefore }: HeldRealPayment) {
    // Only a signed authorization's deadline committed in the shopper ledger is evidence here.
    if (typeof validBefore !== "string" || !/^\d+$/.test(validBefore)) return;
    const deadline = Number(validBefore);
    if (Number.isSafeInteger(deadline) && deadline > 0 && this.#now().getTime() >= deadline * 1000)
      return validBefore;
  }

  async #reconcileRealPayments() {
    if (import.meta.env.MODE !== "real") return false;
    const market = this.#realMarket;
    if (!market) return false;
    let released = false;
    const configurationChanges: string[] = [];
    const notices: string[] = [];
    this.#abandonablePayments.clear();
    for (const hold of this.#realHolds.values()) {
      try {
        const result = await market.reconcile(
          hold,
          SAM,
          this.#world.party(SAM).actorKey,
          this.#now,
        );
        if (result.state === "completed" && "receiptJws" in result && result.receiptJws) {
          this.#recordRealReceipt(result.purchase, hold, result.txHash, result.receiptJws);
        } else if (result.state === "finalized-unused") {
          const { blockHash, blockNumber, timestamp } = result.finalizedBlock;
          this.#spendLedger().append(
            {
              type: "errand-x402-unused",
              orderId: hold.orderId,
              block: { blockHash, blockNumber: String(blockNumber), timestamp: String(timestamp) },
            },
            this.#now().toISOString(),
          );
          released = this.#releaseRealReservation(hold.orderId) || released;
        } else {
          if (
            result.state === "configuration-changed" ||
            ("configurationChanged" in result && result.configurationChanged)
          )
            configurationChanges.push(hold.orderId);
          if (result.state === "settled-without-receipt") {
            notices.push(`The test transfer ${result.txHash} has no verified shop receipt.`);
            if ("confirmation" in result && result.confirmation) {
              this.#abandonablePayments.set(hold.orderId, {
                transaction: result.txHash,
                blockHash: result.confirmation.blockHash,
                blockNumber: String(result.confirmation.blockNumber),
              });
            }
          }
          if (result.state === "configuration-changed" && result.orderMissing) {
            const validBefore = this.#expiredLedgerAuthorization(hold);
            if (validBefore !== undefined)
              this.#abandonablePayments.set(hold.orderId, { unverified: true, validBefore });
          }
          continue;
        }
        this.#realHolds.delete(hold.orderId);
      } catch {
        // Keep this hold while continuing to reconcile any other orders.
      }
    }
    if (configurationChanges.length)
      notices.push(
        `Cannot reconcile: configuration changed for orders ${configurationChanges.join(", ")}.`,
      );
    this.#realPaymentNotice = notices.join(" ") || undefined;
    return released;
  }

  async reconcilePayment() {
    if (import.meta.env.MODE !== "real" || !this.canReconcilePayment) return;
    await this.#step("Reconcile the test payment", async () => {
      await this.#verifyPaymentState();
      await this.#guard();
      this.#recordInterruptedSpend();
      this.#refreshAfterRelease = await this.#reconcileRealPayments();
    });
    this.#refreshWallet();
  }

  async abandonPaymentHold(orderId: string, authorize?: Authorize) {
    if (import.meta.env.MODE !== "real" || !this.#realMarket) return;
    const market = this.#realMarket;
    await this.#step("Record a test payment without a shop receipt", async () => {
      await this.#verifyPaymentState();
      const hold = this.#realHolds.get(orderId);
      const evidence = this.#abandonablePayments.get(orderId);
      if (
        !hold ||
        !evidence ||
        ("unverified" in evidence &&
          this.#expiredLedgerAuthorization(hold) !== evidence.validBefore)
      )
        throw new Error("This test payment hold cannot be abandoned.");
      const decision = {
        type: "errand-x402-paid-without-receipt",
        orderId,
        binding: hold.binding,
        minor: hold.minor,
        ...evidence,
        nonce: newUrn(),
      };
      const decisionJws = await this.#authorizedSign(decision, PAYMENT_ABANDON_TYP, authorize);
      await this.#guard();
      await this.#verifyPaymentState();
      const result = await market.reconcile(hold, SAM, this.#world.party(SAM).actorKey, this.#now);
      const matches =
        "unverified" in evidence
          ? result.state === "configuration-changed" &&
            result.orderMissing &&
            this.#expiredLedgerAuthorization(hold) === evidence.validBefore
          : result.state === "settled-without-receipt" &&
            result.txHash === evidence.transaction &&
            "confirmation" in result &&
            result.confirmation?.blockHash === evidence.blockHash &&
            String(result.confirmation.blockNumber) === evidence.blockNumber;
      if (!matches)
        throw new Error("The test payment hold could not be verified for this decision.");
      await this.#guard();
      if (this.#closed) throw new Error("The shopping session is closed.");
      this.#spendLedger().append({ ...decision, decisionJws }, this.#now().toISOString());
      // Rebuild the held and spent amounts from the new ledger entry after the checkpoint.
      this.#realPaymentsRestored = false;
    });
  }

  async #buy(productId: string, variant?: string, chatId?: string): Promise<PurchaseProgress> {
    if (this.#waiting()) throw new Error("The shopping session is waiting for the principal");
    this.#buying = true;
    const product = productById(productId);
    this.chooseVariant(productId, variant);
    const intervention = await this.#readStorePage(product);
    await this.#guard();
    const { runtime: merchant } = this.#world.party(product.store);
    const checkout = newUrn();
    const at = this.#now();
    const invoice = await merchant.mintIdentifier();
    await this.#guard();
    this.#purchase = { product, variant, checkout, invoice, chatId };
    const result = await merchant.startNegotiation({
      peer: actorPeer(this.#world.shopper),
      operation: operation(CHECKOUT),
      models: [],
      configuration: BASELINE.pilotConfiguration,
      discover: false,
      conversation: checkout,
      terms: {
        service: variant ? `${product.name}, ${variant}` : product.name,
        invoice,
        compensation: {
          amount: toMajor(
            product.price.minor + feesFor(storeById(product.store)).minor,
            product.price.currency,
          ).toFixed(minorUnitDigits(product.price.currency)),
          currency: product.price.currency,
          payee: product.store,
        },
        validFrom: at.toISOString(),
        validUntil: new Date(at.getTime() + HOUR).toISOString(),
        purpose: PURPOSE,
      },
    });
    const deliveries = await this.#deliver(merchant, result);
    if (awaitingAgreement(deliveries)) return { status: "waiting" };
    const checkoutProgress = this.#waiting() ? undefined : await this.#invoiceAndPay();
    const question = this.#livePending().find(
      (ask) => this.#matchesPurchase(ask) && this.remainingTime(ask) > 0,
    );
    const progress: PurchaseProgress =
      question?.kind === "trust" || question?.kind === "approval"
        ? { status: question.kind }
        : (checkoutProgress ?? { status: "blocked" });
    return { ...progress, ...(intervention ? { intervention } : {}) };
  }

  async #invoiceAndPay(): Promise<PurchaseProgress | undefined> {
    const purchase = this.#purchase;
    if (!purchase) return undefined;
    const { product, checkout } = purchase;
    const { shopper, settlement } = this.#world;
    const { runtime: merchant, sourceKey: merchantKey } = this.#world.party(product.store);
    const { runtime: provider, sourceKey: providerKey } = this.#world.party(PROVIDER);
    const agreement = merchant.agreements().find((item) => item.conversation === checkout);
    const held = agreement && merchant.heldPaymentAgreement(agreement.termsDigest);
    if (!held || !merchantKey || !providerKey) {
      this.#purchase = undefined;
      return undefined;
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
    if (awaitingAgreement(deliveries)) return { status: "waiting" };
    if (!deliveries.some((item) => item.admitted && item.kind === "invoke")) {
      this.#purchase = undefined;
      return undefined;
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
    await this.#world.checkPaymentLedger();
    purchase.payment = newUrn();
    await this.#guard();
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
    const payments = await this.#deliver(shopper, order);
    if (awaitingAgreement(payments)) return { status: "waiting" };
    const settled = await this.#settle(payments);
    if (!this.#waiting()) this.#purchase = undefined;
    return settled ? { status: "settled", receipt: settled } : undefined;
  }

  async #settle(deliveries: readonly StepResult[], consent?: SettledPurchase["consent"]) {
    const order = deliveries.find((item) => item.admitted && item.kind === "invoke");
    if (!order?.messageId || !order.conversation) return undefined;
    await this.#guard();
    const settled = await this.#world.settleOrder(order.messageId, order.conversation);
    if (!settled) return undefined;
    const receipts = await this.#deliver(this.#world.party(PROVIDER).runtime, settled.reply);
    await this.#guard();
    const purchase = this.#purchase;
    if (!purchase || !receipts.some(({ admitted, kind }) => admitted && kind === "deliver"))
      return undefined;
    const [verified] = await this.#world.verifyReceipts([
      { orderRef: settled.orderRef, receiptJws: settled.receiptJws },
    ]);
    await this.#guard();
    if (!verified) return undefined;
    this.#newReceipts.push({
      ...verified,
      ...(consent ? { consent } : {}),
      chatId: purchase.chatId,
      at: this.#now().toISOString(),
    });
    return verified.receipt;
  }
}
