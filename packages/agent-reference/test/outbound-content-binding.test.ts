// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35b)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-35c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35d)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-35e)
// AUTHORED-BY Codex GPT-6

import type { OdrlRule } from "@jeswr/solid-odrl";
import { AsyncResource } from "async_hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { digestBytes, digestContent, digestOf } from "../src/core/canonical.js";
import type { EvidenceItem, JsonObject } from "../src/core/types.js";
import { ruleSchema } from "../src/derive/rules.js";
import { gateRunProblems } from "../src/engine/gate-runs.js";
import { ORGANISATION_APPROVAL_TYP } from "../src/gates/approvals.js";
import {
  type AdmittedFact,
  addContentScope,
  type ContentAdmissionScope,
  contentScopesOf,
  MAX_PEER_CONTENT_SCOPES,
} from "../src/gates/common.js";
import { declaredPurpose } from "../src/gates/outbound.js";
import { loadMandate, signApproval, signMandate } from "../src/mechanisms/mandate.js";
import { LocalDocumentResolver } from "../src/mechanisms/organizations.js";
import type { ResourceGrant } from "../src/mechanisms/references.js";
import { signStatement } from "../src/mechanisms/statements.js";
import { TrustStore } from "../src/mechanisms/trust.js";
import type { MessageNode } from "../src/model/message-nodes.js";
import { CONFIG_ED25519 } from "../src/profile/configurations.js";
import { testKey } from "../src/reference/keys.js";
import type { AgentRuntime, AgentRuntimeOptions, StepResult } from "../src/runtime/agent.js";
import type { OperationHandler, ReplyPlan } from "../src/runtime/operations.js";
import { wireDigest } from "../src/runtime/transmission.js";
import { craftSigned, mandateOf, permit, signClaim } from "../src/scenarios/common.js";
import { EvidencePod } from "../src/standins/pod-access.js";
import { PodRecordMirror } from "../src/standins/pod-mirror.js";
import { FictionalSolidStorage } from "../src/standins/storage.js";
import { SnapshotNotSyncedError } from "../src/store/state.js";
import { recordWait } from "../src/trace/types.js";
import type { AgreementCredentialProtocol } from "../src/wire/agreement-credential.js";
import * as authenticity from "../src/wire/authenticity.js";
import { decodeCompactPayload } from "../src/wire/inspect.js";
import { controlledWait } from "./helpers/controlled-wait.js";
import { powerCut } from "./helpers/power-cut.js";
import { PurposeResolver } from "./helpers/purpose-resolver.js";
import {
  controlsFixture,
  operation,
  pausePoint,
  principal,
  required,
  sender,
} from "./helpers/runtime-controls.js";

const purpose = "urn:purpose:catalogue";
const otherPurpose = "urn:purpose:archive";
const source = "urn:party:publisher";
const subject = "urn:catalogue:public";
const claimType = "unstructured-content";
const listing = "catalogue.listing";
const method = "recorded-by-authority";
const part = {
  id: "urn:part:catalogue",
  mediaType: "text/plain",
  bytes: "The catalogue opens on Tuesday.",
  digest: digestContent("The catalogue opens on Tuesday."),
};
const statusRef = "urn:status:publisher";
const releaseConversation = "urn:conversation:catalogue-release";
const otherConversation = "urn:conversation:catalogue-other";
const sharedTaskId = "urn:task:shared";
const service = { ...operation, version: "0.2" };
const invoice = "urn:invoice:catalogue";
const account = "urn:account:catalogue";
const paymentRule = "urn:rule:pay-catalogue";
const derivationRule = ruleSchema.parse({
  id: "urn:rule:catalogue-listing",
  template: "annualise-consecutive-months",
  params: { input: listing, months: 12 },
  output: claimType,
  inputsFrom: [source],
  assurances: ["by-source"],
});

type Gates = NonNullable<AgentRuntimeOptions["gates"]>;
type Controls = Awaited<ReturnType<typeof controlsFixture>>;
type Disk = Awaited<ReturnType<typeof powerCut>>;
type Admission = { purpose?: string; taskId?: string | null; subject?: string };

async function fixture({
  expiringAuthority = false,
  withStatus = false,
  scopedSource = false,
  derived = false,
  precedence = false,
  prose = false,
  maxAgeDays = 1,
  otherSigner = false,
  payment = false,
  orderValidFor = undefined as number | undefined,
  withPersonApproval = false,
  autonomousUse = true,
  /** The permission to use ends at the next tick, and another one starts. Neither has an id.
   * With a payment, the rule that it is charged to changes at the next tick. */
  nextRule = false,
  textApproval = false,
  intentParameters = {} as JsonObject,
  onInvoke = undefined as OperationHandler["onInvoke"] | undefined,
  gates = (_f: Controls): Partial<Gates> | Promise<Partial<Gates>> => ({}),
  disk = undefined as ((f: Controls) => Promise<Disk>) | undefined,
} = {}) {
  const f = await controlsFixture();
  const at = f.now().toISOString();
  const nextTick = new Date(f.now().getTime() + 1000).toISOString();
  const until = "2026-12-01T00:00:00Z";
  // The publisher has its own key. Pinning the sender's key for it would end the sender's own.
  const issuerKey = await testKey("outbound-content-binding/publisher");
  const registrarKey = f.receiver.ownerKey;
  f.cast.pinIssuer(principal.name, source, issuerKey);
  // A key the receiver trusts, but only for another issuer.
  const otherKey = await testKey("outbound-content-binding/other-publisher");
  if (otherSigner) f.cast.pinIssuer(principal.name, "urn:party:other-publisher", otherKey);
  f.cast.rule(principal.name, {
    id: "urn:rule:catalogue-source",
    version: "1",
    source,
    claimTypes: payment ? [claimType, "payee-account"] : [claimType],
    subjects: scopedSource ? [subject] : "any",
    ...(expiringAuthority ? { validUntil: nextTick } : {}),
  });
  if (derived)
    // The listing the derived catalogue was computed from loses its source authority first.
    f.cast.rule(principal.name, {
      id: "urn:rule:catalogue-listing-source",
      version: "1",
      source,
      claimTypes: [listing],
      subjects: "any",
      validUntil: nextTick,
    });
  const documents: Record<string, string> = {};
  const setStatus = async (status: "active" | "withdrawn") => {
    documents[statusRef] = await signStatement(issuerKey, "awp-status-list+jws", {
      type: "StatusList",
      id: statusRef,
      issuer: source,
      issuedAt: f.now().toISOString(),
      validUntil: until,
      entries: { catalogue: status },
    });
  };
  if (withStatus) {
    documents[source] = await signStatement(registrarKey, "awp-organization-identifier+jws", {
      type: "OrganizationIdentifier",
      id: source,
      issuer: principal.party,
      subject: source,
      validFrom: at,
      validUntil: until,
      keys: [{ kid: issuerKey.kid, subject: source, role: "issuer" }],
    });
    await setStatus("active");
  }
  const mandateJws = await signMandate(
    f.receiver.ownerKey,
    mandateOf(
      "catalogue-release",
      [
        ...(autonomousUse && (payment || !nextRule)
          ? [permit("use", operation.id, [purpose], [sender.party])]
          : []),
        ...(nextRule && !payment
          ? (["lt", "gteq"] as const).map((operator) => {
              const { id: _id, ...rule } = permit("use", operation.id, [purpose], [sender.party]);
              const when = { leftOperand: "dateTime" as const, operator, rightOperand: nextTick };
              return { ...rule, constraints: [...(rule.constraints ?? []), when] };
            })
          : []),
        permit("distribute", operation.id, [purpose], [sender.party]),
        ...(payment
          ? (nextRule ? (["lt", "gteq"] as const) : [undefined]).map((operator) => {
              const rule = permit(
                "pay" as OdrlRule["action"],
                operation.id,
                [purpose],
                [sender.party],
                operator === "gteq" ? `${paymentRule}-next` : paymentRule,
              );
              if (!operator) return rule;
              const when = { leftOperand: "dateTime" as const, operator, rightOperand: nextTick };
              return { ...rule, constraints: [...(rule.constraints ?? []), when] };
            })
          : []),
      ],
      [
        ...(withPersonApproval ? [permit("use", operation.id, [purpose], [sender.party])] : []),
        ...(textApproval ? [permit("distribute", operation.id, [purpose], [sender.party])] : []),
      ],
    )({ owner: principal.party, actor: principal.actor, validFrom: at, validUntil: until }),
  );
  const agreementHandler: OperationHandler = {
    ...f.handler,
    description: { ...f.handler.description, ...service, pattern: "negotiate" },
    contentProfile: {
      identifiers: [purpose, invoice, sender.party],
      vocabulary: {
        "terms.service": { type: "term", values: ["Catalogue"] },
        "terms.compensation.amount": { type: "term", values: ["5"] },
        "terms.compensation.currency": { type: "code", values: ["GBP"] },
        "terms.compensation.payee": { type: "identifier" },
        "terms.invoice": { type: "identifier" },
        "terms.validFrom": { type: "date" },
        "terms.validUntil": { type: "date" },
        "terms.purpose": { type: "identifier" },
      },
    },
    intentForProposal: (ctx) => ({
      action: "use",
      operation: service.id,
      target: service.id,
      recipient: ctx.peer.party,
      conversation: ctx.conversation.id,
      purpose,
      parameters: {},
    }),
    onProposal: (ctx) => ({
      type: "accept",
      intent: required(agreementHandler.intentForProposal?.(ctx, {})),
    }),
    onAgreement: (ctx, agreement, role) => ({
      requiredOutcomes: [],
      ...(role === "offeror"
        ? {
            messages: [
              {
                kind: "receipt",
                body: {
                  ref: required(ctx.message).id,
                  activity: agreement.id,
                  outcome: "completed",
                  final: false,
                },
              },
            ],
          }
        : {}),
    }),
  };
  let paymentParameters: JsonObject | undefined;
  const extraGates = await gates(f);
  const opened = await disk?.(f);
  const make = () => {
    const { recordMirror, ...stores } = opened?.open() ?? {};
    return f.make({
      ...stores,
      mandateJws,
      handlers: [
        {
          ...f.handler,
          ...(prose ? { onInvoke: onInvoke ?? (() => ({ type: "none" as const })) } : {}),
          contentProfile: {
            vocabulary: {},
            ...(prose ? { proseReply: { maxBytes: 1024 } } : {}),
            reliance: {
              id: "urn:reliance:catalogue",
              rules: [
                {
                  id: "urn:rule:catalogue-fitness",
                  claimType,
                  methods: [method, "derived"],
                  maxAgeDays,
                  text: "Current catalogue.",
                  ...(precedence
                    ? { precedence: { sources: [source], freshness: "newer-first" as const } }
                    : {}),
                },
                ...(payment
                  ? [
                      {
                        id: "urn:rule:catalogue-payee-fitness",
                        claimType: "payee-account",
                        methods: [method],
                        maxAgeDays: 1,
                        text: "Current payee account.",
                      },
                    ]
                  : []),
                ...(derived
                  ? [
                      {
                        id: "urn:rule:catalogue-listing-fitness",
                        claimType: listing,
                        methods: [method],
                        maxAgeDays: 1,
                        text: "Current listing.",
                      },
                    ]
                  : []),
              ],
            },
          },
          intentForInvoke: (ctx) => ({
            action: paymentParameters ? "pay" : "use",
            operation: operation.id,
            target: operation.id,
            recipient: ctx.peer.party,
            conversation: ctx.conversation.id,
            purpose,
            parameters: paymentParameters ?? { ...intentParameters },
          }),
        },
        ...(payment ? [agreementHandler] : []),
      ],
      gates: {
        sink: f.trace.sink("receiver"),
        purposes: { [purpose]: payment ? [claimType, "payee-account"] : [claimType] },
        ...(payment ? { identifiers: [invoice, sender.party] } : {}),
        ...(derived ? { rules: [derivationRule] } : {}),
        ...(withStatus
          ? {
              organizations: {
                policy: {
                  registrar: principal.party,
                  statusClaims: [claimType],
                  maxStatusAgeSeconds: 3600,
                  requiredRoles: {},
                },
                resolver: new LocalDocumentResolver(documents),
              },
            }
          : {}),
        ...extraGates,
        ...(recordMirror ? { recordMirror } : {}),
      },
    });
  };
  const runtime = await make();
  if (payment) {
    const supplier = (await f.cast.runtime(sender.name, [agreementHandler])).runtime;
    const offer = await supplier.startNegotiation({
      peer: principal,
      operation: service,
      models: [],
      discover: false,
      configuration: CONFIG_ED25519,
      terms: {
        service: "Catalogue",
        compensation: { amount: "5", currency: "GBP", payee: sender.party },
        invoice,
        purpose,
        validFrom: at,
        validUntil: until,
      },
    });
    const accepted = await runtime.receive(required(offer.outbound[0]).wire);
    const confirmed = await supplier.receive(required(accepted.outbound[0]).wire);
    expect((await runtime.receive(required(confirmed.outbound[0]).wire)).disposition).toBe(
      "accepted",
    );
    supplier.close();
    const binding = "urn:statement:catalogue-payee";
    const jws = await signClaim(issuerKey, {
      id: binding,
      issuer: source,
      subject: sender.party,
      claimType: "payee-account",
      method,
      asOf: at,
      payee: sender.party,
      account,
      reference: invoice,
      validUntil: until,
      terms: {
        policy: {
          id: `${binding}#terms`,
          permissions: [
            permit("use", binding, [purpose]),
            permit("distribute", binding, [purpose], [sender.party]),
          ],
        },
      },
    });
    const admitted = await runtime.admitStatements([{ jws }], {
      task: releaseConversation,
      taskId: releaseConversation,
      purpose,
    });
    expect(admitted).toEqual({
      admitted: 1,
      refused: 0,
    });
    paymentParameters = {
      agreement: required(runtime.agreements()[0]).termsDigest,
      amount: 5,
      currency: "GBP",
      payee: sender.party,
      account,
      reference: invoice,
      validUntil:
        orderValidFor === undefined
          ? until
          : new Date(f.now().getTime() + orderValidFor).toISOString(),
    };
  }
  const statement = (id: string, fields: JsonObject = {}, key = issuerKey) =>
    signClaim(key, {
      id,
      issuer: source,
      claimType,
      method,
      issuedAt: at,
      contentDigest: part.digest,
      ...(withStatus ? { status: { ref: statusRef, id: "catalogue" } } : {}),
      terms: {
        policy: {
          id: `${id}#terms`,
          permissions: [
            permit("use", id, [purpose, otherPurpose]),
            permit("distribute", id, [purpose], [sender.party]),
          ],
        },
      },
      ...fields,
    });
  const admitJws = async (jws: string, { taskId = releaseConversation, ...rest }: Admission = {}) =>
    runtime.admitStatements([{ jws }], {
      task: "catalogue",
      purpose,
      ...(scopedSource ? { subject } : {}),
      ...(taskId === null ? {} : { taskId }),
      ...rest,
    });
  const credential = (jws: string): EvidenceItem => ({
    role: "credential",
    format: "jws-compact",
    value: jws,
  });
  const admit = async (
    id: string,
    fields: JsonObject = {},
    admission: Admission = {},
  ): Promise<EvidenceItem> => {
    const jws = await statement(id, fields);
    expect(await admitJws(jws, admission)).toEqual({ admitted: 1, refused: 0 });
    return credential(jws);
  };
  const send = (
    evidence: EvidenceItem,
    {
      agent = runtime,
      conversation = releaseConversation,
      planPurpose = purpose,
      bare = false,
      relayed = !bare,
    }: {
      agent?: AgentRuntime;
      conversation?: string;
      planPurpose?: string;
      /** Send neither content nor evidence. */
      bare?: boolean;
      /** Send the evidence with the content it covers. */
      relayed?: boolean;
    } = {},
  ) =>
    agent.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      purpose: planPurpose,
      models: [],
      ...(bare ? {} : { evidence: [evidence] }),
      ...(relayed ? { content: [part] } : {}),
      configuration: CONFIG_ED25519,
      discover: false,
      conversation,
    });
  const restart = async () => {
    runtime.close();
    return make();
  };
  return {
    ...f,
    runtime,
    make,
    restart,
    statement,
    admitJws,
    credential,
    admit,
    send,
    setStatus,
    at,
    nextTick,
    issuerKey,
    otherKey,
    paymentParameters: () => paymentParameters,
  };
}

