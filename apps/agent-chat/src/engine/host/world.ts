// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-06d-c)
import {
  AgentRuntime,
  BASELINE,
  type EffectAdapter,
  type GateContext,
  mandateOf,
  type OperationHandler,
  PaymentLedger,
  type PinnedKey,
  permit,
  RdfOrderSuite,
  type SigningKey,
  type StepResult,
  signMandate,
  type TraceRecorder,
  TrustResolver,
  type TrustResolverOptions,
  TrustStore,
} from "@jeswr/agent-reference/host";
import {
  base64url,
  CompactSign,
  calculateJwkThumbprint,
  decodeJwt,
  exportJWK,
  generateKeyPair,
  type JWK,
} from "jose";
import { AGENT_NAME, feesFor, PRINCIPAL, PRODUCTS, STORES, storeById } from "../world.js";
import { PAYMENT, PURPOSE, paymentRule } from "./mandate.js";
import { type EngineSnapshot, RuntimeCursor, runtimeStores } from "./persist.js";

export const SAM = "urn:errand:sam";
export const ERRAND = "urn:errand:agent";
export const PROVIDER = "urn:errand:payment-provider";
export const CATALOGUE = "urn:errand:catalogue";
export const CHECKOUT = "urn:op:paid-service";
export const INVOICE = "urn:op:payment-request";
const SETTLE = "urn:op:payment-provider";
const PAYER_ACCOUNT = "urn:errand:account:sam";
export const HOUR = 3_600_000;

export type PrincipalSignKind = "awp-mandate+jws" | "awp-approval+jws";
export interface PrincipalSigner {
  readonly publicKey: JWK;
  readonly sign: (payload: Uint8Array, kind: PrincipalSignKind) => Promise<string>;
}

const stores = STORES.map(({ id, name, established }) => ({
  id,
  name,
  established,
  actor: `${id}:agent`,
  account: `${id}:account`,
}));
const cast = [
  { id: SAM, actor: ERRAND, name: PRINCIPAL.name, agentName: AGENT_NAME },
  ...stores.map((store) => ({ ...store, agentName: `${store.name} agent` })),
  { id: PROVIDER, actor: `${PROVIDER}:agent`, name: "Errand Pay", agentName: "Errand Pay agent" },
];
const accounts = stores.map(({ account }) => account);

type WorldMandate = ReturnType<ReturnType<typeof mandateOf>>;

type Input = Parameters<NonNullable<OperationHandler["intentForInvoke"]>>[1];
type Context = Parameters<NonNullable<OperationHandler["intentForInvoke"]>>[0];
type Intent = NonNullable<ReturnType<NonNullable<OperationHandler["intentForInvoke"]>>>;

export function operation(id: string) {
  return { id, version: "0.1" };
}

function intent(ctx: Context, id: string, parameters: Input, action = "use"): Intent {
  return {
    action,
    operation: id,
    target: id,
    conversation: ctx.conversation.id,
    recipient: ctx.peer.party,
    purpose: PURPOSE,
    parameters,
  };
}

function handler(
  id: string,
  label: string,
  behavior: Omit<OperationHandler, "description" | "requiresRepresentation">,
): OperationHandler {
  return {
    description: {
      ...operation(id),
      label,
      pattern: id === CHECKOUT ? "negotiate" : "invoke",
      access: "represented",
      roles: ["initiator", "responder"],
      models: [],
      purposes: [PURPOSE],
      effects: [],
      outcomes: [],
    },
    requiresRepresentation: true,
    ...behavior,
  };
}

const checkout = handler(CHECKOUT, "Shop at a store", {
  intentForProposal: (ctx) => intent(ctx, CHECKOUT, {}),
  onProposal: (ctx, body) => ({
    type: "accept",
    intent: intent(ctx, CHECKOUT, { termsDigest: body.termsDigest }),
  }),
  onAgreement: (ctx, agreement, role) => ({
    requiredOutcomes: [],
    ...(role === "offeror" && ctx.message
      ? {
          messages: [
            {
              kind: "receipt",
              body: {
                ref: ctx.message.id,
                activity: agreement.id,
                outcome: "completed",
                final: false,
              },
            },
          ],
        }
      : {}),
  }),
});

