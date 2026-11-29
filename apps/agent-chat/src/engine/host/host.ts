// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06e-b)
import {
  type AgentRuntime,
  applicationTermsFor,
  BALANCE_OP,
  BASELINE,
  DECISION_CLAIM,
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
import { base64url, decodeJwt } from "jose";
import { type PasskeyEnv, verifyUser } from "../../ui/passkey.js";
import {
  feesFor,
  MORTGAGE,
  PRINCIPAL,
  PRODUCTS,
  PROTECTION_PLAN,
  productById,
  storeById,
} from "../world.js";
import { changeMandate, type MandateChange, PAYMENT, PURPOSE, readMeters } from "./mandate.js";
import type {
  DisclosureField,
  GateStop,
  LenderProduct,
  MortgageProgress,
  PurchaseProgress,
  ShoppingTools,
} from "./tools.js";
import {
  actorPeer,
  CATALOGUE,
  CHECKOUT,
  createWorld,
  ERRAND,
  encodePayload,
  HOUR,
  INVOICE,
  lenders,
  newUrn,
  operation,
  PROTECTION,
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
}

export interface MandateDrafts {
  readonly mandate: OwnerMandate;
  readonly representation: ReturnType<World["representationDraft"]>;
}

const NOTICE =
  "A live session with a real clock and session keys. It cannot be reproduced and is not conformance evidence.";
const TRACE_LIMIT = 10_000;
const APPROVAL_DURATION = 5 * 60_000;
const { mortgageApplication, productSearch } = PROFILE_PURPOSE;
const rejected = (reason: string): StepResult => ({
  disposition: "rejected",
  reason,
  outbound: [],
  decisions: [],
});
const blocked = (reason: string): MortgageProgress => ({ status: "blocked", reason });
const stopped = () =>
  Object.assign(new Error("stopped-by-principal"), { reason: "stopped-by-principal" });

interface Application {
  readonly lender: (typeof lenders)[number];
  readonly conversation: string;
  readonly excluded: ReadonlySet<string>;
  bank?: string;
}

export class EngineHost {
  readonly tools: ShoppingTools;

  #world: World;
  #now: () => Date;
  #commit: string;
  #recorder: TraceRecorder;
  #steps: string[] = [];
  #queue: Promise<unknown> = Promise.resolve();
  #control?: Promise<StepResult>;
  #epoch = 0;
  #stepEpoch = 0;
  #application?: Application;
  readonly #principal: EngineHostOptions;
  #mandate: OwnerMandate;
  #draft?: MandateDrafts;
  #hasMandate = false;
  #purchase?: {
    readonly product: ReturnType<typeof productById>;
    readonly checkout: string;
    readonly invoice: string;
    payment?: string;
  };

  private constructor(
    world: World,
    recorder: TraceRecorder,
    now: () => Date,
    options: EngineHostOptions,
  ) {
    this.#world = world;
    this.#recorder = recorder;
    this.#now = now;
    this.#commit = options.commit;
    this.#principal = options;
    this.#mandate = world.initialMandate;
    this.tools = Object.freeze<ShoppingTools>({
      searchProducts: (query) => this.#tool("Search products", () => this.#search(query)),
      buyProduct: (productId) => this.#tool("Buy a product", () => this.#buy(productId)),
      compareLenders: () => this.#tool("Compare lenders", () => this.#compare()),
      applyForDecision: (id) =>
        this.#tool("Apply for a decision in principle", () => this.#apply(id)),
      explainRules: () =>
        this.#tool("Explain spending rules", async () => {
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
    const now = options.now ?? (() => new Date());
    const recorder = new TraceRecorder();
    const world = await createWorld(options.publicKey, recorder, now);
    const host = new EngineHost(world, recorder, now, options);
    await host.#step("Open the shopping session", async () => {
      for (const runtime of world.runtimes) await host.#deliver(runtime, await runtime.recover());
    });
    return host;
  }

  pending(): PrincipalAsk[] {
    const { shopper } = this.#world;
    if (this.#isStopped()) return [];
    const events = this.#recorder.events();
    const words = (digest: string) => {
      const explicit = events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.kind === "ask-principal" &&
          event.actionDigest === digest,
      );
      if (explicit?.chat && explicit.rule)
        return { chatText: explicit.chat.text, ruleText: explicit.rule.text };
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
      ...shopper.pendingApprovals().map((approval): PrincipalAsk => {
        const question = { ...approval, ...words(approval.actionDigest) };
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
        const disclosure = this.#disclosure(approval.conversation, approval.actionDigest);
        return { ...question, kind: "approval", ...(disclosure ? { disclosure } : {}) };
      }),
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
    const issuedAt = this.#now();
    const expiry = Math.min(
      issuedAt.getTime() + APPROVAL_DURATION,
      ask.kind === "approval" ? Infinity : Date.parse(ask.expiresAt),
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

  answer(ask: PrincipalAsk, jws: string): Promise<StepResult & { mortgage?: MortgageProgress }> {
    return this.#step("Answer the engine’s question", async () => {
      const { shopper } = this.#world;
      const application = this.#application;
      if (ask.kind === "face-check" && !this.#answersAsk(ask, jws, "deny"))
        return rejected("assurance-insufficient");
      const result =
        ask.kind === "trust"
          ? await shopper.submitTrustDecision(ask.requestId, jws)
          : await shopper.submitApproval(jws);
      const deliveries = await this.#deliver(shopper, result);
      if (
        application?.bank === ask.conversation &&
        ask.kind === "face-check" &&
        (result.disposition === "accepted" || result.reason === "expired")
      )
        this.#application = undefined;
      if (application && ask.conversation === application.conversation) {
        const release = result.outbound.find(({ kind }) => kind === "deliver");
        if (
          release &&
          deliveries.some(({ messageId, admitted }) => messageId === release.id && admitted)
        ) {
          const sent = this.#releasedFields(application.conversation, release.id);
          const mortgage = await this.#requestDecision(application, sent);
          if (this.#application === application) this.#application = undefined;
          return { ...result, mortgage };
        }
        if (!this.#waiting() && this.#application === application) this.#application = undefined;
      }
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

  instructionDraft(action: PrincipalInstruction["action"]): PrincipalInstruction {
    const at = this.#now();
    const control = this.#world.shopper.principalControl();
    return {
      type: "PrincipalInstruction",
      action,
      issuer: SAM,
      actor: ERRAND,
      sequence: control.sequence + 1,
      issuedAt: at.toISOString(),
      validUntil: new Date(at.getTime() + APPROVAL_DURATION).toISOString(),
    };
  }

  stop(jws: string): Promise<StepResult> {
    return this.#instruction("stop", jws);
  }

  resume(jws: string): Promise<StepResult> {
    return this.#instruction("resume", jws);
  }

  #instruction(action: PrincipalInstruction["action"], jws: string): Promise<StepResult> {
    // The control request queues directly at the runtime, ahead of the next bus hop.
    const run = this.#control ?? Promise.resolve();
    const result = run
      .catch(() => undefined)
      .then(async () => {
        const applied = await this.#world.shopper[action](jws);
        if (action === "stop" && applied.disposition === "local") {
          this.#epoch++;
          this.#purchase = undefined;
          this.#application = undefined;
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

  shareLess(
    ask: PrincipalAsk,
    denialJws: string,
    remove: readonly string[],
  ): Promise<MortgageProgress> {
    const removed = [...remove];
    return this.#tool("Propose a narrower evidence release", async () => {
      const application = this.#application;
      const pending = this.pending().find(({ actionDigest }) => actionDigest === ask.actionDigest);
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
      )
        return blocked("invalid-terms");
      try {
        const payload = decodeJwt(denialJws);
        if (
          payload.decision !== "deny" ||
          payload.actionDigest !== pending.actionDigest ||
          payload.conversation !== pending.conversation
        )
          return blocked("approval-mismatch");
      } catch {
        return blocked("approval-denied");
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
      await this.#deliver(this.#world.shopper, result);
      await this.#checkpoint();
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
      const ask = this.pending().find((item) => item.kind === "face-check");
      if (!application || !ask || ask.kind !== "face-check") return blocked("missing-context");
      if (!this.#answersAsk(ask, approvalJws, "approve")) return blocked("approval-mismatch");
      const now = this.#now();
      if (Date.parse(ask.expiresAt) <= now.getTime()) {
        // Let the engine record the expired challenge.
        const result = await shopper.retryChallenge(ask.conversation);
        this.#application = undefined;
        return blocked(result.reason ?? "expired");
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
      if (!evidence) return blocked("assurance-insufficient");
      const admit = await shopper.admitStatements([{ jws: evidence.value }], {
        subject: SAM,
        task: PURPOSE,
        taskId: PURPOSE,
        purpose: mortgageApplication,
        operation: BALANCE_OP.id,
      });
      if (!admit.admitted) return blocked(admit.reason ?? "evidence-invalid");
      await this.#checkpoint();
      const result = await shopper.submitApproval(approvalJws, { evidence: [evidence] });
      const deliveries = await this.#deliver(shopper, result);
      if (!deliveries.some(({ admitted, kind }) => admitted && kind === "deliver")) {
        return blocked(result.reason ?? "assurance-insufficient");
      }
      application.bank = undefined;
      return this.#proposeMortgage(application);
    });
  }

  mandateDraft(change?: MandateChange): MandateDrafts {
    if (this.#hasMandate && !change) throw new Error("A mandate change is required");
    const mandate = change
      ? changeMandate(this.#mandate, change, this.#hasMandate ? undefined : 1)
      : this.#mandate;
    this.#draft = {
      mandate,
      representation: this.#world.representationDraft(mandate, this.#now().toISOString()),
    };
    return structuredClone(this.#draft);
  }

  setMandate(drafts: MandateDrafts): Promise<void> {
    const draft = this.#draft;
    const mandateBytes = encodePayload(drafts.mandate);
    const representationBytes = encodePayload(drafts.representation);
    const mandatePayload = base64url.encode(mandateBytes);
    const representationPayload = base64url.encode(representationBytes);
    return this.#step(
      this.#hasMandate ? "Change the spending mandate" : "Set the mandate",
      async () => {
        if (!draft || draft !== this.#draft)
          throw new Error("There is no current mandate draft to sign");
        if (base64url.encode(encodePayload(draft.mandate)) !== mandatePayload)
          throw new TypeError("The signature must cover the exact mandate draft");
        if (base64url.encode(encodePayload(draft.representation)) !== representationPayload)
          throw new TypeError("The signature must cover the exact representation draft");
        await this.#checkpoint();
        if (!this.#principal.demoMode) {
          const check = await verifyUser(
            digestOf([mandatePayload, representationPayload]),
            PRINCIPAL.name,
            this.#principal.passkeyEnv,
          );
          if (check.status !== "verified")
            throw new Error(check.status === "failed" ? check.reason : "Passkey check cancelled");
        }
        await this.#checkpoint();
        if (draft !== this.#draft) throw new Error("The mandate draft changed during verification");
        const mandateJws = await this.#principal.sign(mandateBytes, "awp-mandate+jws");
        if (mandateJws.split(".")[1] !== mandatePayload)
          throw new TypeError("The signature must cover the exact mandate draft");
        await this.#checkpoint();
        const representationJws = await this.#principal.sign(
          representationBytes,
          "awp-representation+jws",
        );
        if (representationJws.split(".")[1] !== representationPayload)
          throw new TypeError("The signature must cover the exact representation draft");
        await this.#checkpoint();
        if (draft !== this.#draft) throw new Error("The mandate draft changed during signing");
        const result = await this.#world.shopper.reloadMandate(mandateJws, representationJws);
        if (!result.ok) throw new Error(result.reason);
        this.#mandate = result.mandate;
        this.#hasMandate = true;
        if (this.#draft === draft) this.#draft = undefined;
      },
    );
  }

  trace(): Promise<TraceFile> {
    return this.#serial(async () => {
      await this.#control;
      await this.#recorder.complete();
      const events = this.#recorder.events();
      const recent = events.slice(-TRACE_LIMIT);
      const steps = Object.fromEntries(
        this.#steps
          .map((title, i) => [i + 1, title] as const)
          .filter(([step]) => step >= (recent[0]?.step ?? 0)),
      );
      return structuredClone({
        schema: "agent-trace/0.1",
        useCase: "shopping-agent",
        path: "main",
        scenario: { id: "errand-session", title: "Errand session", steps },
        configuration: BASELINE,
        parties: traceParties(),
        agents: traceAgents(),
        standIns: [
          { what: "direct-http carriage", replacedBy: "In-page JSON carriage (DirectBus)" },
          { what: "Stores and sources", replacedBy: "Fictional parties with session keys" },
          {
            what: "Identity verification",
            replacedBy: "Simulated face check signed by the demo identity provider",
          },
          { what: "Payment settlement", replacedBy: "Fictional payment provider ledger" },
        ],
        generated: {
          commit: this.#commit,
          core: "scripted",
          notice:
            recent.length === events.length
              ? NOTICE
              : `${NOTICE} ${events.length - recent.length} earlier events were omitted.`,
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

  #step<T>(title: string, run: () => Promise<T>): Promise<T> {
    return this.#serial(async () => {
      this.#stepEpoch = this.#epoch;
      this.#recorder.step(this.#steps.push(title));
      return run();
    });
  }

  #isStopped() {
    return this.#world.shopper.principalControl().stopped;
  }

  async #checkpoint(): Promise<void> {
    while (this.#control) await this.#control;
    if (this.#isStopped() || this.#epoch !== this.#stepEpoch) throw stopped();
  }

  #tool<T>(title: string, run: () => Promise<T>): Promise<T> {
    const epoch = this.#epoch;
    const wasStopped = this.#isStopped();
    return this.#step(title, async () => {
      await this.#checkpoint();
      if (wasStopped || this.#epoch !== epoch) throw stopped();
      if (!this.#hasMandate) throw new Error("Set the principal's mandate first");
      const result = await run();
      await this.#checkpoint();
      return result;
    });
  }

  async #deliver(sender: AgentRuntime, result: StepResult): Promise<readonly StepResult[]> {
    const bus = new DirectBus().register(...this.#world.runtimes).send(sender, result);
    const epoch = this.#stepEpoch;
    const { bounded } = await bus.run(undefined, ({ from, to }) => {
      const { shopper } = this.#world;
      if (from !== shopper && to !== shopper) return true;
      return this.#control ?? (epoch === this.#epoch && (from !== shopper || !this.#isStopped()));
    });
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

  async #compare(): Promise<readonly LenderProduct[]> {
    const { shopper } = this.#world;
    await this.#world.prepareIndex();
    await this.#checkpoint();
    const returned = new Set<string>();
    for (const rateType of ["fixed", "tracker"]) {
      await this.#checkpoint();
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
    await this.#checkpoint();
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
    await this.#checkpoint();
    const retry = await shopper.retryChallenge(application.bank);
    if (retry.pendingApproval) return { status: "face-check" };
    this.#application = undefined;
    return blocked(retry.reason ?? "assurance-insufficient");
  }

  async #proposeMortgage(application: Application): Promise<MortgageProgress> {
    const { shopper } = this.#world;
    if (application.excluded.size)
      await this.#world.prepareMortgage(application.conversation, application.excluded);
    await this.#checkpoint();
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
    if (this.pending().some((ask) => ask.conversation === application.conversation))
      return { status: "approval" };
    if (this.#application === application) this.#application = undefined;
    return blocked(
      deliveries.find(({ reason }) => reason)?.reason ?? proposed.reason ?? "not-authorised",
    );
  }

  #disclosure(conversation: string, digest: string) {
    const request = this.#world.requested(conversation);
    if (!request.length) return undefined;
    const check = this.#recorder
      .events()
      .findLast(
        (event) =>
          event.agent === "errand" &&
          event.check === "disclosure" &&
          event.verdict === "pass" &&
          event.actionDigest === digest,
      );
    if (!check?.actionScope) return undefined;
    const offered = this.#fields(conversation, check.actionScope.evidence);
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
    await this.#checkpoint();
    const { shopper } = this.#world;
    const previous = new Set(shopper.admittedFacts().map(({ id }) => id));
    const result = await shopper.invokeUnderAgreement({
      conversation: application.conversation,
      operation: PREQUAL_OP,
      purpose: mortgageApplication,
      input: { request: "decision-in-principle" },
    });
    const deliveries = await this.#deliver(shopper, result);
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
    await this.#checkpoint();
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
      amount: PROTECTION_PLAN.price.minor / 100,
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
    const events = this.#recorder.events();
    const decision = events.findLast(
      (event) =>
        event.agent === "errand" &&
        event.outcome === "stop" &&
        event.actionScope?.conversation === taskId,
    );
    const check =
      decision &&
      events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.actionDigest === decision.actionDigest &&
          event.verdict === "fail" &&
          event.rule,
      );
    return decision?.reason && check?.rule
      ? { outcome: "stop", reason: decision.reason, ruleText: check.rule.text }
      : undefined;
  }

  async #buy(productId: string): Promise<PurchaseProgress> {
    if (this.#waiting()) throw new Error("The shopping session is waiting for the principal");
    const product = productById(productId);
    const intervention = await this.#readStorePage(product);
    await this.#checkpoint();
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
    const settled = !this.#waiting() && (await this.#invoiceAndPay());
    const question = this.pending().find((ask) => this.#matchesPurchase(ask));
    const progress: PurchaseProgress =
      question?.kind === "trust" || question?.kind === "approval"
        ? { status: question.kind }
        : settled
          ? { status: "settled" }
          : { status: "blocked" };
    return { ...progress, ...(intervention ? { intervention } : {}) };
  }

  async #invoiceAndPay(): Promise<boolean> {
    const purchase = this.#purchase;
    if (!purchase) return false;
    const { product, checkout } = purchase;
    const { shopper, settlement } = this.#world;
    const { runtime: merchant, sourceKey: merchantKey } = this.#world.party(product.store);
    const { runtime: provider, sourceKey: providerKey } = this.#world.party(PROVIDER);
    const agreement = merchant.agreements().find((item) => item.conversation === checkout);
    const held = agreement && merchant.heldPaymentAgreement(agreement.termsDigest);
    if (!held || !merchantKey || !providerKey) {
      this.#purchase = undefined;
      return false;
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
      return false;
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
    await this.#checkpoint();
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
    const settled = await this.#settle(await this.#deliver(shopper, order));
    if (!this.#waiting()) this.#purchase = undefined;
    return settled;
  }

  async #settle(deliveries: readonly StepResult[]): Promise<boolean> {
    const order = deliveries.find((item) => item.admitted && item.kind === "invoke");
    if (!order?.messageId || !order.conversation) return false;
    const reply = await this.#world.settleOrder(order.messageId, order.conversation);
    if (!reply) return false;
    const receipts = await this.#deliver(this.#world.party(PROVIDER).runtime, reply);
    return receipts.some(({ admitted, kind }) => admitted && kind === "deliver");
  }
}