function refused(result: StepResult, reason: string, runtime?: AgentRuntime) {
  expect(result).toMatchObject({ disposition: "rejected", reason, outbound: [] });
  if (runtime) expect(runtime.undeliveredOutbound()).toEqual([]);
}

function released(result: StepResult, evidence: EvidenceItem) {
  expect(result.disposition).toBe("local");
  expect(result.outbound).toHaveLength(1);
  expect(result.outbound[0]?.message.content).toEqual([part]);
  expect(result.outbound[0]?.message.evidence).toContainEqual(evidence);
}

function ledgerTypes(f: Controls): string[] {
  return f.ledger.entries().map(({ record }) => String((record as JsonObject).type));
}

it("refuses an attachment outside credential verification as a content binding", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send({ ...admitted, format: "opaque-attachment" }), "evidence-invalid");
});

it.each([
  ["validUntil", false, "stale-data"],
  ["max age", true, "stale-data"],
  ["source authority", false, "source-not-authoritative"],
  ["organisation status", false, "status-withdrawn"],
] as const)("refuses content after %s lapses (restored: %s)", async (check, restore, reason) => {
  const f = await fixture({
    expiringAuthority: check === "source authority",
    withStatus: check === "organisation status",
  });
  const admitted = await f.admit("urn:statement:catalogue", {
    ...(check === "validUntil" ? { validUntil: f.nextTick } : {}),
    ...(check === "max age"
      ? { asOf: new Date(f.now().getTime() - 2 * 86_400_000 + 1000).toISOString() }
      : {}),
  });
  f.advance(1000);
  if (check === "organisation status") await f.setStatus("withdrawn");
  const runtime = restore ? await f.restart() : f.runtime;
  refused(await f.send(admitted, { agent: runtime }), reason, runtime);
});

it.each([
  [{ purpose: otherPurpose }, "purpose-not-permitted"],
  [{ taskId: "urn:task:other" }, "excessive-scope"],
] as const)("refuses content admitted under a different scope %j", async (admission, reason) => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, admission);
  refused(await f.send(admitted, { agent: await f.restart() }), reason);
});

it("binds same-byte content to the ID of the attached statement", async () => {
  const f = await fixture({ scopedSource: true });
  await f.admit("urn:statement:first");
  const attached = await f.admit("urn:statement:second");
  released(await f.send(attached, { agent: await f.restart() }), attached);
});

