// AUTHORED-BY Codex GPT-6.2 Sol
import {
  type AgentRuntime,
  BASELINE,
  DirectBus,
  type OperationHandler,
  type OwnerApproval,
  type OwnerMandate,
  type StepResult,
  type TraceFile,
  TraceRecorder,
} from "@jeswr/agent-reference/host";
import { compactVerify, importJWK } from "jose";
import { feesFor, PRODUCTS, productById, storeById } from "../world.js";
import { changeMandate, type MandateChange, PAYMENT, PURPOSE, readMeters } from "./mandate.js";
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
const TRACE_LIMIT = 10_000;
const APPROVAL_DURATION = 5 * 60_000;

export class EngineHost {
  readonly tools: ShoppingTools;

  #world: World;
  #now: () => Date;
  #commit: string;
  #recorder: TraceRecorder;
  #steps: string[] = [];
  #queue: Promise<unknown> = Promise.resolve();
  #mandate: OwnerMandate;
  #draft?: OwnerMandate;
  #purchase?: {
    readonly product: ReturnType<typeof productById>;
    readonly checkout: string;
    readonly invoice: string;
    payment?: string;
  };

  private constructor(world: World, recorder: TraceRecorder, now: () => Date, commit: string) {
    this.#world = world;
    this.#recorder = recorder;
    this.#now = now;
    this.#commit = commit;
    this.#mandate = world.initialMandate;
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
    const now = options.now ?? (() => new Date());
    const recorder = new TraceRecorder();
    const world = await createWorld(options, recorder, now);
    const host = new EngineHost(world, recorder, now, options.commit);
    await host.#verifyMandate(world.initialJws, world.initialMandate);
    await host.#step("Open the shopping session", async () => {
      for (const runtime of world.runtimes) await host.#deliver(runtime, await runtime.recover());
    });
    return host;
  }

  pending(): PrincipalAsk[] {
    const { shopper } = this.#world;
    const events = this.#recorder.events();
    const question = (digest: string) => {
      const decision = events.findLastIndex(
        (event) =>
          event.agent === "errand" &&
          event.kind === "decision" &&
          event.outcome === "ask-principal" &&
          event.actionDigest === digest,
      );
      // The payment gate emits its question immediately after the digest-bearing decision.
      const next = decision >= 0 ? events[decision + 1] : undefined;
      if (next?.agent === "errand" && next.kind === "ask-principal") return next;
      return events.findLast(
        (event) =>
          event.agent === "errand" &&
          event.kind === "ask-principal" &&
          (event.actionDigest === digest || event.chat?.text.includes(digest)),
      );
    };
    const words = (digest: string) => {
      const event = question(digest);
      if (!event?.chat) throw new Error("The engine did not record the pending question");
      return {
        chatText: event.chat.text,
        ...(event.rule ? { ruleText: event.rule.text } : {}),
      };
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
    this.#draft = changeMandate(this.#mandate, change);
    return structuredClone(this.#draft);
  }

  setMandate(jws: string): Promise<void> {
    const draft = this.#draft;
    return this.#step("Change the spending mandate", async () => {
      if (!draft || draft.version !== this.#mandate.version + 1)
        throw new Error("There is no current mandate draft to sign");
      await this.#verifyMandate(jws, draft);
      await this.#world.shopper.reloadMandate(jws);
      this.#mandate = draft;
    });
  }

  trace(): Promise<TraceFile> {
    return this.#serial(async () => {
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
      this.#recorder.step(this.#steps.push(title));
      return run();
    });
  }

  async #verifyMandate(jws: string, draft: OwnerMandate): Promise<void> {
    // Protect the live runtime: reloadMandate clears its active mandate on verification failure.
    const { publicJwk, kid, alg } = this.#world.principalKey;
    const verified = await compactVerify(jws, await importJWK(publicJwk, alg), {
      algorithms: [alg],
    });
    const { protectedHeader, payload } = verified;
    const expected = encodePayload(draft);
    if (
      protectedHeader.kid !== kid ||
      protectedHeader.typ !== "awp-mandate+jws" ||
      Object.keys(protectedHeader).length !== 3 ||
      payload.length !== expected.length ||
      !payload.every((byte, i) => byte === expected[i])
    ) {
      throw new TypeError("The signature must cover the exact mandate draft");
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