const invoice = handler(INVOICE, "Request payment", {
  intentForInvoke: (ctx) => intent(ctx, INVOICE, {}),
  onInvoke: () => ({ type: "none" }),
});

const payment = handler(PAYMENT, "Pay for an order", {
  intentForInvoke: (ctx, input) => intent(ctx, PAYMENT, input, "pay"),
  onInvoke: () => ({ type: "none" }),
  onDeliver: () => ({ type: "none" }),
});

const claims = ["payee-account", "invoice", "payment-receipt"];
const providerOperations = [PAYMENT, SETTLE];
const shopOperations = [CHECKOUT, INVOICE];
const names = new Map(
  cast.flatMap((p) => [
    [p.id, p.name],
    [p.actor, p.agentName],
  ]),
);
const name = (id: string | undefined) => (id && names.get(id)) || id || "Unknown party";

export function encodePayload(payload: object): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(JSON.stringify(payload));
}

async function newKey(): Promise<SigningKey> {
  const { privateKey, publicKey } = await generateKeyPair("EdDSA", {
    crv: "Ed25519",
    extractable: false,
  });
  const publicJwk = await exportJWK(publicKey);
  return { alg: "EdDSA", kid: await calculateJwkThumbprint(publicJwk), publicJwk, privateKey };
}

function localSign(key: SigningKey, typ: string, payload: object): Promise<string> {
  return new CompactSign(encodePayload(payload))
    .setProtectedHeader({ alg: key.alg, kid: key.kid, typ })
    .sign(key.privateKey);
}

export function actorPeer(runtime: AgentRuntime) {
  return { actor: runtime.identity.actor, party: runtime.identity.party };
}

export function newUrn(): string {
  return `urn:uuid:${crypto.randomUUID()}`;
}