it("refuses a release whose plan and intent name different purposes", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue");
  refused(
    await f.send(admitted, { planPurpose: otherPurpose }),
    "purpose-not-permitted",
    f.runtime,
  );
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it("refuses a statement that expires while the recipient is verified", async () => {
  let advanceOnCheck = false;
  const f = await fixture({
    gates: (controls) => ({
      webId: {
        resolve: async () => undefined,
        recipient: async () => {
          if (advanceOnCheck) controls.advance(1000);
          return undefined;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", { validUntil: f.nextTick });
  advanceOnCheck = true;
  refused(await f.send(admitted), "stale-data", f.runtime);
  // The wait recheck refuses before anything is staged for the record.
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it("refuses a statement whose source loses its authority while the recipient is verified", async () => {
  let advanceOnCheck = false;
  const f = await fixture({
    expiringAuthority: true,
    gates: (controls) => ({
      webId: {
        resolve: async () => undefined,
        recipient: async () => {
          if (advanceOnCheck) controls.advance(1000);
          return undefined;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue");
  advanceOnCheck = true;
  refused(await f.send(admitted), "source-not-authoritative", f.runtime);
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it("asks the resolver about a source for the purpose the statement is relied on for", async () => {
  const f = await fixture({
    gates: async (controls) => ({
      resolver: new PurposeResolver(
        {
          principal: principal.name,
          trust: await TrustStore.load(required(controls.cast.trust.get(principal.name))),
          name: (id) => id ?? "unknown",
          ownList: [{ party: sender.party, tasks: [operation.id] }],
        },
        purpose,
      ),
    }),
  });
  const refusedJws = await f.statement("urn:statement:archive");
  expect(await f.admitJws(refusedJws, { purpose: otherPurpose })).toEqual({
    admitted: 0,
    refused: 1,
  });
  const admitted = await f.admit("urn:statement:catalogue");
  released(await f.send(admitted), admitted);
});

it("does not pass on content without terms that the principal admitted for the purpose (control)", async () => {
  const f = await fixture();
  const jws = await f.statement("urn:statement:catalogue", {
    terms: undefined,
  } as unknown as JsonObject);
  expect(await f.admitJws(jws)).toEqual({ admitted: 1, refused: 0 });
  refused(await f.send(f.credential(jws)), "purpose-not-permitted", f.runtime);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({ check: "data-terms", verdict: "fail" }),
  );
});

/** The principal's own relay scope in `sharedTask`. */
const own = { task: sharedTaskId, purpose: otherPurpose, sourceSubject: sender.party };
/** What a peer's delivery of the statement adds there. */
const delivery = { task: sharedTaskId, sourceSubject: sender.party, origin: "peer" as const };

/** A shared gate task where the principal admitted the statement for `otherPurpose` only. */
async function sharedTask(
  gates: Partial<Gates> = {},
  onInvoke?: NonNullable<OperationHandler["onInvoke"]>,
  options: { withPersonApproval?: boolean; autonomousUse?: boolean } = {},
) {
  const f = await fixture({
    ...options,
    prose: true,
    onInvoke,
    gates: () => ({ taskId: sharedTaskId, ...gates }),
  });
  const jws = await f.statement("urn:statement:catalogue");
  expect(await f.admitJws(jws, { purpose: otherPurpose, subject: sender.party })).toEqual({
    admitted: 1,
    refused: 0,
  });
  const evidence = f.credential(jws);
  const deliver = async (i: number, declared: string) =>
    f.runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(i),
        body: { operation, input: {}, basis: { kind: "public" }, purpose: declared },
        evidence: [evidence],
      }),
    );
  const scopes = () =>
    Object.values(f.store.load().contextItems)
      .flat()
      .filter((item) => item.id === "urn:statement:catalogue")
      .at(-1)?.contentAdmission?.scopes;
  return { ...f, evidence, deliver, scopes };
}

/** Terms on a statement that let its reader use it, and with `share` pass it to the recipient. */
const deliveredTerms = (id: string, share: boolean): JsonObject => ({
  policy: {
    id: `${id}#terms`,
    permissions: [
      permit("use", id, [purpose, otherPurpose]),
      ...(share ? [permit("distribute", id, [purpose], [sender.party])] : []),
    ],
  } as unknown as JsonObject,
});

/** A runtime that holds the statement only because a peer delivered it. */
async function deliveredOnly(declared: string, terms: (id: string) => JsonObject | undefined) {
  const f = await fixture({
    prose: true,
    textApproval: true,
    gates: () => ({ taskId: sharedTaskId }),
  });
  const id = "urn:statement:catalogue";
  const given = terms(id);
  const evidence = f.credential(await f.statement(id, { terms: given } as JsonObject));
  expect(
    await f.runtime.receive(
      await craftSigned(f.peer, {
        ...f.message(1),
        body: { operation, input: {}, basis: { kind: "public" }, purpose: declared },
        evidence: [evidence],
      }),
    ),
  ).toMatchObject({ admitted: true });
  return { ...f, evidence };
}

// sst-ans.175: the terms on the item decide whether delivered content is passed on. The rows
// where the peer states the release purpose are controls: only its statement was wrongly read.
describe.each([
  ["another purpose", otherPurpose],
  ["the release purpose (control)", purpose],
])("content a peer delivered while stating %s", (_, declared) => {
  it("is passed on when the issuer permits sharing for the release purpose", async () => {
    const f = await deliveredOnly(declared, (id) => deliveredTerms(id, true));
    // The peer's own message is in the task's context, so the principal decides the exact text.
    const held = await f.send(f.evidence);
    expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const result = await f.runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(held.pendingApproval).actionDigest,
        required(held.conversation),
        "approve",
      ),
    );
    expect(result.outbound.map(({ message }) => message.content)).toEqual([[part]]);
  });

  // UC-8 and UC-10 ask for a permission that names `share`. One that limits neither recipient nor
  // purpose permits it for every recipient and purpose, so it covers this release.
  it("is passed on when the issuer permits sharing without naming a recipient or purpose", async () => {
    const f = await deliveredOnly(declared, (id) => ({
      policy: {
        id: `${id}#terms`,
        permissions: [
          permit("use", id, [purpose, otherPurpose]),
          { action: "distribute", target: id },
        ],
      } as unknown as JsonObject,
    }));
    const held = await f.send(f.evidence);
    expect(held).toMatchObject({ disposition: "pending-approval", outbound: [] });
    const result = await f.runtime.submitApproval(
      await f.cast.approval(
        principal.name,
        required(held.pendingApproval).actionDigest,
        required(held.conversation),
        "approve",
      ),
    );
    expect(result.outbound.map(({ message }) => message.content)).toEqual([[part]]);
  });

  it.each([
    ["the issuer permits only use", (id: string) => deliveredTerms(id, false), "not-authorised"],
    ["the item has no terms", () => undefined, "purpose-not-permitted"],
    [
      "a holder tightened terms that permitted sharing",
      (id: string) => ({
        policy: {
          id: `${id}#holder`,
          permissions: [permit("use", id, [purpose, otherPurpose])],
          prohibitions: [{ action: "distribute", target: id }],
        } as unknown as JsonObject,
        inherited: [{ target: id, terms: deliveredTerms(id, true) }],
      }),
      "prohibited",
    ],
  ] as const)("is stopped when %s", async (_case, terms, reason) => {
    const f = await deliveredOnly(declared, terms);
    refused(await f.send(f.evidence), reason, f.runtime);
    expect(f.trace.events()).toContainEqual(
      expect.objectContaining({
        part: "outbound-gate",
        check: "data-terms",
        verdict: "fail",
        reason,
      }),
    );
    expect(ledgerTypes(f)).not.toContain("message-out");
  });
});

it("adds no relay scope for a peer message that asks for more evidence", async () => {
  const f = await sharedTask({
    actionClaims: [{ action: operation.id, claims: ["credit.score"] }],
  });
  expect((await f.deliver(1, purpose)).admitted).not.toBe(true);
  expect(f.scopes()).toEqual([own]);
});

/** The agent reads the statement from its publisher itself, under a grant for one purpose. */
async function fetchedFor(granted: string) {
  const f = await fixture({
    prose: true,
    textApproval: true,
    gates: () => ({ taskId: sharedTaskId }),
  });
  const id = "urn:statement:catalogue";
  const ref = "urn:resource:catalogue";
  const grant: ResourceGrant = {
    type: "ResourceGrant",
    id: "urn:grant:catalogue",
    issuer: source,
    ref,
    reader: { actor: principal.actor, party: principal.party },
    items: [{ id, claimType }],
    purpose: granted,
    validUntil: "2026-12-01T00:00:00.000Z",
  };
  const reference = {
    ref,
    claimTypes: [claimType],
    grant: await signStatement(f.issuerKey, "awp-resource-grant+jws", grant),
  };
  const jws = await f.statement(id, { resourceGrant: reference.grant });
  const reader = { read: async () => ({ ok: true as const, jws, grant }) };
  expect(await f.runtime.readReference(reference, reader, granted, id)).toMatchObject({ ok: true });
  return { ...f, evidence: f.credential(jws), reference, reader, id };
}

it("does not read a statement after a state save that was not synced", async () => {
  const f = await fetchedFor(purpose);
  const failure = new SnapshotNotSyncedError(new Error("Directory sync failed"));
  const engine = f.runtime as unknown as {
    store: { save(state: unknown): void };
    saveState(): void;
    outbound: { stopBoundary(ref: string): unknown };
  };
  const read = vi.spyOn(f.reader, "read");
  vi.spyOn(engine.store, "save").mockImplementationOnce(() => {
    throw failure;
  });
  // The second check comes after the signature, right before the request.
  vi.spyOn(engine.outbound, "stopBoundary")
    .mockReturnValueOnce(undefined)
    .mockImplementationOnce(() => {
      expect(() => engine.saveState()).toThrow(failure);
      return undefined;
    });
  await expect(f.runtime.readReference(f.reference, f.reader, purpose, f.id)).rejects.toBe(failure);
  expect(read).not.toHaveBeenCalled();
});

it("releases a statement the agent fetched for the release purpose (control)", async () => {
  const f = await fetchedFor(purpose);
  released(await f.send(f.evidence), f.evidence);
});

it.each([
  ["and nobody delivered it (control)", false],
  ["and a peer then delivers it for the same task", true],
])("keeps the purpose limit of a statement the agent fetched itself, %s", async (_, delivered) => {
  const f = await fetchedFor(otherPurpose);
  if (delivered)
    expect(
      await f.runtime.receive(
        await craftSigned(f.peer, {
          ...f.message(1),
          body: { operation, input: {}, basis: { kind: "public" }, purpose },
          evidence: [f.evidence],
        }),
      ),
    ).toMatchObject({ admitted: true });
  // The issuer's terms permit sharing for the release purpose; the fetch was for another one.
  refused(await f.send(f.evidence), "purpose-not-permitted", f.runtime);
});

it.each([
  [purpose, true],
  [otherPurpose, false],
])("keeps the purpose of the agent's own request with the answer: %s", async (asked, allowed) => {
  const f = await sharedTask();
  f.runtime.close();
  saveLegacyAdmission(f, "urn:statement:catalogue", {
    scopes: [{ ...delivery, requestPurpose: asked }, delivery],
  });
  const runtime = await f.make();
  const result = await f.send(f.evidence, { agent: runtime });
  if (allowed) released(result, f.evidence);
  else refused(result, "purpose-not-permitted", runtime);
});

it("records the purpose of the agent's own request with a statement that answers it", async () => {
  const f = await fixture({ prose: true, gates: () => ({ taskId: sharedTaskId }) });
  const request = await f.runtime.startInvocation({
    peer: sender,
    operation,
    input: {},
    basis: { kind: "public" },
    purpose,
    models: [],
    configuration: CONFIG_ED25519,
    discover: false,
    conversation: "urn:conversation:catalogue:1",
  });
  const ref = required(request.outbound[0]).id;
  const answer = {
    ...f.message(1),
    kind: "deliver",
    inReplyTo: ref,
    body: { ref, operation, output: {}, basis: { kind: "invocation", invocation: ref } },
    evidence: [f.credential(await f.statement("urn:statement:catalogue"))],
  };
  expect(await f.runtime.receive(await craftSigned(f.peer, answer))).toMatchObject({
    admitted: true,
  });
  const item = Object.values(f.store.load().contextItems)
    .flat()
    .find(({ id }) => id === "urn:statement:catalogue");
  expect(item?.contentAdmission?.scopes).toEqual([{ ...delivery, requestPurpose: purpose }]);
});

it("records a peer's delivery without the purpose the peer stated", async () => {
  const f = await sharedTask();
  expect(await f.deliver(1, purpose)).toMatchObject({ admitted: true });
  // A second delivery for the task adds nothing, whatever purpose the peer states with it.
  expect(await f.deliver(2, otherPurpose)).toMatchObject({ admitted: true });
  expect(f.scopes()).toEqual([own, delivery]);
});

// Controls: a refused message never added a scope.
it.each([
  "refuse",
  "indeterminate",
] as const)("adds no relay scope for a peer message its handler answers with %s", async (type) => {
  const f = await sharedTask({}, () => ({ type, reason: "not-authorised" }));
  expect((await f.deliver(1, purpose)).admitted).not.toBe(true);
  expect(f.scopes()).toEqual([own]);
});

// "deny" is a control: the principal's own scope was kept there before too.
it.each([
  "approve",
  "deny",
] as const)("adds the relay scope of a message whose answer the principal had to decide on %s", async (decision) => {
  const f = await sharedTask(
    {},
    (ctx) => ({
      type: "deliver",
      output: {},
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: ctx.peer.party,
        conversation: ctx.conversation.id,
        purpose,
        parameters: {},
      },
    }),
    { withPersonApproval: true, autonomousUse: false },
  );
  const held = await f.deliver(1, purpose);
  expect(held).toMatchObject({ disposition: "pending-approval" });
  expect(f.scopes()).toEqual([own]);
  const runtime = await f.restart();
  const result = await runtime.submitApproval(
    await f.cast.approval(
      principal.name,
      required(held.pendingApproval).actionDigest,
      required(held.conversation),
      decision,
    ),
  );
  expect(result).toMatchObject({ disposition: "accepted", outbound: [{}] });
  expect(f.scopes()).toEqual(decision === "approve" ? [own, delivery] : [own]);
});

// The first limit is a control: only the last one, on a request's purpose, was not kept.
it("bounds the deliveries kept for one statement and keeps the principal's own scopes", () => {
  let scopes = addContentScope([], own);
  for (let i = 0; i < MAX_PEER_CONTENT_SCOPES + 2; i++)
    scopes = addContentScope(scopes, { ...delivery, task: `urn:task:${i}` });
  expect(scopes).toHaveLength(MAX_PEER_CONTENT_SCOPES + 1);
  expect(scopes[0]).toEqual(own);
  expect(scopes[1]?.task).toBe("urn:task:2");
  // A purpose limit from the agent's own request is not pushed out either.
  const asked = { ...delivery, requestPurpose: purpose };
  scopes = addContentScope([], asked);
  for (let i = 0; i < MAX_PEER_CONTENT_SCOPES + 2; i++)
    scopes = addContentScope(scopes, { ...delivery, task: `urn:task:${i}` });
  expect(scopes[0]).toEqual(asked);
});

it("reads the purpose older saved state kept with a delivery only as a limit", async () => {
  const refuses = await deliveredOnly(purpose, (id) => deliveredTerms(id, false));
  refuses.runtime.close();
  // The saved purpose is the release purpose, and still the terms do not permit sharing.
  saveLegacyAdmission(refuses, "urn:statement:catalogue", { scopes: [{ ...delivery, purpose }] });
  const restored = await refuses.make();
  refused(await refuses.send(refuses.evidence, { agent: restored }), "not-authorised", restored);
  // That state did not say who set the purpose, so another one stops the release.
  const f = await sharedTask();
  f.runtime.close();
  saveLegacyAdmission(f, "urn:statement:catalogue", {
    scopes: [{ ...delivery, purpose: otherPurpose }],
  });
  const runtime = await f.make();
  refused(await f.send(f.evidence, { agent: runtime }), "purpose-not-permitted", runtime);
});

it("reads the purpose of a delivery saved in the earlier shapes only as a limit", () => {
  const admittingDelivery = { receipt: "urn:receipt:catalogue", task: sharedTaskId };
  const fact = { admittingDelivery, admittedPurpose: otherPurpose } as AdmittedFact;
  const limit = { requestPurpose: otherPurpose };
  expect(contentScopesOf(fact)).toEqual([{ task: sharedTaskId, origin: "peer", ...limit }]);
  expect(
    contentScopesOf({
      ...fact,
      contentAdmission: { task: sharedTaskId, sourceSubject: sender.party },
    }),
  ).toEqual([{ ...delivery, ...limit }]);
});

it("reads the untagged scopes saved with a delivery as that peer's delivery", () => {
  const { origin: _origin, ...saved } = { ...delivery, purpose: otherPurpose };
  const read = (scopes: ContentAdmissionScope[], admission: object = {}, task = sharedTaskId) =>
    contentScopesOf({
      admittingDelivery: { receipt: "urn:receipt:catalogue", task },
      admittedPurpose: otherPurpose,
      contentAdmission: { scopes, ...admission },
    } as unknown as AdmittedFact);
  const peers = { ...delivery, requestPurpose: otherPurpose };
  expect(read([saved])).toEqual([peers]);
  // Of several for the task, the delivery is the one with its purpose. The others stay.
  expect(read([{ ...saved, purpose }, saved])).toEqual([{ ...saved, purpose }, peers]);
  expect(read([saved], {}, "urn:task:other")).toEqual([saved]);
  // State that says who added each scope is read as it is.
  expect(read([saved, delivery])).toEqual([saved, delivery]);
  expect(read([saved], { origins: true })).toEqual([saved]);
});

it("lets the item's own terms decide about a delivery saved without its origin", async () => {
  for (const [terms, reason] of [
    [() => undefined, "purpose-not-permitted"],
    [(id: string) => deliveredTerms(id, false), "not-authorised"],
  ] as const) {
    const f = await deliveredOnly(purpose, terms);
    f.runtime.close();
    const { origin: _origin, ...saved } = { ...delivery, purpose };
    saveLegacyAdmission(
      f,
      "urn:statement:catalogue",
      { scopes: [saved] },
      { receipt: "urn:receipt:catalogue", task: sharedTaskId },
    );
    const runtime = await f.make();
    refused(await f.send(f.evidence, { agent: runtime }), reason, runtime);
  }
});

it("refuses a statement that expires while the record mirror flushes the staged release", async () => {
  let flushes = 0;
  let advanceOn: number | undefined;
  const f = await fixture({
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          flushes++;
          if (flushes === advanceOn) controls.advance(1000);
          return true;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", { validUntil: f.nextTick });
  // The second flush of this release mirrors the staged records just before the outbox.
  advanceOn = flushes + 2;
  refused(await f.send(admitted), "stale-data", f.runtime);
  expect(flushes).toBe(advanceOn);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "message-release-aborted", reason: "stale-data" }),
  );
  expect(f.store.load().outbox).toEqual({});
});

it("names the rule in force when the delivery row of a relayed message is written", async () => {
  let flushes = 0;
  let advanceOn: number | undefined;
  const f = await fixture({
    nextRule: true,
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          if (++flushes === advanceOn) controls.advance(1000);
          return true;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue");
  // The flush right before the delivery row, after the last older check of the rule.
  advanceOn = flushes + 3;
  released(await f.send(admitted), admitted);
  const entries = f.ledger.entries();
  const out = required(entries.find(({ record }) => record.type === "message-out")).record;
  const decisions = entries.filter(
    ({ record }) =>
      record.type === "authorisation-decision" && record.actionDigest === out.actionDigest,
  );
  const [first, last] = [decisions[0], decisions.at(-1)].map((entry) => required(entry));
  expect(last?.seq).toBe(out.releaseDecision);
  expect(first?.record.matchedRule).toMatch(/^sha-256:/);
  expect(last?.record.matchedRule).toMatch(/^sha-256:/);
  expect(last?.record.matchedRule).not.toBe(first?.record.matchedRule);
  expect(await f.runtime.auditRecord()).toMatchObject({ judged: 1, inside: 1, outside: [] });
});

it("judges a payment that was made without a record mirror", async () => {
  const f = await fixture({ payment: true });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  released(await f.send(evidence), evidence);
  expect(ledgerTypes(f)).toContain("payment-reserved");
  // The message that opened the conversation, and the payment.
  expect(await f.runtime.auditRecord()).toMatchObject({
    ok: true,
    judged: 2,
    inside: 2,
    unjudged: 0,
    outside: [],
  });
});

it.each([
  ["relayed", false],
  ["not relayed", true],
])("keeps a payment under the rule that reserved it when that rule ends in the flush (%s)", async (_, bare) => {
  let advance = false;
  const f = await fixture({
    nextRule: true,
    payment: true,
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          const reserved = controls.ledger
            .entries()
            .some(({ record }) => record.type === "payment-reserved");
          if (reserved && !advance) {
            advance = true;
            controls.advance(1000);
          }
          return true;
        },
      },
    }),
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const before = f.store.load();
  refused(await f.send(evidence, { bare }), "approval-mismatch");
  expect(advance).toBe(true);
  const after = f.store.load();
  for (const section of ["outbox", "paymentTotals", "paymentReservations"] as const)
    expect(after[section], section).toEqual(before[section]);
  const types = ledgerTypes(f);
  expect(types.filter((type) => type === "payment-reservation-released")).toHaveLength(1);
});

it.each([
  ["ends", false],
  ["gives way to another one only", true],
])("stops a payment whose rule %s between its delivery row and its reservation", async (_, returns) => {
  const f = await fixture({ nextRule: true, payment: true });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const before = f.store.load();
  const gate = f.runtime["outbound"];
  const ensure = gate.ensureRecord.bind(gate);
  let advanced = false;
  // Without a mirror, the delivery row comes first. This is the last wait before the payment.
  const rowWritten = () =>
    records(f).some((r) => r.type === "message-out" && r.conversation === releaseConversation);
  const wait = vi.spyOn(gate, "ensureRecord").mockImplementation((...args) => {
    if (!advanced && rowWritten()) {
      expect(ledgerTypes(f)).not.toContain("payment-reserved");
      advanced = true;
      f.advance(1000);
    }
    return ensure(...args);
  });
  // The first rule applies again right after the payment is charged to the other one.
  const seal = gate.seal.bind(gate);
  const reserve = vi.spyOn(gate, "seal").mockImplementation((...args) => {
    const sealed = seal(...args);
    if (returns && advanced && sealed.payment) f.advance(-1000);
    return sealed;
  });
  refused(await f.send(evidence), "approval-mismatch");
  wait.mockRestore();
  reserve.mockRestore();
  expect(advanced).toBe(true);
  const after = f.store.load();
  for (const section of ["outbox", "paymentTotals", "paymentReservations"] as const)
    expect(after[section], section).toEqual(before[section]);
  const types = ledgerTypes(f);
  expect(types).toContain("message-release-aborted");
  expect(types.filter((type) => type === "payment-reservation-released")).toHaveLength(1);
});

it("keeps every admission scope instead of the last one written", async () => {
  const f = await fixture();
  const jws = await f.statement("urn:statement:catalogue");
  const evidence = f.credential(jws);
  // Admitted for this conversation, then again by the host without a task.
  expect(await f.admitJws(jws)).toEqual({ admitted: 1, refused: 0 });
  expect(await f.admitJws(jws, { taskId: null })).toEqual({ admitted: 1, refused: 0 });
  // A re-admission in another conversation for another purpose adds only that scope.
  expect(await f.admitJws(jws, { taskId: otherConversation, purpose: otherPurpose })).toEqual({
    admitted: 1,
    refused: 0,
  });
  const runtime = await f.restart();
  refused(
    await f.send(evidence, { agent: runtime, conversation: otherConversation }),
    "excessive-scope",
    runtime,
  );
  released(await f.send(evidence, { agent: runtime }), evidence);
  const scopes = Object.values(f.store.load().contextItems)
    .flat()
    .filter((item) => item.id === "urn:statement:catalogue")
    .map((item) => item.contentAdmission?.scopes);
  expect(scopes.at(-1)).toEqual([
    { task: releaseConversation, purpose },
    { task: otherConversation, purpose: otherPurpose },
  ]);
});

it("records no wildcard task for an admission without one, also after a restart", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, { taskId: null });
  refused(await f.send(admitted), "excessive-scope", f.runtime);
  const runtime = await f.restart();
  refused(
    await f.send(admitted, { agent: runtime, conversation: otherConversation }),
    "excessive-scope",
  );
});

it("binds a statement admitted in one conversation only in that conversation", async () => {
  const f = await fixture();
  const admitted = await f.admit("urn:statement:catalogue", {}, { taskId: otherConversation });
  refused(await f.send(admitted), "excessive-scope", f.runtime);
  const runtime = await f.restart();
  refused(
    await f.send(admitted, { agent: runtime, conversation: "urn:conversation:catalogue-third" }),
    "excessive-scope",
  );
  released(await f.send(admitted, { agent: runtime, conversation: otherConversation }), admitted);
});

it("refuses relayed content on a release that asks for pod access", async () => {
  const f = await fixture({
    intentParameters: { access: [] },
    gates: (controls) => {
      const storage = new FictionalSolidStorage(
        "https://storage.example",
        "urn:test:storage",
        controls.receiver.ownerKey,
        () => controls.now().toISOString(),
      );
      return {
        accessPod: new EvidencePod(
          storage,
          principal.party,
          principal.actor,
          controls.receiver.actorKey,
        ),
      };
    },
  });
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send(admitted), "evidence-invalid", f.runtime);
});

/** A catalogue its publisher derived from its own listing. */
async function derivedFixture(gates?: (f: Controls) => Partial<Gates>) {
  const f = await fixture({ derived: true, ...(gates ? { gates } : {}) });
  const value = 12;
  const admitted = await f.admit("urn:statement:derived-catalogue", {
    method: "derived",
    asOf: f.at,
    value,
    // The annualised rule declares a reporting period (PR 886 review M1).
    period: { start: "2025-12", end: "2026-11" },
    derivation: {
      rule: derivationRule.id,
      ruleDigest: digestOf(derivationRule),
      assurance: "by-source",
      deriver: source,
      params: derivationRule.params,
      at: f.at,
      inputs: [
        {
          id: "urn:statement:listing",
          digest: digestOf({ listing: "fictional" }),
          issuer: source,
          claimType: listing,
          method,
          asOf: f.at,
        },
      ],
      basis: [method],
      outputDigest: digestOf(value),
    },
  });
  return { ...f, admitted };
}

it("rechecks the inputs of a derived statement at release", async () => {
  const f = await derivedFixture();
  f.advance(1000);
  // Another message came in before. The check at release is not about that one.
  const incoming = await f.runtime.receive(await f.signed(1));
  const before = f.ledger.entries().length;
  const waiting = f.runtime.undeliveredOutbound();
  refused(await f.send(f.admitted), "source-not-authoritative");
  expect(f.runtime.undeliveredOutbound()).toEqual(waiting);
  const rows = f.ledger
    .entries()
    .slice(before)
    .map(({ record }) => record);
  const recheck = rows.filter((row) => row.type === "gate-check" && row.gate === "inbound-gate");
  const stop = required(rows.find((row) => row.type === "gate-decision"));
  expect(recheck.length).toBeGreaterThan(0);
  for (const row of recheck) {
    expect(row.statementDigest).toBe(digestBytes(f.admitted.value));
    expect(row.messageId).not.toBe(required(incoming.messageId));
    for (const name of ["messageId", "messageDigest", "digestBasis", "configuration"])
      expect(row[name], name).toBe(stop[name]);
  }
});

// "just before" is a control.
it.each([
  ["just before", 999],
  ["when", 1000],
])("checks again after the recipient check, %s an input's source loses its authority: %i ms", async (_, ms) => {
  let wait = 0;
  const f = await derivedFixture((controls) => ({
    webId: {
      resolve: async () => undefined,
      recipient: async () => {
        controls.advance(wait);
        wait = 0;
        return undefined;
      },
    },
  }));
  wait = ms;
  const result = await f.send(f.admitted);
  expect(wait).toBe(0);
  if (ms < 1000) released(result, f.admitted);
  else {
    refused(result, "source-not-authoritative", f.runtime);
    expect(ledgerTypes(f)).not.toContain("message-out");
  }
});

// "just before" is a control.
it.each([
  ["a statement's source", "just before", 999],
  ["a statement's source", "when", 1000],
  ["an input's source", "just before", 999],
  ["an input's source", "when", 1000],
])("hands over a waiting message with a relayed part only while the source still counts: %s, %s it loses its authority", async (whose, _, ms) => {
  const f =
    whose === "an input's source"
      ? await derivedFixture()
      : await fixture({ expiringAuthority: true });
  const admitted = (
    "admitted" in f ? f.admitted : await f.admit("urn:statement:catalogue")
  ) as EvidenceItem;
  const sent = await f.send(admitted);
  released(sent, admitted);
  const { id } = required(sent.outbound[0]);
  const waits = (agent: AgentRuntime) => agent.undeliveredOutbound().some((out) => out.id === id);
  expect(waits(f.runtime)).toBe(true);
  f.advance(ms);
  expect(waits(f.runtime)).toBe(ms < 1000);
  // The questions about the source are saved with the message.
  expect(waits(await f.restart())).toBe(ms < 1000);
});

it("refuses content whose binding credential leaves the prepared message", async () => {
  const stripping = {
    offer: async (message: MessageNode) => {
      message.evidence = [];
      return undefined;
    },
    check: async () => ({ state: "not-applicable" as const }),
  } as unknown as AgreementCredentialProtocol;
  const f = await fixture({ gates: () => ({ agreementCredential: stripping }) });
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send(admitted), "evidence-invalid", f.runtime);
});

it("refuses content whose statement terms deny the actual recipient", async () => {
  const f = await fixture();
  const id = "urn:statement:catalogue";
  const admitted = await f.admit(id, {
    terms: {
      policy: {
        id: `${id}#terms`,
        permissions: [
          permit("use", id, [purpose]),
          permit("distribute", id, [purpose], ["urn:party:elsewhere"]),
        ],
      },
    } as unknown as JsonObject,
  });
  refused(await f.send(admitted), "not-authorised", f.runtime);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({ part: "outbound-gate", check: "data-terms", verdict: "fail" }),
  );
});

it("refuses a binding credential with a bad signature or the wrong signer", async () => {
  const f = await fixture({ otherSigner: true });
  const admitted = await f.admit("urn:statement:catalogue");
  const [header, payload, signature] = admitted.value.split(".");
  const flipped = `${required(signature).startsWith("A") ? "B" : "A"}${required(signature).slice(1)}`;
  refused(
    await f.send({ ...admitted, value: `${header}.${payload}.${flipped}` }),
    "evidence-invalid",
    f.runtime,
  );
  // The same statement signed by a key pinned for another issuer.
  const resigned = f.credential(await f.statement("urn:statement:catalogue", {}, f.otherKey));
  const claimOf = (jws: string) =>
    JSON.parse(Buffer.from(required(jws.split(".")[1]), "base64url").toString());
  expect(digestOf(claimOf(resigned.value))).toBe(digestOf(claimOf(admitted.value)));
  refused(
    await f.send(resigned, { conversation: otherConversation }),
    "evidence-invalid",
    f.runtime,
  );
});

it("refuses changed statement bytes under the admitted identifier before any release check", async () => {
  const f = await fixture();
  await f.admit("urn:statement:catalogue");
  const changed = f.credential(
    await f.statement("urn:statement:catalogue", { issuedAt: f.nextTick }),
  );
  refused(await f.send(changed), "evidence-invalid", f.runtime);
  expect(f.trace.events()).not.toContainEqual(
    expect.objectContaining({
      caption: "The outgoing statement differs from the one admitted under this identifier.",
    }),
  );
});

const validFor30ms = (now: number) => ({ validUntil: new Date(now + 30).toISOString() });
const twoDaysOldIn30ms = (now: number) => ({
  asOf: new Date(now - 2 * 86_400_000 + 30).toISOString(),
});
it.each([
  ["validity of a relayed statement", validFor30ms, 1, false],
  ["age of a relayed statement", twoDaysOldIn30ms, 1, false],
  ["age in whole days of a relayed statement", twoDaysOldIn30ms, 1.5, false],
  ["validity of a statement that the action needs", validFor30ms, 1, true],
  ["age of a statement that the action needs", twoDaysOldIn30ms, 1, true],
] as const)(
  "ends the wait for the record with the %s (CORE-OUT-9a)",
  async (_, fields, maxAgeDays, bare) => {
    let available = true;
    const f = await fixture({
      maxAgeDays,
      gates: () => ({
        ...(bare
          ? {
              taskId: releaseConversation,
              actionClaims: [{ action: operation.id, claims: [claimType] }],
            }
          : {}),
        recordMirror: {
          flush: async () => available,
          recover: () => new Promise<void>(() => {}),
          maxWaitMs: 60_000,
        },
      }),
    });
    const admitted = await f.admit("urn:statement:catalogue", fields(f.now().getTime()));
    available = false;
    const from = f.trace.events().length;
    refused(await f.send(admitted, { bare }), "record-unavailable", f.runtime);
    const events = f.trace.events().slice(from);
    expect(events.filter(recordWait)).toEqual([]);
    expect(events.filter(({ part }) => part === "outbound-gate").slice(-2)).toMatchObject([
      { check: "evidence", verdict: "indeterminate", reason: "record-unavailable" },
      { outcome: "stop", reason: "record-unavailable" },
    ]);
  },
  10_000,
);

it("ends the wait for the record with the validity of a payment order (CORE-OUT-9a)", async () => {
  let available = true;
  const wait = controlledWait(29, 1);
  const f = await fixture({
    payment: true,
    orderValidFor: 30,
    gates: () => ({
      recordMirror: {
        flush: async () => {
          if (!available) wait.begin();
          return available;
        },
        recover: wait.recover,
        maxWaitMs: 60_000,
      },
    }),
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  available = false;
  const from = f.trace.events().length;
  try {
    refused(await f.send(evidence, { bare: true }), "record-unavailable");
  } finally {
    vi.useRealTimers();
  }
  expect(wait.waiting).toEqual([1, 0]);
  expect(queued(f.runtime)).toEqual([]);
  const events = f.trace.events().slice(from);
  expect(events.filter(recordWait)).toEqual([]);
  expect(events.filter(({ part }) => part === "outbound-gate").slice(-2)).toMatchObject([
    { check: "evidence", verdict: "indeterminate", reason: "record-unavailable" },
    { outcome: "stop", reason: "record-unavailable" },
  ]);
});

it("refuses a statement superseded by a newer one", async () => {
  const f = await fixture({ precedence: true });
  const older = await f.admit("urn:statement:older", {
    asOf: new Date(f.now().getTime() - 3_600_000).toISOString(),
  });
  await f.admit("urn:statement:newer", {
    asOf: f.at,
    contentDigest: digestContent("The catalogue opens on Wednesday."),
  });
  refused(await f.send(older), "evidence-invalid", f.runtime);
});

it("refuses an authored reply that copies held relayed content", async () => {
  const f = await fixture({ prose: true });
  await f.admit("urn:statement:catalogue");
  const incoming = await f.runtime.receive(await f.signed(1));
  expect(incoming).toMatchObject({ disposition: "accepted", admitted: true });
  const reply = (text: string): ReplyPlan => {
    const conversation = required(incoming.conversation);
    const inReplyTo = required(incoming.messageId);
    return {
      kind: "reply",
      inReplyTo,
      digest: required(incoming.messageDigest),
      text,
      intent: {
        action: "use",
        operation: operation.id,
        recipient: sender.party,
        target: operation.id,
        conversation,
        purpose,
        parameters: { inReplyTo, contentDigest: digestContent(text) },
      },
    };
  };
  const conversation = required(incoming.conversation);
  refused(await f.runtime.sendMessage(conversation, reply(part.bytes)), "evidence-invalid");
  const own = await f.runtime.sendMessage(conversation, reply("We open on Tuesday."));
  // Prose the core wrote itself reaches the ordinary context check instead.
  expect(own).toMatchObject({ reason: "context-not-clear" });
});

function records(f: Controls): JsonObject[] {
  return f.ledger.entries().map(({ record }) => record as JsonObject);
}

/** Rewrites the saved admission of a statement into the single-scope shape of c21cd6d28. */
function saveLegacyAdmission(
  f: Controls,
  id: string,
  legacy: NonNullable<AdmittedFact["contentAdmission"]>,
  delivery?: { receipt: string; task: string },
) {
  const state = f.store.load();
  for (const items of Object.values(state.contextItems))
    for (const item of items as unknown as Record<string, unknown>[])
      if (item.id === id) {
        item.contentAdmission = legacy;
        if (delivery) item.admittingDelivery = delivery;
      }
  f.store.save(state);
}

it.each([
  { failure: "expiry", reason: "stale-data" },
  { failure: "unavailable", reason: "record-unavailable" },
  { failure: "rejected flush", reason: "record-unavailable" },
])("leaves an approved release unstaged on final flush $failure", async ({ failure, reason }) => {
  let armed = false;
  const f = await fixture({
    withPersonApproval: true,
    gates: (controls) => ({
      // The principal decides every use, so the release consumes an approval when announced.
      personDecisions: [{ action: "use" }],
      recordMirror: {
        flush: async () => {
          // Fail the write-ahead flush, before the release effects are staged.
          if (armed && ledgerTypes(controls).includes("message-release-intended")) {
            armed = false;
            if (failure === "unavailable") return false;
            if (failure === "rejected flush") throw new Error("mirror unavailable");
            controls.advance(1000);
          }
          return true;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", {
    subject,
    validUntil: f.nextTick,
  });
  const held = await f.send(admitted);
  const pending = required(held.pendingApproval);
  const approval = await f.cast.approval(
    principal.name,
    pending.actionDigest,
    pending.intent.conversation,
  );
  const eventsBefore = f.trace.events().length;
  const before = f.store.load();
  expect(before.domain[`_purpose:${releaseConversation}`]).toBeUndefined();
  armed = true;
  refused(await f.runtime.submitApproval(approval), reason, f.runtime);
  expect(armed).toBe(false);
  const types = ledgerTypes(f);
  expect(types).toContain("message-release-intended");
  expect(types).not.toContain("message-out");
  expect(records(f)).toContainEqual(
    expect.objectContaining({ type: "message-release-aborted", reason }),
  );
  expect(types).not.toContain("item-released");
  // No go decision, no consumed approval and no carriage event for the packet.
  expect(records(f)).not.toContainEqual(
    expect.objectContaining({ type: "gate-decision", gate: "outbound-gate", outcome: "go" }),
  );
  expect(types).not.toContain("approval-consumed");
  const id = required(records(f).find((record) => record.type === "approval")?.id as string);
  const after = f.store.load();
  expect(after.usedApprovals[id]).toBeUndefined();
  expect(f.trace.events().slice(eventsBefore)).not.toContainEqual(
    expect.objectContaining({ part: "transport", kind: "message-out" }),
  );
  expect(after.outbox).toEqual({});
  expect(after.taskBudgets).toEqual(before.taskBudgets);
  expect(after.conversations).toEqual(before.conversations);
  expect(after.domain[`_purpose:${releaseConversation}`]).toBeUndefined();
  expect(after.recordMessages).toEqual(before.recordMessages);
  expect(after.duties.transfers).toEqual(before.duties.transfers);
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, judged: 0, unjudged: 0 });
});

it("audits a relayed release after the final record flush recovers", async () => {
  let finalFlushes = 0;
  let recoveries = 0;
  const f = await fixture({
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          if (!ledgerTypes(controls).includes("message-release-intended")) return true;
          if (ledgerTypes(controls).includes("item-released")) return true;
          finalFlushes++;
          return finalFlushes > 1;
        },
        recover: async () => {
          recoveries++;
        },
        maxWaitMs: 60_000,
      },
    }),
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const result = await f.send(evidence);
  released(result, evidence);
  // One write failed, one followed the wait and one gave the first attempt back. The new
  // evaluation has written two more.
  expect(finalFlushes).toBe(5);
  expect(recoveries).toBe(1);
  const message = required(result.outbound[0]).id;
  expect(records(f)).toContainEqual(
    expect.objectContaining({
      type: "item-released",
      message,
      subject,
      to: { actor: sender.actor, party: sender.party },
    }),
  );
  const state = f.store.load();
  expect(state.recordMessages[message]?.direction).toBe("out");
  expect(state.domain[`_purpose:${releaseConversation}`]).toEqual({
    owner: releaseConversation,
    value: purpose,
  });
  expect(await f.runtime.auditRecord()).toMatchObject({
    ok: true,
    judged: 1,
    inside: 1,
    unjudged: 0,
    outside: [],
  });
});

function catalogueRecordMirror(
  controls: Controls,
  providerKey: Awaited<ReturnType<typeof testKey>>,
): PodRecordMirror {
  const origin = "https://record-provider.example";
  const storage = new FictionalSolidStorage(origin, `${origin}/#provider`, providerKey, () =>
    controls.now().toISOString(),
  );
  return new PodRecordMirror(
    storage,
    "https://operator.example/agent",
    "https://principal.example/#me",
    controls.receiver.actorKey,
    controls.receiver.ownerKey,
    () => controls.ledger,
  );
}

it("refuses relayed carriage if the mirror goes offline after accepting the staged records", async () => {
  let mirror: PodRecordMirror | undefined;
  let stagedHead: number | undefined;
  const providerKey = await testKey("outbound-content-binding/mirror-provider");
  const f = await fixture({
    gates: (controls) => {
      const pod = catalogueRecordMirror(controls, providerKey);
      mirror = pod;
      const setup = pod.setup();
      return {
        recordMirror: {
          flush: async () => {
            await setup;
            const ready = await pod.flush();
            if (
              ready &&
              stagedHead === undefined &&
              ledgerTypes(controls).includes("item-released")
            ) {
              stagedHead = pod.count;
              pod.storage.available = false;
            }
            return ready;
          },
        },
      };
    },
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const result = await f.send(evidence);
  expect(result.disposition).toBe("rejected");
  refused(result, "record-unavailable", f.runtime);
  const pod = required(mirror);
  expect(pod.count).toBe(required(stagedHead));
  const delivery = required(f.ledger.entries().find(({ record }) => record.type === "message-out"));
  expect(delivery.seq).toBeGreaterThan(pod.count);
  expect(records(f)).toContainEqual(
    expect.objectContaining({
      type: "message-release-aborted",
      id: delivery.record.id,
      reason: "record-unavailable",
    }),
  );
  expect(f.trace.events()).not.toContainEqual(
    expect.objectContaining({ part: "transport", kind: "message-out" }),
  );
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, judged: 0, unjudged: 0 });
});

it.each([
  ["message-out", 1],
  ["item-released", 0],
  ["payment-reserved", 0],
] as const)("rolls back a paid relay whose %s append fails (sst-ans.182)", async (failing, flushed) => {
  let stagedFlushes = 0;
  const f = await fixture({
    payment: true,
    gates: (controls) => ({
      recordMirror: {
        flush: async () => {
          if (ledgerTypes(controls).includes("payment-reserved")) stagedFlushes++;
          return true;
        },
      },
    }),
  });
  const item = "urn:statement:catalogue";
  const evidence = await f.admit(item, { subject });
  const before = f.store.load();
  const ledgerFailure = new Error("Fictional relay delivery append failure");
  const append = f.ledger.append.bind(f.ledger);
  const fault = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    if (
      record.type === failing &&
      (failing !== "message-out" ||
        ("conversation" in record && record.conversation === releaseConversation))
    ) {
      expect(stagedFlushes).toBe(flushed);
      throw ledgerFailure;
    }
    return append(record, ...args);
  });
  await expect(f.send(evidence)).rejects.toBe(ledgerFailure);
  fault.mockRestore();
  await f.runtime.checkpoint();
  const after = f.store.load();
  const task = `task:${releaseConversation}`;
  expect.soft(after.conversations[releaseConversation]?.phase).toBe("open");
  expect
    .soft(after.taskBudgets?.[task]?.actions)
    .toEqual(before.taskBudgets?.[task]?.actions ?? []);
  expect.soft(after.outbox).toEqual(before.outbox);
  expect.soft(after.recordMessages).toEqual(before.recordMessages);
  expect.soft(after.domain[`_purpose:${releaseConversation}`]).toBeUndefined();
  expect.soft(after.duties.transfers).toEqual(before.duties.transfers);
  expect.soft(after.paymentTotals).toEqual(before.paymentTotals);
  expect.soft(after.paymentOrders).toEqual(before.paymentOrders);
  expect.soft(after.paymentOrderKeys).toEqual(before.paymentOrderKeys);
  expect.soft(after.paymentReleases).toEqual(before.paymentReleases);
  expect.soft(after.paymentReservations).toEqual(before.paymentReservations);
  const id = required(
    records(f).find(
      (row) => row.type === "message-release-intended" && row.conversation === releaseConversation,
    )?.id,
  );
  expect(records(f)).toEqual(
    expect.arrayContaining(
      [
        ...(failing === "payment-reserved"
          ? []
          : [
              {
                type: "payment-reservation-released",
                releaseId: id,
                amountMinor: 500,
                totalMinor: 0,
              },
            ]),
        ...(failing === "message-out" ? [{ type: "item-release-aborted", message: id, item }] : []),
        { type: "message-release-aborted", id },
      ].map((record) => expect.objectContaining({ ...record, reason: "record-unavailable" })),
    ),
  );
  expect(records(f)).not.toContainEqual(
    expect.objectContaining({ type: "message-out", conversation: releaseConversation }),
  );
  expect(f.trace.events()).not.toContainEqual(
    expect.objectContaining({ part: "transport", kind: "message-out", messageId: id }),
  );
});

/** The rows a crash can leave for one paid relay, and the row that must answer each. */
const answers = {
  "payment-reserved": "payment-reservation-released",
  "item-released": "item-release-aborted",
  "message-release-intended": "message-release-aborted",
} as const;

async function paidRelayOnDisk() {
  let disk: Disk | undefined;
  const f = await fixture({
    payment: true,
    disk: async (controls) => {
      disk = await powerCut(controls.now);
      return disk;
    },
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  await f.runtime.checkpoint();
  return { f, evidence, disk: required(disk) };
}

const typesFrom = (disk: Disk, seq: number) =>
  disk
    .rows()
    .filter((row) => row.seq > seq)
    .map(({ record }) => String(record.type));
const queued = (runtime: AgentRuntime) =>
  runtime.undeliveredOutbound().filter((entry) => entry.conversation === releaseConversation);
const count = (types: string[], type: string) => types.filter((t) => t === type).length;

it.each([
  ["only the checks", 1, []],
  ["the write-ahead row", 2, ["message-release-intended"]],
  ["the reservation", 3, Object.keys(answers)],
  ["the delivery row", 4, [...Object.keys(answers), "message-out"]],
] as [
  string,
  number,
  string[],
][])("releases again after a crash once the mirror holds %s (sst-ans.310)", async (_, flushes, held) => {
  const { f, evidence, disk } = await paidRelayOnDisk();
  try {
    const start = required(disk.rows().at(-1)).seq;
    const before = disk.saved();
    disk.cutAfterFlushes(flushes);
    await f.send(evidence).catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    const { ledgerAuditHead: head, domain, ...rest } = disk.saved();
    // Everything mirrored is covered by the saved head. Nothing else of the step is saved.
    expect(head?.seq).toBe(disk.mirrored());
    const { ledgerAuditHead: from, domain: domainBefore, ...restBefore } = before;
    expect(rest).toEqual(restBefore);
    expect(domain).toEqual({
      ...domainBefore,
      ["_interruptedStep"]: { after: from?.seq, until: head?.seq },
    });

    let runtime = await f.restart();
    expect(queued(runtime)).toEqual([]);
    for (const [type, answer] of Object.entries(answers))
      expect(count(typesFrom(disk, start), answer), answer).toBe(held.includes(type) ? 1 : 0);
    // CORE-R-2: each of those rows says which message, question, rule and configuration it is about.
    const ended = disk
      .rows()
      .filter(({ record }) => Object.values<string>(answers).includes(record.type));
    const [messageDigest, check, rule, configuration] = Array(4).fill(expect.any(String));
    for (const { record } of ended)
      expect(record).toMatchObject({ messageDigest, check, rule, configuration });
    expect(count(typesFrom(disk, start), "message-out")).toBe(held.includes("message-out") ? 1 : 0);
    expect(disk.saved().domain).toEqual(domainBefore);
    expect(disk.saved().paymentTotals).toEqual(before.paymentTotals);
    expect(await runtime.auditRecord()).toMatchObject({ ok: true, outside: [] });

    // A second crash later on settles only its own release.
    disk.cutAfterFlushes(flushes);
    await f.send(evidence, { agent: runtime }).catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    runtime.close();
    runtime = await f.make();
    for (const [type, answer] of Object.entries(answers))
      expect(count(typesFrom(disk, start), answer), answer).toBe(held.includes(type) ? 2 : 0);

    released(await f.send(evidence, { agent: runtime }), evidence);
    expect(Object.values(disk.saved().paymentTotals)).toEqual([500]);
    expect(disk.saved().duties.transfers).toHaveLength(1);
    expect(await runtime.auditRecord()).toMatchObject({ ok: true, unjudged: 0, outside: [] });
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("keeps a paid relay unsent after a crash between its decision and the save (sst-ans.143)", async () => {
  const { f, evidence, disk } = await paidRelayOnDisk();
  try {
    const start = required(disk.rows().at(-1)).seq;
    disk.cutBeforeSaving((state) =>
      Object.values(state.outbox).some(({ conversation }) => conversation === releaseConversation),
    );
    await f.send(evidence).catch(() => undefined);
    expect(disk.isCut()).toBe(true);
    // The decision row was never mirrored, so recovery still drops it.
    expect(typesFrom(disk, disk.mirrored())).toContain("gate-decision");
    const runtime = await f.restart();
    expect(queued(runtime)).toEqual([]);
    released(await f.send(evidence, { agent: runtime }), evidence);
    const types = typesFrom(disk, start);
    expect(count(types, "message-out")).toBe(2);
    for (const answer of Object.values(answers)) expect(count(types, answer), answer).toBe(1);
    expect(await runtime.auditRecord()).toMatchObject({ ok: true, unjudged: 0, outside: [] });
    runtime.close();
  } finally {
    disk.remove();
  }
});

it("finishes a settlement that was itself interrupted, without repeating a row (sst-ans.310)", async () => {
  const { f, evidence, disk } = await paidRelayOnDisk();
  try {
    const start = required(disk.rows().at(-1)).seq;
    disk.cutAfterFlushes(4);
    await f.send(evidence).catch(() => undefined);
    // The next process settles the record, but dies before it saves that it has.
    disk.nextOpen((state) => !("_interruptedStep" in state.domain));
    await expect(f.restart()).rejects.toThrow("The process is gone");
    const runtime = await f.make();
    for (const answer of Object.values(answers))
      expect(count(typesFrom(disk, start), answer), answer).toBe(1);
    released(await f.send(evidence, { agent: runtime }), evidence);
    runtime.close();
  } finally {
    disk.remove();
  }
});

it.each([
  ["signing a paid relay", true, 0],
  ["the first mirror write of a paid relay", true, 1],
  ["the second mirror write of a paid relay", true, 2],
  ["the third mirror write of a paid relay", true, 3],
  ["the fourth mirror write of a paid relay", true, 4],
  ["signing a payment", false, 0],
  ["the first mirror write of a payment", false, 1],
  ["the second mirror write of a payment", false, 2],
])("keeps the money when a stop arrives during %s (sst-ans.59)", async (_, relayed, flush) => {
  const pause = pausePoint();
  let sending = false;
  let flushes = 0;
  const f = await fixture({
    payment: true,
    gates: () =>
      flush
        ? {
            recordMirror: {
              flush: async () => {
                if (sending && ++flushes === flush) await pause.here();
                return true;
              },
            },
          }
        : {},
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const before = f.store.load();
  const start = f.ledger.entries().length;
  const sign = authenticity.sign;
  const signing = vi.spyOn(authenticity, "sign").mockImplementation(async (...args) => {
    if (sending && !flush) await pause.here();
    return sign(...args);
  });
  sending = true;
  try {
    const sent = f.send(evidence, { bare: !relayed });
    const stopped = await pause.during(async () => f.runtime.stop(await f.instruction("stop", 1)));
    refused(await sent, "stopped-by-principal");
    expect(await stopped()).toMatchObject({ disposition: "local" });
  } finally {
    signing.mockRestore();
  }
  const after = f.store.load();
  for (const section of [
    "outbox",
    "paymentTotals",
    "paymentOrders",
    "paymentOrderKeys",
    "paymentReleases",
    "paymentReservations",
  ] as const)
    expect.soft(after[section], section).toEqual(before[section]);
  expect.soft(after.duties.transfers).toEqual(before.duties.transfers);
  const types = ledgerTypes(f).slice(start);
  const count = (type: string) => types.filter((t) => t === type).length;
  expect(count("payment-reservation-released")).toBe(count("payment-reserved"));
  expect(count("item-release-aborted")).toBe(count("item-released"));
  expect(count("message-release-aborted")).toBe(1);
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, outside: [] });
  expect(gateRunProblems(f.trace.events())).toEqual([]);
});

const moneySections = [
  "outbox",
  "recordMessages",
  "duties",
  "notificationDuties",
  "paymentTotals",
  "paymentOrders",
  "paymentOrderKeys",
  "paymentReleases",
  "paymentReservations",
] as const;

/** Refuse the first ledger row, or every one, that matches once the payment is reserved. */
function failRow(f: Controls, matches: (row: JsonObject) => boolean, always = false) {
  const error = new Error("Fictional append failure");
  const append = f.ledger.append.bind(f.ledger);
  let reserved = false;
  let failed = false;
  vi.spyOn(f.ledger, "append").mockImplementation((record, ...rest) => {
    const row = record as unknown as JsonObject;
    if (reserved && (always || !failed) && matches(row)) {
      failed = true;
      throw error;
    }
    if (row.type === "payment-reserved") reserved = true;
    return append(record, ...rest);
  });
  return error;
}

const mirror = { recordMirror: { flush: async () => true } };
it.each([
  ["evidence check", false, (row: JsonObject) => row.type === "gate-check"],
  ["go", false, (row: JsonObject) => row.outcome === "go"],
  ["item", false, (row: JsonObject) => row.type === "item-released"],
  ["evidence check", true, (row: JsonObject) => row.type === "gate-check"],
  ["item", true, (row: JsonObject) => row.type === "item-released"],
  ["message", true, (row: JsonObject) => row.type === "message-out"],
  ["go", true, (row: JsonObject) => row.outcome === "go"],
])("gives a payment back when its %s row fails (mirror: %s, sst-ans.182)", async (_, mirrored, matches) => {
  const f = await fixture({ payment: true, gates: () => (mirrored ? mirror : {}) });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const before = f.store.load();
  const start = f.ledger.entries().length;
  const traced = f.trace.events().length;
  const error = failRow(f, matches);
  await expect(f.send(evidence, { relayed: false })).rejects.toBe(error);
  await f.runtime.checkpoint();
  const after = f.store.load();
  for (const section of moneySections)
    expect.soft(after[section] ?? {}, section).toEqual(before[section] ?? {});
  expect.soft(after.conversations[releaseConversation]?.phase).toBe("open");
  expect.soft(after.taskBudgets?.[`task:${releaseConversation}`]?.actions).toEqual([]);
  const types = ledgerTypes(f).slice(start);
  const count = (type: string) => types.filter((t) => t === type).length;
  expect(count("payment-reservation-released")).toBe(count("payment-reserved"));
  expect(count("item-release-aborted")).toBe(count("item-released"));
  expect(count("message-release-aborted")).toBe(1);
  // The record never says that a message it takes back went out.
  const decisions = records(f).slice(start);
  expect(decisions.filter(({ outcome }) => outcome === "go")).toEqual([]);
  expect(
    f.trace
      .events()
      .slice(traced)
      .map(({ kind }) => kind),
  ).not.toContain("message-out");
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, outside: [] });
});

it.each([
  false,
  true,
])("keeps a payment whose go is recorded, whatever fails after it (mirror: %s, sst-ans.182)", async (mirrored) => {
  const error = new Error("Fictional display failure");
  let sending = false;
  const f = await fixture({
    payment: true,
    gates: (controls) => {
      const sink = controls.trace.sink("receiver");
      const emit: typeof sink.emit = (event, ...rest) => {
        if (sending && event.kind === "message-out") throw error;
        return sink.emit(event, ...rest);
      };
      return { ...(mirrored ? mirror : {}), sink: { ...sink, emit } };
    },
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const start = f.ledger.entries().length;
  const queued = Object.keys(f.store.load().outbox).length;
  sending = true;
  await expect(f.send(evidence, { relayed: false })).rejects.toBe(error);
  await f.runtime.checkpoint();
  const rows = records(f).slice(start);
  expect(rows.filter(({ outcome }) => outcome === "go")).toHaveLength(1);
  expect(
    rows.map(({ type }) => String(type)).filter((type) => /abort|released$/.test(type)),
  ).toEqual(["item-released"]);
  expect(Object.keys(f.store.load().outbox)).toHaveLength(queued + 1);
  expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, outside: [] });
});

it.each([
  ["relay", true, 4, "once"],
  ["relay", true, 4, "always"],
  ["payment", false, 2, "once"],
  ["payment", false, 2, "always"],
])("gives the money back when writing the stop of a %s fails (relayed: %s, flush: %s, %s, sst-ans.59)", async (_, relayed, flush, fails) => {
  const pause = pausePoint();
  let sending = false;
  let flushes = 0;
  const f = await fixture({
    payment: true,
    gates: () => ({
      recordMirror: {
        flush: async () => {
          if (sending && ++flushes === flush) await pause.here();
          return true;
        },
      },
    }),
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const before = f.store.load();
  const start = f.ledger.entries().length;
  sending = true;
  const traced = f.trace.events().length;
  const error = failRow(
    f,
    (row) =>
      row.reason === "stopped-by-principal" &&
      (row.type === "gate-check" || row.type === "gate-decision" || row.type === "action-stopped"),
    fails === "always",
  );
  const sent = f.send(evidence, { relayed }).catch((failure: unknown) => failure);
  const stopped = await pause.during(async () => f.runtime.stop(await f.instruction("stop", 1)));
  // One lost row is written again. A row that is still missing is reported.
  if (fails === "always") expect(await sent).toBe(error);
  else expect(await sent).toMatchObject({ reason: "stopped-by-principal", outbound: [] });
  expect(await stopped()).toMatchObject({ disposition: "local" });
  const decisions = f.trace
    .events()
    .slice(traced)
    .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision");
  // A record that never takes the stop holds no decision, and so no go either.
  expect(decisions.map(({ outcome, reason }) => [outcome, reason])).toEqual(
    fails === "always" ? [] : [["stop", "stopped-by-principal"]],
  );
  const after = f.store.load();
  for (const section of moneySections)
    expect.soft(after[section] ?? {}, section).toEqual(before[section] ?? {});
  // Each compensation is written, although the row for the stop itself was refused.
  const rows = records(f).slice(start);
  const named = (type: string) => rows.filter((row) => row.type === type);
  expect(named("payment-reserved")).toHaveLength(1);
  expect(named("payment-reservation-released")).toHaveLength(1);
  expect(named("item-released")).toHaveLength(1);
  const message = named("item-released")[0]?.message;
  expect(named("item-release-aborted")).toMatchObject([{ message }]);
  expect(named("message-release-aborted")).toMatchObject([{ id: message }]);
});

describe("ends each release in one decision, whichever write is lost (CORE-C-1d)", () => {
  type Row = { type: string; verdict?: string; outcome?: string };
  const kind = ({ type, verdict, outcome }: Row) => [type, verdict, outcome].join(" ");
  const reasons = {
    nothing: /^(record-unavailable|evidence-invalid)$/,
    "a stop": /^stopped-by-principal$/,
    "the end of the mandate": /^(mandate-invalid|not-authorised)$/,
  };
  /** The most verdicts that one outbound run has from a check. */
  const mostVerdicts = (written: readonly object[], check: string) => {
    const runs = new Map<unknown, number>();
    for (const row of written as readonly Record<string, unknown>[])
      if ((row.part ?? row.gate) === "outbound-gate" && row.check === check)
        runs.set(row.gateRun, (runs.get(row.gateRun) ?? 0) + 1);
    return Math.max(0, ...runs.values());
  };
  let beforeSigning: (() => Promise<void>) | undefined;
  beforeEach(() => {
    const sign = authenticity.sign;
    const signing = vi.spyOn(authenticity, "sign").mockImplementation(async (...args) => {
      await beforeSigning?.();
      return sign(...args);
    });
    return () => signing.mockRestore();
  });
  /** The number of the last mirror write that a release needs. A refused relay tries one more. */
  const lastWrite = (relayed: boolean) => (relayed ? 4 : 2);
  /** Send once. Lose the ledger write or the mirror write with this number. */
  async function attempt(
    { relayed, mirrored, event }: { relayed: boolean; mirrored: boolean; event: string },
    lost: { row?: number; flush?: number; throws?: boolean; recovers?: boolean } = {},
  ) {
    let sending = false;
    let stopping: Promise<unknown> | undefined;
    const written: Row[] = [];
    let flushes = 0;
    const last = lastWrite(relayed);
    // The stop comes from outside the step that is waiting.
    const act = AsyncResource.bind(async () => {
      if (event === "a stop") {
        stopping = f.runtime.stop(await f.instruction("stop", 1)).catch(() => undefined);
        // It is judged on arrival, and recorded after the release.
        await vi.waitFor(() => expect(f.runtime["stopped"]).toBe(true));
      } else if (event === "the end of the mandate") {
        const loaded = required(f.runtime["mandate"]);
        const mandate = { ...loaded.mandate, validUntil: f.now().toISOString() };
        f.runtime["mandate"] = { ...loaded, mandate };
      }
    });
    const f = await fixture({
      payment: true,
      gates: () =>
        mirrored
          ? {
              recordMirror: {
                flush: async () => {
                  if (!sending) return true;
                  flushes++;
                  if (flushes === last) await act();
                  if (flushes !== lost.flush) return true;
                  if (lost.throws) throw new Error("Fictional mirror failure");
                  return false;
                },
                ...(lost.recovers ? { recover: async () => {}, maxWaitMs: 60_000 } : {}),
              },
            }
          : {},
    });
    const evidence = await f.admit("urn:statement:catalogue", { subject });
    const queued = Object.keys(f.runtime["state"].outbox).length;
    const start = f.ledger.entries().length;
    const traced = f.trace.events().length;
    const append = f.ledger.append.bind(f.ledger);
    let lostRow: Row | undefined;
    // Not a spy: Vitest would keep every fixture until the file ends.
    f.ledger.append = (record, ...rest) => {
      if (sending) written.push(record as unknown as Row);
      if (sending && written.length === lost.row) {
        lostRow = written.at(-1);
        throw new Error("Fictional append failure");
      }
      return append(record, ...rest);
    };
    beforeSigning = async () => {
      if (!mirrored) await act();
    };
    sending = true;
    try {
      await f.send(evidence, { relayed }).catch(() => undefined);
      await stopping;
    } finally {
      beforeSigning = undefined;
      sending = false;
    }
    const events = f.trace.events().slice(traced);
    const rows = records(f).slice(start);
    return {
      name: `${JSON.stringify(lost)} ${JSON.stringify(lostRow ?? {})}`,
      written,
      flushes,
      decisions: events
        .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision")
        .map(({ outcome }) => outcome),
      reason: events.findLast(({ kind }) => kind === "decision")?.reason,
      recorded: rows
        .filter(({ type, gate }) => type === "gate-decision" && gate === "outbound-gate")
        .map(({ outcome }) => outcome),
      queued: Object.keys(f.runtime["state"].outbox).length - queued,
      problems: gateRunProblems(f.trace.events()),
      accountability: Math.max(
        ...[events, rows].map((written) => mostVerdicts(written, "evidence")),
      ),
      stoppedRows: rows.filter(({ type }) => type === "action-stopped").length,
    };
  }

  const releases = [true, false].flatMap((mirrored) =>
    [true, false].map((relayed) => ({ mirrored, relayed })),
  );
  const events = ["nothing", "a stop", "the end of the mandate"] as const;

  it.each(
    releases.flatMap((release) => events.map((event) => ({ ...release, event }))),
  )("relayed: $relayed, mirrored: $mirrored, $event arrives", async (release) => {
    const { event } = release;
    const whole = await attempt(release);
    const outcome = event === "nothing" ? "go" : "stop";
    expect(whole).toMatchObject({ decisions: [outcome], recorded: [outcome], problems: [] });
    expect(whole.accountability).toBe(1);
    if (event !== "nothing") expect(whole.reason).toMatch(reasons[event]);
    // Until the event arrives, a release writes the rows of one that nothing disturbs.
    const plain =
      event === "nothing" ? [] : (await attempt({ ...release, event: "nothing" })).written;
    const first = whole.written.findIndex((row, i) => !plain[i] || kind(row) !== kind(plain[i]));
    expect(first).toBeGreaterThanOrEqual(0);
    expect(whole.written.length).toBeGreaterThan(first + 1);
    for (let row = first + 1; row <= whole.written.length; row++) {
      const found = await attempt(release, { row });
      const { name, decisions, recorded, queued, problems, stoppedRows, reason } = found;
      expect.soft(recorded, name).toHaveLength(1);
      expect.soft(decisions, name).toEqual(recorded);
      expect.soft(queued, name).toBe(recorded[0] === "go" ? 1 : 0);
      if (recorded[0] !== "go") {
        expect.soft(recorded, name).toEqual(["stop"]);
        expect.soft(reason, name).toMatch(reasons[event]);
      }
      expect.soft(problems, name).toEqual([]);
      expect.soft(found.accountability, name).toBeLessThan(2);
      expect.soft(stoppedRows, name).toBe(event === "a stop" ? 1 : 0);
    }
  }, 300_000);

  const faults = [{ throws: false }, { throws: true }, { throws: false, recovers: true }];
  it.each(
    releases
      .filter(({ mirrored }) => mirrored)
      .flatMap((release) =>
        events.flatMap((event) => faults.map((fault) => ({ ...release, event, fault }))),
      ),
  )("relayed: $relayed, $event arrives, a mirror write fails: $fault", async ({
    fault,
    ...release
  }) => {
    const { event } = release;
    const { flushes } = await attempt(release);
    expect(flushes).toBeGreaterThan(1);
    for (let flush = 1; flush <= flushes; flush++) {
      const found = await attempt(release, { flush, ...fault });
      const { name, decisions, recorded, queued, problems, reason, stoppedRows } = found;
      // The event arrives with the last write that counts. Before that, only the lost write counts.
      const last = lastWrite(release.relayed);
      const arrives = event !== "nothing" && (fault.recovers || flush >= last);
      const goes = fault.recovers && !arrives;
      expect.soft(recorded, name).toEqual([goes ? "go" : "stop"]);
      expect.soft(decisions, name).toEqual(recorded);
      expect.soft(queued, name).toBe(goes ? 1 : 0);
      expect.soft(problems, name).toEqual([]);
      expect.soft(found.accountability, name).toBeLessThan(2);
      expect.soft(stoppedRows, name).toBe(arrives && event === "a stop" ? 1 : 0);
      if (goes) continue;
      // Without its record the action cannot go on, whatever else has ended.
      const ended = arrives && (fault.recovers || event === "a stop" || flush > last);
      if (ended) expect.soft(reason, name).toMatch(reasons[event]);
      else expect.soft(reason, name).toBe("record-unavailable");
    }
  }, 300_000);
});

it("owes no notice for a use that a stop held back (sst-ans.59)", async () => {
  const pause = pausePoint();
  let sending = false;
  let flushes = 0;
  const f = await fixture({
    payment: true,
    gates: () => ({
      recordMirror: {
        flush: async () => {
          if (sending && ++flushes === 2) await pause.here();
          return true;
        },
      },
    }),
  });
  const evidence = await f.admit("urn:statement:catalogue", { subject });
  const standing = {
    ok: true,
    rule: { id: "urn:rule:fictional-standing", duties: [{ notify: ["principal", "contact"] }] },
  };
  // biome-ignore lint/suspicious/noExplicitAny: the rule stands in for a whole standing-access case
  vi.spyOn(f.runtime as any, "standingAccess").mockImplementation((...args) =>
    // Only the step that creates the duties, not the authorisation before it.
    flushes && args.length === 1 ? standing : undefined,
  );
  sending = true;
  const sent = f.send(evidence, { relayed: false });
  const stopped = await pause.during(async () => f.runtime.stop(await f.instruction("stop", 1)));
  refused(await sent, "stopped-by-principal");
  await stopped();
  expect(f.store.load().notificationDuties).toEqual({});
  const rows = records(f);
  const ids = (type: string) => rows.filter((row) => row.type === type).map((row) => row.id);
  expect(ids("duty-created")).toHaveLength(2);
  expect(ids("duty-cancelled")).toEqual(ids("duty-created"));
  expect(rows.filter((row) => row.type === "item-release-aborted")).toHaveLength(1);
});

it.each([
  false,
  true,
])("gates paid relayed carriage on the second mirror flush (retry recovers: %s)", async (recovers) => {
  let mirror: PodRecordMirror | undefined;
  let message: string | undefined;
  let flushesAfterReservation = 0;
  let recoveries = 0;
  const carriage: { message: string | undefined; mirrored: number }[] = [];
  const providerKey = await testKey("outbound-content-binding/mirror-provider");
  const f = await fixture({
    payment: true,
    gates: (controls) => {
      const pod = catalogueRecordMirror(controls, providerKey);
      mirror = pod;
      const setup = pod.setup();
      const sink = controls.trace.sink("receiver");
      return {
        sink: {
          ...sink,
          emit: (event, observation) => {
            if (message && event.part === "transport" && event.kind === "message-out")
              carriage.push({ message: event.messageId, mirrored: pod.count });
            sink.emit(event, observation);
          },
        },
        recordMirror: {
          flush: async () => {
            await setup;
            const rows = records(controls);
            const writeAhead = rows.find(
              (row) =>
                row.type === "message-release-intended" && row.conversation === releaseConversation,
            );
            if (writeAhead && !message) {
              expect(rows.some((row) => row.type === "payment-reserved")).toBe(false);
              expect(await pod.flush()).toBe(true);
              message = writeAhead.id as string;
              pod.storage.available = false;
              return true;
            }
            if (
              rows.some((row) => row.type === "payment-reserved" && row.releaseId === message) &&
              !rows.some((row) => row.type === "message-out" && row.id === message)
            )
              flushesAfterReservation++;
            return pod.flush();
          },
          recover: async () => {
            recoveries++;
            if (recovers) pod.storage.available = true;
          },
          maxWaitMs: 60_000,
        },
      };
    },
  });
  const pod = required(mirror);
  const item = "urn:statement:catalogue";
  const evidence = await f.admit(item, { subject });
  const before = f.store.load();
  const queuedAtDelivery: boolean[] = [];
  const append = f.ledger.append.bind(f.ledger);
  f.ledger.append = (record, ...args) => {
    if (
      record.type === "message-out" &&
      "conversation" in record &&
      record.conversation === releaseConversation &&
      "id" in record
    ) {
      const deliveryId = record.id;
      queuedAtDelivery.push(f.runtime.undeliveredOutbound().some(({ id }) => id === deliveryId));
    }
    return append(record, ...args);
  };
  const result = await f.send(evidence);
  expect(message, result.reason ?? result.decisions.at(-1)?.reason).toBeDefined();
  // After the wait the payment is evaluated again and leaves in a message of its own.
  const id = recovers ? required(result.outbound[0]).id : required(message);
  if (recovers) expect(id).not.toBe(message);
  const entries = f.ledger.entries();
  const writeAhead = required(
    entries.find(({ record }) => record.type === "message-release-intended" && record.id === id),
  );
  const signing = entries.find(
    ({ seq, record }) =>
      seq > writeAhead.seq &&
      record.type === "gate-check" &&
      record.gate === "outbound-gate" &&
      record.check === "evidence" &&
      record.verdict === "pass",
  );
  const reserved = required(
    entries.find(({ record }) => record.type === "payment-reserved" && record.releaseId === id),
  );
  const transfer = required(
    entries.find(({ record }) => record.type === "item-released" && record.message === id),
  );
  expect(transfer.record).toMatchObject({
    item,
    subject,
    to: { actor: sender.actor, party: sender.party },
  });
  const after = f.store.load();
  const expectedMirrorEntries = [writeAhead, reserved, transfer];
  const delivery = entries.find(({ record }) => record.type === "message-out" && record.id === id);
  if (recovers) {
    released(result, evidence);
    const delivered = required(delivery);
    expect(flushesAfterReservation).toBeGreaterThanOrEqual(2);
    expect(recoveries).toBe(1);
    expect(carriage).toHaveLength(1);
    expect(carriage[0]).toMatchObject({ message: id });
    expect(required(carriage[0]).mirrored).toBeGreaterThanOrEqual(transfer.seq);
    expect(delivered.seq).toBeGreaterThan(transfer.seq);
    expect(required(carriage[0]).mirrored).toBeGreaterThanOrEqual(delivered.seq);
    // Sealing the payment decides once more. The delivery row names that last decision.
    const decision = required(
      entries.findLast(
        ({ seq, record }) => seq < delivered.seq && record.type === "authorisation-decision",
      ),
    );
    expect(decision.seq).toBeGreaterThan(writeAhead.seq);
    expect(decision.record).toMatchObject({
      outcome: "permit",
      actionDigest: delivered.record.actionDigest,
    });
    expect(delivered.record).toEqual({
      ...writeAhead.record,
      type: "message-out",
      releaseDecision: decision.seq,
    });
    expect(
      entries.find(({ record }) => record.type === "activity" && record.id === id)?.record,
    ).toMatchObject({
      messageId: id,
      messageDigest: delivered.record.digest,
      actionId: delivered.record.actionId,
      actionDigest: delivered.record.actionDigest,
    });
    expect(queuedAtDelivery).toEqual([false]);
    expect(await pod.flush()).toBe(true);
    // The accountability check passes with the decision, after the last write it depends on.
    expect(required(signing).seq).toBeGreaterThan(delivered.seq);
    expectedMirrorEntries.push(delivered, required(signing));
    expect(Object.keys(after.paymentReservations)).toEqual([id]);
    expect(after.conversations[releaseConversation]?.phase).toBe("invoked");
    expect(f.runtime.undeliveredOutbound().filter((outbound) => outbound.id === id)).toHaveLength(
      1,
    );
  } else {
    expect(result.disposition).toBe("rejected");
    expect(result).toMatchObject({
      reason: "record-unavailable",
      outbound: [],
    });
    expect(carriage).toEqual([]);
    expect(delivery).toBeUndefined();
    expect(signing).toBeUndefined();
    expect(queuedAtDelivery).toEqual([]);
    expect(f.trace.events()).not.toContainEqual(
      expect.objectContaining({ kind: "decision", outcome: "go", messageId: id }),
    );
    expect(f.runtime.undeliveredOutbound().some((outbound) => outbound.id === id)).toBe(false);
    expect(after.outbox).toEqual(before.outbox);
    expect(after.conversations[releaseConversation]?.phase).toBe("open");
    expect(after.recordMessages).toEqual(before.recordMessages);
    expect(after.duties.transfers).toEqual(before.duties.transfers);
    expect(after.paymentTotals).toEqual(before.paymentTotals);
    expect(after.paymentOrders).toEqual(before.paymentOrders);
    expect(after.paymentOrderKeys).toEqual(before.paymentOrderKeys);
    expect(after.paymentReleases).toEqual(before.paymentReleases);
    expect(after.paymentReservations).toEqual(before.paymentReservations);
    expect(pod.count).toBe(writeAhead.seq);
    pod.storage.available = true;
    expect(await pod.flush()).toBe(true);
    for (const expected of [
      { type: "payment-reservation-released", releaseId: id, amountMinor: 500, totalMinor: 0 },
      { type: "item-release-aborted", message: id, item },
      { type: "message-release-aborted", id },
    ]) {
      const compensation = required(entries.find(({ record }) => record.type === expected.type));
      expect(compensation.record).toMatchObject({ ...expected, reason: "record-unavailable" });
      expectedMirrorEntries.push(compensation);
    }
    // sst-ans.183: nothing is left of the aborted attempt, so the same payment can be released again.
    const task = `task:${releaseConversation}`;
    expect(after.taskBudgets?.[task]?.actions).toEqual(before.taskBudgets?.[task]?.actions ?? []);
    expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, unjudged: 0, outside: [] });
    const again = await f.runtime.sendMessage(releaseConversation, {
      kind: "invoke",
      body: { operation, input: {}, basis: { kind: "public" }, purpose },
      evidence: [evidence],
      intent: {
        action: "pay",
        operation: operation.id,
        target: operation.id,
        recipient: sender.party,
        conversation: releaseConversation,
        purpose,
        parameters: required(f.paymentParameters()),
      },
    });
    expect(again).toMatchObject({ disposition: "local", outbound: [{ kind: "invoke" }] });
    expect(required(again.outbound[0]).id).not.toBe(id);
    const sent = f.store.load();
    expect(sent.taskBudgets?.[task]?.actions).toHaveLength(1);
    expect(Object.keys(sent.paymentReservations)).toEqual([required(again.outbound[0]).id]);
    expect(await f.runtime.auditRecord()).toMatchObject({ ok: true, unjudged: 0, outside: [] });
  }
  for (const entry of expectedMirrorEntries) {
    const response = await pod.principalRead(entry.seq);
    expect(response.status).toBe(200);
    expect(decodeCompactPayload(await response.text())).toEqual(entry);
  }
});

/** Terms of the catalogue that allow the sender to have it until a time. */
function sharedUntil(end: string, id = "urn:statement:catalogue"): JsonObject {
  const distribute = permit("distribute", id, [purpose], [sender.party]);
  const constraints = [
    ...(distribute.constraints ?? []),
    { leftOperand: "dateTime", operator: "lt", rightOperand: end },
  ];
  const permissions = [permit("use", id, [purpose]), { ...distribute, constraints }];
  return { terms: { policy: { id: `${id}#terms`, permissions } } } as unknown as JsonObject;
}

it("refuses content whose distribution terms lapse while the recipient is verified", async () => {
  let advanceOnCheck = false;
  const f = await fixture({
    gates: (controls) => ({
      webId: {
        resolve: async () => undefined,
        recipient: async () => {
          if (advanceOnCheck) controls.advance(1000);
          return undefined;
        },
      },
    }),
  });
  const admitted = await f.admit("urn:statement:catalogue", sharedUntil(f.nextTick));
  advanceOnCheck = true;
  refused(await f.send(admitted), "not-authorised", f.runtime);
  expect(f.trace.events()).toContainEqual(
    expect.objectContaining({ part: "outbound-gate", check: "data-terms", verdict: "pass" }),
  );
  expect(ledgerTypes(f)).not.toContain("message-out");
});

it.each([
  "distribution terms",
  "validity",
])("holds a queued release once the %s of a part it carries has ended (CORE-IN-2a)", async (ends) => {
  const f = await fixture();
  const admitted = await f.admit(
    "urn:statement:catalogue",
    ends === "validity" ? { validUntil: f.nextTick } : sharedUntil(f.nextTick),
  );
  const result = await f.send(admitted);
  released(result, admitted);
  const { id, wire } = required(result.outbound[0]);
  const listed = (runtime: AgentRuntime) =>
    runtime.undeliveredOutbound().some((outbound) => outbound.id === id);
  // Permitted parts are still listed after a restart.
  let runtime = await f.restart();
  expect(listed(runtime)).toBe(true);
  f.advance(1000);
  expect(listed(runtime)).toBe(false);
  runtime.close();
  runtime = await f.make();
  expect(listed(runtime)).toBe(false);
  const from = f.trace.events().length;
  const refusal = { status: "refused", reason: "not-authorised" };
  const request = {
    messageId: id,
    binding: "direct",
    externalId: "1",
    wireDigest: wireDigest(wire),
  };
  const send = async () => {
    throw new Error("Nothing may be sent");
  };
  expect(await runtime.transmit(request, { send })).toMatchObject(refusal);
  expect(
    f.trace
      .events()
      .slice(from)
      .filter(({ part, kind }) => part === "outbound-gate" && kind === "decision")
      .map(({ outcome }) => outcome),
  ).toEqual(["stop"]);
});

it("restores a host admission saved in the single-scope shape", async () => {
  const f = await fixture();
  const id = "urn:statement:catalogue";
  const jws = await f.statement(id);
  const evidence = f.credential(jws);
  expect(await f.admitJws(jws)).toEqual({ admitted: 1, refused: 0 });
  f.runtime.close();
  saveLegacyAdmission(f, id, { task: releaseConversation });
  let runtime = await f.make();
  refused(
    await f.send(evidence, { agent: runtime, conversation: otherConversation }),
    "excessive-scope",
    runtime,
  );
  // A later admission in another conversation keeps the restored scope beside its own.
  expect(
    await runtime.admitStatements([{ jws }], {
      task: "catalogue",
      purpose: otherPurpose,
      taskId: otherConversation,
    }),
  ).toEqual({ admitted: 1, refused: 0 });
  runtime.close();
  runtime = await f.make();
  released(await f.send(evidence, { agent: runtime }), evidence);
  const scopes = Object.values(f.store.load().contextItems)
    .flat()
    .filter((item) => item.id === id)
    .map((item) => item.contentAdmission?.scopes);
  expect(scopes.at(-1)).toEqual([
    { task: releaseConversation, purpose },
    { task: otherConversation, purpose: otherPurpose },
  ]);
});

it("restores a host admission saved under the single-scope wildcard as no scope", async () => {
  const f = await fixture();
  const id = "urn:statement:catalogue";
  const admitted = await f.admit(id);
  f.runtime.close();
  saveLegacyAdmission(f, id, { task: "*" });
  const runtime = await f.make();
  refused(await f.send(admitted, { agent: runtime }), "excessive-scope", runtime);
});

it("restores a delivered admission saved in the single-scope shape with its source subject", async () => {
  const f = await fixture({ scopedSource: true });
  const id = "urn:statement:catalogue";
  const admitted = await f.admit(id);
  f.runtime.close();
  // The delivery fallback alone would lose the subject the source rule is scoped to.
  saveLegacyAdmission(
    f,
    id,
    { task: releaseConversation, sourceSubject: subject },
    { receipt: "urn:receipt:catalogue", task: releaseConversation },
  );
  const runtime = await f.make();
  released(await f.send(admitted, { agent: runtime }), admitted);
});

it("refuses an authored reply that copies a content part held without a statement", async () => {
  const f = await fixture({ prose: true });
  const incoming = await f.runtime.receive(
    await craftSigned(f.peer, { ...f.message(1, true), content: [part] }),
  );
  expect(incoming).toMatchObject({ disposition: "accepted", admitted: true });
  expect(
    Object.values(f.store.load().contextItems)
      .flat()
      .some((item) => item.kind === "content" && item.digest === part.digest),
  ).toBe(true);
  const conversation = required(incoming.conversation);
  const inReplyTo = required(incoming.messageId);
  const plan: ReplyPlan = {
    kind: "reply",
    inReplyTo,
    digest: required(incoming.messageDigest),
    text: part.bytes,
    intent: {
      action: "use",
      operation: operation.id,
      recipient: sender.party,
      target: operation.id,
      conversation,
      purpose,
      parameters: { inReplyTo, contentDigest: part.digest },
    },
  };
  refused(await f.runtime.sendMessage(conversation, plan), "evidence-invalid");
});

it("relays content when any admission scope still satisfies the source rule", async () => {
  const f = await fixture({ scopedSource: true, expiringAuthority: true });
  const otherSubject = "urn:catalogue:archive";
  // A second, lasting rule covers only the other subject.
  f.cast.rule(principal.name, {
    id: "urn:rule:catalogue-archive-source",
    version: "1",
    source,
    claimTypes: [claimType],
    subjects: [otherSubject],
  });
  const runtime = await f.restart();
  const jws = await f.statement("urn:statement:catalogue");
  for (const admitted of [subject, otherSubject])
    expect(
      await runtime.admitStatements([{ jws }], {
        task: "catalogue",
        purpose,
        subject: admitted,
        taskId: releaseConversation,
      }),
    ).toEqual({ admitted: 1, refused: 0 });
  // The first scope's rule lapses; the second scope's rule still holds.
  f.advance(1000);
  const evidence = f.credential(jws);
  released(await f.send(evidence, { agent: runtime }), evidence);
});

it("refuses a plan message whose body and intent name different purposes at the gate", async () => {
  const f = await fixture();
  // A refused start leaves the conversation open for a plan message.
  const admitted = await f.admit("urn:statement:catalogue");
  refused(await f.send(admitted, { planPurpose: otherPurpose }), "purpose-not-permitted");
  const sent = (bodyPurpose: string) =>
    f.runtime.sendMessage(releaseConversation, {
      kind: "invoke",
      body: { operation, input: {}, basis: { kind: "public" }, purpose: bodyPurpose },
      intent: {
        action: "use",
        operation: operation.id,
        target: operation.id,
        recipient: sender.party,
        conversation: releaseConversation,
        purpose,
        parameters: {},
      },
    });
  const before = records(f).length;
  const conflicting = await sent(otherPurpose);
  expect(conflicting.outbound).toEqual([]);
  expect(records(f).slice(before)).toContainEqual(
    expect.objectContaining({
      type: "gate-decision",
      gate: "outbound-gate",
      outcome: "stop",
      reason: "purpose-not-permitted",
    }),
  );
  expect((await sent(purpose)).outbound).toHaveLength(1);
});

it("reads the declared release purpose from the body, never from proposed terms", () => {
  expect(declaredPurpose({ purpose, terms: { purpose: otherPurpose } })).toBe(purpose);
  // The terms name the agreement's purpose, which a counter-proposal may set apart from its
  // own action's purpose (mortgage-over-ask, checked by test/traces.test.ts).
  expect(declaredPurpose({ terms: { purpose } })).toBeUndefined();
});

async function heldOverCapPayment(
  timedException = false,
  exceptionKind: "limited" | "unlimited" | "owner" = "limited",
  { autonomousReplacement = false } = {},
) {
  const ownerOnly = exceptionKind === "owner";
  const reviewerParty = "urn:party:payment-reviewer";
  const f = await fixture({
    payment: true,
    nextRule: autonomousReplacement,
    gates: async (controls) => {
      if (ownerOnly) return {};
      await controls.cast.add(
        { name: "payment-reviewer", party: reviewerParty, actor: "urn:agent:payment-reviewer" },
        mandateOf("reviewer", []),
        [],
      );
      controls.cast.pin(principal.name, "payment-reviewer");
      return {};
    },
  });
  const original = required(f.runtime["mandate"]).mandate;
  const base = required(
    original.autonomous.permissions?.find((rule) => String(rule.action) === "pay"),
  );
  const exceptionId = "urn:rule:payment-exception";
  const exception = {
    ...base,
    id: exceptionId,
    limit: { perAction: 10, perPeriod: 5, period: "calendar-month", currency: "GBP" },
    approvals: { count: 1, people: [reviewerParty], distinctFromRequester: false },
  };
  const rule = {
    ...base,
    id: exceptionId,
    ...(exceptionKind === "limited" && { limit: exception.limit }),
    ...(!ownerOnly && { approvals: exception.approvals }),
  };
  const exceptions = timedException
    ? (["lt", "gteq"] as const).map((operator) => ({
        ...rule,
        id: operator === "lt" ? exceptionId : `${exceptionId}-next`,
        constraints: [
          ...(rule.constraints ?? []),
          { leftOperand: "dateTime" as const, operator, rightOperand: f.nextTick },
        ],
      }))
    : [rule];
  expect(
    await f.runtime.reloadMandate(
      await signMandate(f.receiver.ownerKey, {
        ...original,
        version: original.version + 1,
        autonomous: {
          ...original.autonomous,
          permissions: original.autonomous.permissions?.map((rule) =>
            rule.id === base.id || (autonomousReplacement && rule.id === `${paymentRule}-next`)
              ? {
                  ...rule,
                  limit: {
                    perAction: rule.id === base.id ? 4 : 5,
                    perPeriod: 100,
                    period: "calendar-month",
                    currency: "GBP",
                  },
                  ...(!ownerOnly && {
                    approvals: {
                      count: 2,
                      people: [reviewerParty, sender.party],
                      distinctFromRequester: false,
                    },
                  }),
                }
              : rule,
          ),
        },
        withApproval: {
          ...original.withApproval,
          permissions: [...(original.withApproval.permissions ?? []), ...exceptions],
        },
      }),
    ),
  ).toMatchObject({ ok: true });
  const evidence = await f.admit("urn:statement:catalogue-payment", { subject });
  const held = await f.send(evidence, { bare: true });
  expect(held.outbound, JSON.stringify(held)).toHaveLength(0);
  expect(held.pendingApproval).toBeDefined();
  const pending = required(f.runtime.pendingApprovals()[0]);
  if (ownerOnly) {
    const approval = await signApproval(f.receiver.ownerKey, {
      type: "OwnerApproval",
      id: "urn:approval:payment-owner",
      issuer: principal.party,
      actor: principal.actor,
      conversation: pending.conversation,
      actionDigest: pending.actionDigest,
      decision: "approve",
      issuedAt: f.now().toISOString(),
      validUntil: autonomousReplacement
        ? new Date(Date.parse(f.nextTick) + 1000).toISOString()
        : f.nextTick,
      payment: required(f.runtime.paymentApprovalBinding(pending.actionDigest)),
    });
    return { f, approval, exception, exceptionId };
  }
  const reviewer = f.cast.get("payment-reviewer");
  const approval = await signStatement(reviewer.actorKey, ORGANISATION_APPROVAL_TYP, {
    type: "OrganisationApproval",
    id: "urn:approval:payment-exception",
    signer: reviewerParty,
    actor: principal.actor,
    conversation: pending.conversation,
    actionDigest: pending.actionDigest,
    issuedAt: f.now().toISOString(),
    validUntil: timedException ? "2026-11-13T09:00:02.000Z" : f.nextTick,
  });
  return { f, approval, exception, exceptionId };
}

it.each([
  false,
  true,
])("checks an over-cap payment's exception quorum at I/O (expired: %s)", async (expired) => {
  const { f, approval, exceptionId } = await heldOverCapPayment();
  const approved = await f.runtime.submitOrganisationApproval(approval);
  expect(approved.outbound, JSON.stringify(approved)).toHaveLength(1);
  const out = required(approved.outbound[0]);
  expect(f.ledger.entries().map(({ record }) => record)).toContainEqual(
    expect.objectContaining({ type: "payment-reserved", rule: exceptionId }),
  );
  const send = vi.fn(async () => ({
    outcome: "accepted" as const,
    providerRef: "payment-exception",
  }));
  const save = f.store.save.bind(f.store);
  const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
    save(state);
    if (expired && state.transmissions[out.id]?.status === "attempting") f.advance(1000);
  });
  expect(
    await f.runtime.transmit(
      {
        messageId: out.id,
        binding: "test",
        externalId: "payment-exception",
        wireDigest: wireDigest(out.wire),
      },
      { send },
    ),
  ).toMatchObject({ status: expired ? "refused" : "sent" });
  expect(send).toHaveBeenCalledTimes(expired ? 0 : 1);
  saving.mockRestore();
  f.runtime.close();
});

it.each([
  ["stops a payment when the principal's exact approval ends during the transmission save", false],
  [
    "sends an autonomously permitted payment when the principal's exact approval ends during the transmission save",
    true,
  ],
] as const)("%s", async (_, autonomousReplacement) => {
  const { f, approval } = await heldOverCapPayment(false, "owner", { autonomousReplacement });
  const rt = f.runtime;
  try {
    if (autonomousReplacement) f.advance(1000);
    const approved = await rt.submitApproval(approval);
    expect(approved.outbound, JSON.stringify(approved)).toHaveLength(1);
    const out = required(approved.outbound[0]);
    if (autonomousReplacement)
      expect(records(f)).toContainEqual(
        expect.objectContaining({ type: "payment-reserved", rule: `${paymentRule}-next` }),
      );
    const save = f.store.save.bind(f.store);
    let crossed = false;
    using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (!crossed && state.transmissions[out.id]?.status === "attempting") {
        crossed = true;
        f.advance(1000);
      }
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "paid" }));
    expect(
      await rt.transmit(
        {
          messageId: out.id,
          binding: "test",
          externalId: "payment-exception",
          wireDigest: wireDigest(out.wire),
        },
        { send },
      ),
    ).toMatchObject(
      autonomousReplacement ? { status: "sent" } : { status: "refused", reason: "not-authorised" },
    );
    expect(crossed).toBe(true);
    expect(send).toHaveBeenCalledTimes(autonomousReplacement ? 1 : 0);
    expect(f.store.load().transmissions[out.id]?.status).toBe(
      autonomousReplacement ? "sent" : "not-sent",
    );
  } finally {
    rt.close();
  }
});

it("stops a payment when its charged rule switches while the send attempt is saved", async () => {
  const { f, approval, exceptionId } = await heldOverCapPayment(true);
  const rt = f.runtime;
  try {
    const out = required((await rt.submitOrganisationApproval(approval)).outbound[0]);
    const totals = { [`${exceptionId}|GBP|2026-11`]: 500 };
    expect(f.store.load().paymentTotals).toEqual(totals);
    const save = f.store.save.bind(f.store);
    let crossed = false;
    using _saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (!crossed && state.transmissions[out.id]?.status === "attempting") {
        crossed = true;
        f.advance(1000);
      }
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "paid" }));
    const req = {
      messageId: out.id,
      binding: "test",
      externalId: "payment-exception",
      wireDigest: wireDigest(out.wire),
    };
    expect(await rt.transmit(req, { send })).toMatchObject({
      status: "refused",
      reason: "not-authorised",
    });
    expect(crossed).toBe(true);
    expect(send).not.toHaveBeenCalled();
    expect(f.store.load().transmissions[out.id]?.status).toBe("not-sent");
    // The next attempt starts under the rule that is in force by then. The amount stays counted.
    expect(await rt.transmit(req, { send })).toMatchObject({ status: "sent" });
    expect(send).toHaveBeenCalledOnce();
    expect(f.store.load().paymentTotals).toEqual(totals);
  } finally {
    rt.close();
  }
});

it("refuses a payment at dispatch when the exception keeps its id but changes content", async () => {
  const { f, approval, exception } = await heldOverCapPayment();
  const rt = f.runtime;
  try {
    const out = required((await rt.submitOrganisationApproval(approval)).outbound[0]);
    const mandate = required(rt["mandate"]).mandate;
    const changed = await signMandate(f.receiver.ownerKey, {
      ...mandate,
      version: mandate.version + 1,
      withApproval: {
        ...mandate.withApproval,
        permissions: mandate.withApproval.permissions?.map((rule) =>
          rule.id === exception.id
            ? { ...exception, limit: { ...exception.limit, perPeriod: 10 } }
            : rule,
        ),
      },
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "paid" }));
    const req = {
      messageId: out.id,
      binding: "test",
      externalId: "payment-exception",
      wireDigest: wireDigest(out.wire),
    };
    expect(
      await rt.transmit(req, {
        send: async (_message, lastCheck) => {
          expect(f.store.load().transmissions[out.id]?.status).toBe("attempting");
          expect(await rt.reloadMandate(changed)).toMatchObject({ ok: true });
          lastCheck();
          return send();
        },
      }),
    ).toMatchObject({ status: "refused", reason: "not-authorised" });
    expect(send).not.toHaveBeenCalled();
    expect(await rt.transmit(req, { send })).toMatchObject({ status: "sent" });
    expect(send).toHaveBeenCalledOnce();
    expect(f.store.load().paymentTotals).toEqual({ [`${exception.id}|GBP|2026-11`]: 500 });
  } finally {
    rt.close();
  }
});