export async function createWorld(
  principal: PrincipalSigner,
  recorder: TraceRecorder,
  now: () => Date,
  saved?: EngineSnapshot,
) {
  if (principal.publicKey.d !== undefined)
    throw new TypeError("The host requires a public principal key");
  const { kty, crv, x, y } = principal.publicKey;
  const principalJwk = { kty, crv, x, ...(y ? { y } : {}) };
  const principalKey: PinnedKey = {
    kid: await calculateJwkThumbprint(principalJwk),
    alg: crv === "Ed25519" ? "EdDSA" : "ES256",
    publicJwk: principalJwk,
    role: "party",
    subject: SAM,
  };
  if (saved && Object.keys(saved.runtimes).length !== cast.length)
    throw new Error("Incomplete runtime checkpoint");
  const people = await Promise.all(
    cast.map(async (party) => {
      const checkpoint = saved?.runtimes[party.id];
      if (saved && (!checkpoint || !!checkpoint.ownerKey !== (party.id !== SAM)))
        throw new Error("Missing runtime or counterparty key");
      const { state, ledger } = await runtimeStores(checkpoint);
      return {
        ...party,
        checkpoint,
        cursor: new RuntimeCursor(state, ledger, !!checkpoint),
        actorKey: checkpoint?.actorKey ?? (await newKey()),
        ownerKey: checkpoint?.ownerKey ?? (party.id === SAM ? undefined : await newKey()),
      };
    }),
  );
  const keys: PinnedKey[] = [
    principalKey,
    ...people.flatMap(({ id, actor, actorKey, ownerKey }): PinnedKey[] => [
      { ...publicKey(actorKey), role: "actor", subject: actor, party: id },
      ...(ownerKey ? [{ ...publicKey(ownerKey), role: "party" as const, subject: id }] : []),
    ]),
  ];

  const retailRoot: TrustResolverOptions["root"] = {
    id: "urn:errand:retail-root",
    name: "Retail root",
    delegates: [
      {
        id: "urn:errand:merchant-register",
        name: "Registered merchants",
        answersFor: "stores",
        answerTtlMs: HOUR,
        entries: stores
          .filter(({ established }) => established === "register")
          .map(({ id }) => ({
            id: `${id}:registration`,
            party: id,
            authorizedFor: shopOperations,
            status: "authorized",
          })),
      },
    ],
  };

  const validFrom = now().toISOString();
  const validUntil = new Date(Date.parse(validFrom) + 365 * 24 * HOUR).toISOString();
  const peerOperations = [CHECKOUT, INVOICE, PAYMENT, SETTLE];
  const allow = (id: string, target: string) =>
    permit("use", id, [PURPOSE], [target], `urn:errand:permission:${id}:${target}`);
  const freshMandate = mandateOf(
    "errand-shopping",
    [
      allow(CATALOGUE, SAM),
      ...stores.flatMap(({ id }) => [allow(CHECKOUT, id), allow(INVOICE, id)]),
    ],
    [
      paymentRule({
        ...permit("use", PAYMENT, [PURPOSE], undefined, "#purchase-approval"),
        action: "pay",
      }),
    ],
  )({ owner: SAM, actor: ERRAND, validFrom, validUntil });

  const initialJws =
    saved?.runtimes[SAM]?.mandate ??
    (await (async () => {
      const bytes = encodePayload(freshMandate);
      const expected = base64url.encode(bytes);
      const jws = await principal.sign(bytes, "awp-mandate+jws");
      if (jws.split(".")[1] !== expected)
        throw new TypeError("The signature must cover the exact mandate draft");
      return jws;
    })());
  const settlement = new RdfOrderSuite();
  const paymentLedger = new PaymentLedger();
  paymentLedger.createAccount(PAYER_ACCOUNT, { USD: "1000000.00" });
  for (const account of accounts) paymentLedger.createAccount(account);
  recorder.settlement(settlement);
  for (const row of saved?.payments ?? []) {
    const restored = paymentLedger.transfer(
      row.from,
      row.to,
      row.amount,
      row.currency,
      row.onceKey,
    );
    if (
      restored.digest !== row.digest ||
      restored.sequence !== row.sequence ||
      restored.previous !== row.previous
    )
      throw new Error("Invalid fictional payment ledger");
  }
  const orders = new Map<string, Awaited<ReturnType<AgentRuntime["receivedPaymentOrder"]>>>();
  const receipts = new Map<string, Awaited<ReturnType<RdfOrderSuite["settle"]>>>();

  const settlementEffect: EffectAdapter = {
    id: SETTLE,
    bindsParameters: true,
    async execute(key, params) {
      const order = orders.get(key);
      if (!order || params.message !== key) throw new Error("No admitted order for this effect");
      const receipt = await settlement.settle(order.objects, {
        party: PROVIDER,
        payerAccount: PAYER_ACCOUNT,
        ledger: paymentLedger,
        now: now().toISOString(),
      });
      receipts.set(key, receipt);
      return { conclusion: "completed", observed: { status: "settled" } };
    },
    async reconcile(key) {
      return receipts.has(key)
        ? { conclusion: "completed", observed: { status: "settled" } }
        : { conclusion: "not-executed", reason: "No transfer was recorded." };
    },
  };

  const runtimes = new Map(
    await Promise.all(
      people.map(async ({ id, actor, ownerKey, actorKey, checkpoint, cursor }) => {
        const ownList =
          id === SAM
            ? [
                { party: SAM, tasks: [CATALOGUE] },
                { party: PROVIDER, tasks: providerOperations },
                ...stores
                  .filter(({ established }) => established === "own-list")
                  .map((store) => ({ party: store.id, tasks: shopOperations })),
              ]
            : people.map((p) => ({ party: p.id, tasks: peerOperations }));
        const trust = await TrustStore.load({
          version: 1,
          owner: id,
          keys,
          sourceAuthority: [
            {
              id: "urn:errand:source:payment-provider",
              version: "1",
              source: PROVIDER,
              claimTypes: ["payee-account", "payment-receipt"],
              subjects: "any",
            },
            ...stores.map((store) => ({
              id: `${store.id}:invoice-source`,
              version: "1",
              source: store.id,
              claimTypes: ["invoice"],
              subjects: [SAM],
            })),
          ],
        });
        const otherMandate = ownerKey
          ? mandateOf(
              "errand-counterparty",
              id === PROVIDER
                ? [allow(SETTLE, PROVIDER)]
                : shopOperations.map((op) => allow(op, SAM)),
            )({ owner: id, actor, validFrom, validUntil })
          : undefined;
        const mandateJws =
          checkpoint?.mandate ??
          (ownerKey && otherMandate ? await signMandate(ownerKey, otherMandate) : initialJws);
        const savedGrant = checkpoint?.entries.findLast(
          ({ record }) => record.type === "grant" && record.kind === "owner-mandate",
        );
        const representation = {
          type: "RepresentationStatement",
          id: newUrn(),
          party: id,
          actor,
          actorKid: actorKey.kid,
          operations: peerOperations,
          validFrom,
          validUntil,
          issuedAt: validFrom,
        };
        const representationJws = ownerKey
          ? await localSign(ownerKey, "awp-representation+jws", representation)
          : undefined;
        const gates: GateContext = {
          name,
          sink: recorder.sink(id === SAM ? "errand" : id),
          configuration: BASELINE,
          taskLabel: () => "shopping",
          taskId: PURPOSE,
          purposes: { [PURPOSE]: claims },
          reliance: {
            id: "urn:errand:shopping-profile",
            rules: claims.map((claimType) => ({
              id: `urn:errand:profile:${claimType}`,
              claimType,
              methods: ["recorded-by-authority"],
              maxAgeDays: 1,
              text: "Use current records signed by the source.",
            })),
          },
          identifiers: [...accounts, PURPOSE, SAM, PROVIDER, ...stores.map(({ id }) => id)],
          vocabulary: {
            "terms.service": { type: "term", values: PRODUCTS.map(({ name }) => name) },
            "terms.purpose": { type: "identifier" },
            "terms.invoice": { type: "identifier" },
            "terms.compensation.amount": {
              type: "term",
              values: PRODUCTS.map(({ price, store }) =>
                ((price.minor + feesFor(storeById(store)).minor) / 100).toFixed(2),
              ),
            },
            "terms.compensation.currency": { type: "code", values: ["USD"] },
            "terms.compensation.payee": { type: "identifier" },
            "terms.validFrom": { type: "date" },
            "terms.validUntil": { type: "date" },
            "input.invoice": { type: "identifier" },
            "input.payee": { type: "identifier" },
            "input.account": { type: "identifier" },
            "input.reference": { type: "identifier" },
            "input.amount": { type: "number" },
            "input.currency": { type: "code", values: ["USD"] },
            "input.agreement": { type: "identifier" },
            "input.instalment": { type: "number" },
            "input.validUntil": { type: "date" },
            "output.status": { type: "code", values: ["settled"] },
          },
          resolver: new TrustResolver({
            principal: name(id),
            trust,
            ownList,
            ...(id === SAM ? { root: retailRoot } : {}),
            name,
          }),
          ...(id === SAM
            ? {
                trust: { levels: ["own-list", "register"], onUnknown: "ask-principal" },
                pins: people
                  .filter((p) => !("established" in p) || p.established === "own-list")
                  .map((p) => ({
                    party: p.id,
                    kid: p.actorKey.kid,
                    purpose: PURPOSE,
                    expiresAt: validUntil,
                  })),
              }
            : {}),
        };
        const runtime = await AgentRuntime.create({
          identity: { actor, party: id },
          actorKeys: [actorKey],
          trust,
          mandateJws,
          ...(representationJws ? { representationJws } : {}),
          accepted: [BASELINE.pilotConfiguration],
          handlers: [
            id === SAM ? checkout : { ...checkout, requiresRepresentation: false },
            invoice,
            id === PROVIDER ? { ...payment, requiresRepresentation: false } : payment,
          ],
          store: cursor.state,
          ledger: cursor.ledger,
          settlement,
          gates,
          now,
          newId: newUrn,
          effects: id === SAM ? [catalogueEffect] : id === PROVIDER ? [settlementEffect] : [],
        });
        const digest = runtime.activeMandateDigest();
        if (!digest || (checkpoint && digest !== savedGrant?.record.digest))
          throw new Error("The saved shopping mandate was refused");
        return [id, { runtime, sourceKey: ownerKey, actorKey, cursor, mandateJws }] as const;
      }),
    ),
  );

  function party(id: string) {
    const member = runtimes.get(id);
    if (!member) throw new Error(`Unknown shopping party ${id}`);
    return member;
  }
  async function settleOrder(
    message: string,
    conversation: string,
  ): Promise<StepResult | undefined> {
    const { runtime, sourceKey } = party(PROVIDER);
    const order = await runtime.receivedPaymentOrder(message);
    if (!sourceKey) throw new Error("The admitted payment cannot be addressed");
    orders.set(message, order);
    try {
      const result = await runtime.runTask({
        taskId: message,
        kind: "settlement",
        plan: {
          adapter: SETTLE,
          key: message,
          activityType: SETTLE,
          params: { message },
          intent: {
            action: "use",
            operation: SETTLE,
            target: SETTLE,
            conversation,
            recipient: PROVIDER,
            purpose: PURPOSE,
            parameters: { message },
          },
        },
      });
      const receipt = receipts.get(message);
      if (result.effect?.conclusion !== "completed" || !receipt) return;
      const proof = await sourceClaim(sourceKey, {
        id: newUrn(),
        issuer: PROVIDER,
        subject: order.payer,
        claimType: "payment-receipt",
        method: "recorded-by-authority",
        asOf: now().toISOString(),
        payment: receipt.objects[0]?.shown,
      });
      return runtime.sendMessage(conversation, {
        kind: "deliver",
        body: {
          ref: message,
          basis: { kind: "invocation", invocation: message },
          operation: operation(PAYMENT),
          output: { status: "settled" },
        },
        evidence: [proof],
      });
    } finally {
      orders.delete(message);
      receipts.delete(message);
    }
  }

  const shopper = party(SAM).runtime;
  if (!shopper.activeMandateDigest()) throw new Error("The initial shopping mandate was refused");
  return {
    party,
    settleOrder,
    shopper,
    initialMandate: saved ? (decodeJwt(initialJws) as WorldMandate) : freshMandate,
    shopperMandateJws: initialJws,
    shopperState: party(SAM).cursor.state,
    paymentLedger,
    checkpoints: runtimes,
    stores,
    settlement,
    runtimes: [...runtimes.values()].map(({ runtime }) => runtime),
  };
}

function publicKey({ kid, alg, publicJwk }: SigningKey) {
  return { kid, alg, publicJwk };
}

export function traceParties() {
  return cast.map(({ id, name }) => ({ id, name }));
}

export function traceAgents() {
  return cast.map(({ id, agentName }) => ({
    id: id === SAM ? "errand" : id,
    name: agentName,
    actsFor: id,
    role: "agent",
  }));
}

const catalogueEffect: EffectAdapter = {
  id: CATALOGUE,
  bindsParameters: true,
  async execute() {
    return { conclusion: "completed", observed: { products: PRODUCTS.map(({ id }) => id) } };
  },
  async reconcile() {
    return { conclusion: "not-executed", reason: "The catalogue is read-only." };
  },
};

export async function sourceClaim(key: SigningKey, value: object) {
  return {
    role: "credential" as const,
    format: "jws-compact" as const,
    value: await localSign(key, "awp-statement+jws", value),
  };
}