it("stops a payment when its rule ends while the send attempt is saved", async () => {
  const f = await fixture({ payment: true });
  const rt = f.runtime;
  try {
    const current = required(rt["mandate"]).mandate;
    const expiresAt = f.nextTick;
    const initial = await signMandate(f.receiver.ownerKey, {
      ...current,
      version: current.version + 1,
      autonomous: {
        ...current.autonomous,
        permissions: current.autonomous.permissions?.map((rule) =>
          rule.id === paymentRule
            ? {
                ...rule,
                constraints: [
                  ...(rule.constraints ?? []),
                  { leftOperand: "dateTime", operator: "lt", rightOperand: expiresAt },
                ],
              }
            : rule,
        ),
      },
    });
    expect(await rt.reloadMandate(initial)).toMatchObject({ ok: true });
    const evidence = await f.admit("urn:statement:catalogue-payment", { subject });
    const out = required((await f.send(evidence, { bare: true })).outbound[0]);
    const save = f.store.save.bind(f.store);
    let crossed = false;
    const saving = vi.spyOn(f.store, "save").mockImplementation((state) => {
      save(state);
      if (!crossed && state.transmissions[out.id]?.status === "attempting") {
        crossed = true;
        f.advance(1000);
      }
    });
    const send = vi.fn(async () => ({ outcome: "accepted" as const, providerRef: "paid" }));
    try {
      expect(
        await rt.transmit(
          {
            messageId: out.id,
            binding: "test",
            externalId: "payment",
            wireDigest: wireDigest(out.wire),
          },
          { send },
        ),
      ).toMatchObject({ status: "refused", reason: "not-authorised" });
      expect(crossed).toBe(true);
      expect(send).not.toHaveBeenCalled();
      expect(f.store.load().outbox[out.id]).toBeDefined();
    } finally {
      saving.mockRestore();
    }
  } finally {
    rt.close();
  }
});

it.each([
  ["charged rule", "limited"],
  ["uncapped approval rule", "unlimited"],
] as const)("gives back a payment when the %s switches after the delivery row", async (_, kind) => {
  const { f, approval, exceptionId } = await heldOverCapPayment(true, kind);
  const before = f.store.load();
  const append = f.ledger.append.bind(f.ledger);
  let crossed = false;
  const writing = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
    const row = append(record, ...args);
    if (
      !crossed &&
      record.type === "message-out" &&
      "conversation" in record &&
      record.conversation === releaseConversation
    ) {
      crossed = true;
      f.advance(1000);
    }
    return row;
  });
  try {
    const { disposition, reason, outbound } = await f.runtime.submitOrganisationApproval(approval);
    expect({ disposition, reason, outboundCount: outbound.length }).toEqual({
      disposition: "rejected",
      reason: "approval-mismatch",
      outboundCount: 0,
    });
    expect(crossed).toBe(true);
    const after = f.store.load();
    for (const section of moneySections) expect(after[section]).toEqual(before[section]);
    expect(records(f)).toContainEqual(
      expect.objectContaining({
        type: "payment-reserved",
        rule: kind === "limited" ? `${exceptionId}-next` : paymentRule,
        amountMinor: 500,
      }),
    );
    expect(records(f)).toContainEqual(
      expect.objectContaining({
        type: "payment-reservation-released",
        reason: "approval-mismatch",
        amountMinor: 500,
        totalMinor: 0,
      }),
    );
  } finally {
    writing.mockRestore();
    f.runtime.close();
  }
});

it("keeps a payment only if a renewed charged rule has the same content", async () => {
  for (const changed of [false, true]) {
    const { f, approval, exception } = await heldOverCapPayment();
    const rt = f.runtime;
    try {
      const current = required(rt["mandate"]).mandate;
      const replacement = {
        ...exception,
        ...(changed && { limit: { ...exception.limit, perPeriod: 50 } }),
      };
      const jws = await signMandate(f.receiver.ownerKey, {
        ...current,
        version: current.version + 1,
        withApproval: { ...current.withApproval, permissions: [replacement] },
      });
      const loaded = await loadMandate(jws, {
        trust: rt["trust"],
        actor: principal.actor,
        limits: rt["limits"],
        at: f.now().toISOString(),
      });
      if (!loaded.ok) throw new Error(loaded.reason);

      const before = f.store.load();
      const append = f.ledger.append.bind(f.ledger);
      let installed = false;
      const writing = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
        const row = append(record, ...args);
        if (
          !installed &&
          record.type === "message-out" &&
          "conversation" in record &&
          record.conversation === releaseConversation
        ) {
          installed = true;
          // Public reload is queued behind this release. Install the verified renewal at the row.
          rt["installMandate"]({ ...loaded.loaded, jws });
        }
        return row;
      });
      try {
        const result = await rt.submitOrganisationApproval(approval);
        expect(installed).toBe(true);
        const after = f.store.load();
        if (changed) {
          refused(result, "approval-mismatch");
          expect(after.outbox).toEqual(before.outbox);
          for (const section of moneySections) expect(after[section]).toEqual(before[section]);
          expect(records(f)).toContainEqual(
            expect.objectContaining({
              type: "payment-reservation-released",
              reason: "approval-mismatch",
              totalMinor: 0,
            }),
          );
        } else {
          expect(result.outbound, JSON.stringify(result)).toHaveLength(1);
          expect(Object.values(after.paymentTotals)).toContain(500);
        }
      } finally {
        writing.mockRestore();
      }
    } finally {
      rt.close();
    }
  }
});

it.each([
  "mirror",
  "reservation row",
  "evidence row",
] as const)("gives back a payment and its action slot when an ordinary paid message fails at the %s", async (failure) => {
  const f = await fixture({
    payment: true,
    gates: (controls) => ({
      recordMirror: {
        flush: async () =>
          failure !== "mirror" || !ledgerTypes(controls).includes("payment-reserved"),
      },
    }),
  });
  const pay = () =>
    f.runtime.startInvocation({
      peer: sender,
      operation,
      input: {},
      basis: { kind: "public" },
      purpose,
      models: [],
      configuration: CONFIG_ED25519,
      discover: false,
      conversation: releaseConversation,
    });
  const before = f.store.load();
  if (failure === "mirror") {
    expect(await pay()).toMatchObject({ disposition: "rejected", reason: "record-unavailable" });
  } else {
    const error = new Error("Fictional ledger failure");
    const append = f.ledger.append.bind(f.ledger);
    const fault = vi.spyOn(f.ledger, "append").mockImplementation((record, ...args) => {
      const reserved = ledgerTypes(f).includes("payment-reserved");
      if (failure === "evidence row" ? reserved : record.type === "payment-reserved") {
        fault.mockRestore();
        throw error;
      }
      return append(record, ...args);
    });
    await expect(pay()).rejects.toBe(error);
  }
  await f.runtime.checkpoint();
  const after = f.store.load();
  const task = `task:${releaseConversation}`;
  expect
    .soft(after.taskBudgets?.[task]?.actions ?? [])
    .toEqual(before.taskBudgets?.[task]?.actions ?? []);
  expect.soft(after.paymentTotals).toEqual(before.paymentTotals);
  expect.soft(after.paymentOrders).toEqual(before.paymentOrders);
  expect.soft(after.paymentOrderKeys).toEqual(before.paymentOrderKeys);
  expect.soft(after.paymentReservations).toEqual(before.paymentReservations);
  expect.soft(after.recordMessages).toEqual(before.recordMessages);
  expect(after.outbox).toEqual(before.outbox);
});
