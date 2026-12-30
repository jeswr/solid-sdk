// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-43)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29o)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29l)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29c)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-38b)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5 (Brief 60-38)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-11)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-03-b)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-09)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.6
/** The on-disk contract. Runtime validation and published JSON Schemas share this source. */
import { z } from "zod";
import { emailAddress } from "../bindings/email.js";
import { isIri } from "../core/canonical.js";
import { DEFAULT_LIMITS } from "../core/limits.js";
import { isoDateTime } from "../core/schema.js";
import { CORE_REASON_CODES } from "../core/types.js";
import { queryPolicyOptions } from "../derive/adapters/sparq-zk-query.js";
import { ruleSchema, validateRules } from "../derive/rules.js";
import { approvalsRuleSchema } from "../gates/approvals.js";
import { closesHold, HOLD_CLOSURES } from "../gates/ruled-out.js";
import { agreementDefinitionSchema } from "../mechanisms/agreements.js";
import { chainPolicySchema } from "../mechanisms/authority-chain.js";
import { mappingPolicySchema, mappingTableSchema } from "../mechanisms/code-mapping.js";
import {
  datasetInputSourcesSchema,
  datasetRowSchema,
  MAX_QUERY_CO_CONSENTS,
  protocolSchema,
  queryGrantSchema,
  subjectQueryConsentSchema,
  subjectQueryGrantSchema,
  subjectQueryProtocolSchema,
} from "../mechanisms/dataset-query.js";
import { TRANSPORT_DIRECT_HTTP_LIVE } from "../profile/configurations.js";
import { dutyRuleSchema } from "../runtime/duties.js";
import { negotiatedMeaningSchema } from "../standins/deliberation.js";
import { registryMeaningSchema } from "../suites/meaning-registry.js";
import { LAYER_IDS } from "../suites/registry.js";
import { qualityCertificatePolicySchema } from "../suites/reliance-certificate.js";
import { statedConfidenceSchema } from "../suites/reliance-confidence.js";
import { relianceCorroborationSchema } from "../suites/reliance-corroboration.js";
import { scenarioRegistry } from "../suites/scenario.js";
import { CONVERSATION_CHECK, INBOUND_CHECKS, OUTBOUND_CHECKS } from "../trace/types.js";
import { SCENARIO_CONTEXT } from "../wire/store-contexts.js";

const iri = z.string().regex(/^[a-z][a-z0-9+.-]*:[^\s<>"{}|\\^`]+$/i);
const slug = z.string().regex(/^[a-z0-9][a-z0-9-]*$/);
const json = z.json();
const object = z.record(z.string(), json);
const strings = z.array(z.string());
const authoredMandateRule = z.intersection(
  object,
  z.looseObject({ approvals: approvalsRuleSchema.optional() }),
);
const reason = z.enum([
  ...CORE_REASON_CODES,
  "fits-conversation",
  "no-structured-content",
  "conflicting-structured-copies",
  "human-parity-mismatch",
]);
const check = z.enum([...INBOUND_CHECKS, CONVERSATION_CHECK, ...OUTBOUND_CHECKS]);
const ref = z.strictObject({ id: iri, version: z.string() });
const contentType = z.strictObject({
  type: z.enum(["identifier", "code", "number", "date", "term"]),
  values: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  claimType: z.string().optional(),
});
const outlineEntry = z.strictObject({
  agent: z.string(),
  part: z.enum([
    "principal",
    "transport",
    "inbound-gate",
    "core",
    "memory",
    "outbound-gate",
    "record",
  ]),
  kind: z.enum(["check", "decision", "message-in", "message-out", "ask-principal"]),
  check: check.optional(),
  verdict: z
    .enum(["pass", "fail", "ask-more", "ask-principal", "indeterminate", "not-applicable"])
    .optional(),
  reason: reason.optional(),
});
export const outlineSchema = z.array(outlineEntry);
/** No profile may accept a longer prose answer: the runtime refuses more. */
const MAX_PROSE_BYTES = 32_768;
const baseDomainProfileSchema = z.strictObject({
  acceptedProofs: z
    .array(
      z.strictObject({
        rule: iri,
        method: z.string(),
        assurance: z.enum(["proved", "attested"]),
        binds: z.array(z.enum(["rule", "issuers", "subject", "fresh", "complete"])),
        purposes: z.array(iri),
      }),
    )
    .default([]),
  acceptedJoint: z
    .array(
      z.strictObject({
        rule: iri,
        method: z.string(),
        minimumContributors: z.number().int().positive(),
        item: z.string().min(1),
        inputKinds: z
          .strictObject({ count: z.string().min(1), sum: z.string().min(1) })
          .refine(({ count, sum }) => count !== sum)
          .optional(),
        receivers: z.array(iri).optional(),
        completeness: z.string().min(1).optional(),
        purposes: z.array(iri),
      }),
    )
    .default([]),
  "x-authored-by": z.string(),
  schema: z.literal("agent-profile/0.1"),
  codeMappings: mappingPolicySchema.optional(),
  attestedDerivers: z
    .array(z.strictObject({ deriver: iri, rule: iri, purposes: z.array(iri) }))
    .default([]),
  email: z
    .strictObject({
      from: emailAddress,
      structuredReply: iri,
      // Brief 31 §2.5: the claim kind of a correspondent's signed description; once one naming
      // a mailbox is admitted, prose from that mailbox is refused for the rest of the journey.
      structuredOnly: z.string().optional(),
      pins: z.array(
        z.strictObject({
          endpoint: emailAddress,
          purposes: z.array(iri),
          validUntil: isoDateTime(),
        }),
      ),
    })
    .optional(),
  id: slug,
  parties: z.record(slug, z.string()).default({}),
  labels: z.record(iri, z.string().min(1)).default({}),
  /** Local names for sources. One that reads as an IRI would name a different source in the RDF view. */
  sources: z
    .record(
      z.string().refine((name) => !isIri(name), "a source alias must not be an IRI"),
      iri,
    )
    .default({}),
  claims: z.array(
    z.strictObject({
      kind: z.string(),
      sources: z.array(iri),
      methods: strings,
      maxAgeDays: z.number().nonnegative(),
      precedence: z
        .strictObject({ sources: z.array(iri), freshness: z.enum(["source-first", "newer-first"]) })
        .optional(),
      completeness: z.string().optional(),
      corroboration: z
        .strictObject({ sources: z.number().int().min(2), independent: z.boolean() })
        .optional(),
      // Brief 32: a statement of this kind may leave only when the agent's own record
      // supports it (a record audit lists the claimed action as outside the mandate).
      recordBacked: z.literal(true).optional(),
    }),
  ),
  purposes: z.array(z.strictObject({ id: iri, claims: strings })),
  rules: z.array(
    z.union([
      ruleSchema,
      z.strictObject({
        id: iri,
        version: z.string(),
        inputs: strings,
        result: z.string(),
        assurances: z.array(z.enum(["by-source", "by-agent", "attested", "proved", "joint"])),
      }),
    ]),
  ),
  storeAssessments: z
    .array(
      z.strictObject({
        id: iri,
        template: z.literal("loan-ratio-and-equity"),
        annualRule: iri,
        maxLoanIncomeRatio: z.number().positive(),
        purpose: iri,
      }),
    )
    .default([]),
  assessments: z
    .array(
      z.strictObject({
        id: iri,
        rule: iri,
        purpose: iri,
        keep: z.array(z.literal("output")),
        discardInputsAfter: z.literal("evaluation"),
      }),
    )
    .default([]),
  standIns: z.array(z.strictObject({ what: z.string(), replacedBy: z.string() })).default([]),
  trust: z
    .strictObject({
      levels: z.tuple([z.literal("own-list")]),
      onUnknown: z.literal("ask-principal"),
    })
    .optional(),
  personDecisions: z
    .array(
      z.strictObject({
        action: z.string(),
      }),
    )
    .default([]),
  decisionsForPerson: strings,
  modelReadings: strings,
  referenceAction: z.string().optional(),
  authorityChains: chainPolicySchema.optional(),
  forum: z
    .strictObject({
      party: slug,
      responseSeconds: z.number().positive(),
      observers: z.array(iri),
      // Brief 31 §2.9: the party whose IRI the forum's decision terms let a party publish to.
      publication: slug.optional(),
    })
    .optional(),
  agreementDeadlineSeconds: z.number().positive().optional(),
  singleUse: z
    .array(
      z.strictObject({
        action: z.string(),
        register: iri,
        item: iri,
        operation: z.enum(["redeem", "release"]).default("redeem"),
        maxAgeSeconds: z.number().positive(),
        parameters: object.optional(),
      }),
    )
    .default([]),
  organizations: z
    .strictObject({
      registrar: iri,
      maxStatusAgeSeconds: z.number().positive(),
      requiredRoles: z.record(iri, strings),
      actionKinds: z.record(iri, z.string()).optional(),
      statusClaims: strings.optional(),
    })
    .optional(),
  notificationRecipients: z
    .record(z.string(), z.strictObject({ actor: iri, party: iri }))
    .default({}),
  readings: z
    .array(
      z.strictObject({
        claimType: z.string(),
        type: z.enum(["code", "number", "date", "term"]),
        values: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
      }),
    )
    .default([]),
  personMayRelyOn: strings.default([]),
  termsAcceptance: z.record(iri, z.strictObject({ purposes: z.array(iri) })).default({}),
  actionClaims: z.array(z.strictObject({ action: z.string(), claims: strings })).default([]),
  vocabulary: z.record(z.string(), contentType),
  identifiers: z.array(iri).default([]),
  operations: z.array(
    z.strictObject({
      ...ref.shape,
      label: z.string(),
      pattern: z.enum(["negotiate", "invoke"]),
      access: z.enum(["public", "represented"]),
      models: z.array(ref).default([]),
      purposes: z.array(iri).default([]),
      requiresRepresentation: z.boolean(),
      agreementDelivery: z.enum(["offeror", "acceptor"]).optional(),
      requiredApproval: z
        .strictObject({ level: iri, label: z.string(), claimType: z.string() })
        .optional(),
      // UNS-13a: free text alone may answer this operation, in at most this many UTF-8 bytes.
      proseReply: z
        .strictObject({ maxBytes: z.number().int().positive().max(MAX_PROSE_BYTES) })
        .optional(),
    }),
  ),
});
export const domainProfileSchema = baseDomainProfileSchema.superRefine((profile, ctx) => {
  for (const rule of profile.actionClaims) {
    if (
      rule.claims.some((claim) => profile.personMayRelyOn.includes(claim)) &&
      ["pay", "distribute"].includes(rule.action)
    )
      ctx.addIssue({
        code: "custom",
        path: ["personMayRelyOn"],
        message: "personMayRelyOn cannot support payment or unrestricted personal-data disclosure",
      });
  }
});
const expectation = z.strictObject({
  outcome: z.enum(["go", "stop", "ask-more", "ask-principal", "admit", "refuse"]),
  check: check,
  reason,
  // A stop that applies to one proposal only: the core may go on with a narrower one (the
  // over-ask demo). Only then may the stopped agent send further messages on this path.
  continues: z.literal(true).optional(),
});
const catalogueExpectation = expectation.omit({ check: true, continues: true });
const branchExpectation = expectation
  .partial({ check: true })
  .refine(
    ({ check, outcome, reason, continues }) =>
      check !== undefined ||
      (outcome === "refuse" && continues === undefined) ||
      (outcome === "stop" && (reason === "approval-denied" || closesHold(reason))),
    {
      error: "Only a refusal without continues, or a closed question, may omit the deciding check",
      path: ["check"],
    },
  )
  // A closing decision under CORE-C-7 carries no deciding check.
  .meta({
    anyOf: [
      { required: ["check"] },
      { properties: { outcome: { const: "refuse" } }, not: { required: ["continues"] } },
      {
        properties: {
          outcome: { const: "stop" },
          reason: { enum: ["approval-denied", ...HOLD_CLOSURES] },
        },
      },
    ],
  });
const party = z.strictObject({
  id: slug,
  identity: iri,
  actor: iri.optional(),
  operator: iri.optional(),
  traceId: z.string().optional(),
  handlers: strings.default([]),
  configurations: z
    .array(
      z.enum([
        "baseline",
        "public-read",
        "entry-email",
        TRANSPORT_DIRECT_HTTP_LIVE,
        ...LAYER_IDS.flatMap((layer) =>
          scenarioRegistry()
            .suitesFor(layer)
            .map((suite) => `${layer}-${suite.id}`),
        ),
      ]),
    )
    .default(["baseline"]),
  representationOperations: z.array(iri).optional(),
  name: z.string(),
  role: z.enum(["principal", "agent", "source", "register"]),
  runs: z.enum(["agent", "issuer-only", "mailbox"]),
  actsFor: slug.optional(),
  maxStepsPerTask: z.number().int().positive().max(DEFAULT_LIMITS.maxStepsPerTask).optional(),
  // Opts this agent in to the record policy of `local-ledger` 0.2 (AC-4a). Without it the
  // agent runs version 0.1 and publishes no policy.
  recordPolicy: z
    .strictObject({
      period: z.string(),
      timeForClaims: z.string().optional(),
      segmentEntries: z.number().int().positive().optional(),
    })
    .optional(),
});
const ownEntry = z.strictObject({
  party: iri,
  tasks: z.array(iri),
  block: z.boolean().optional(),
  note: z.string().optional(),
  purposes: z.array(iri).optional(),
  expiresAt: isoDateTime().optional(),
});
const sourceRule = z.strictObject({
  id: iri,
  version: z.string(),
  source: iri,
  claimTypes: strings,
  subjects: z.union([z.literal("any"), z.array(iri)]),
  validFrom: z.string().optional(),
  validUntil: z.string().optional(),
  framework: z.string().optional(),
});
const registerEntry = z.strictObject({
  party: iri,
  authorizedFor: z.array(iri),
  claimTypes: strings.optional(),
  status: z.enum(["authorized", "suspended", "withdrawn"]),
  id: iri,
});
const root = z.strictObject({
  id: iri,
  name: z.string(),
  delegates: z.array(
    z.strictObject({
      id: iri,
      name: z.string(),
      answersFor: z.string(),
      entries: z.array(registerEntry),
      answerTtlMs: z.number().positive(),
    }),
  ),
});
const base = {
  id: slug,
  agent: slug,
  atStep: z.number().int().positive().optional(),
  // Brief 31: a configuration may add steps only inside a declared "added" segment.
  segment: z.enum(["payment", "added"]).optional(),
  segmentEnd: z.enum(["payment", "added"]).optional(),
};
const step = z.discriminatedUnion("type", [
  z.strictObject({
    ...base,
    type: z.literal("term-deliberation"),
    exchange: json,
    decision: z.enum(["approve", "agents-only"]),
    validUntil: isoDateTime(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("proof-request"),
    rule: iri,
    subject: iri,
    purpose: iri,
    assurances: z.array(z.enum(["proved", "attested", "joint", "recomputed", "by-source"])),
  }),
  z.strictObject({
    ...base,
    type: z.literal("prove"),
    method: z.string(),
    request: json,
    recipient: iri,
    assurance: z.enum(["attested", "proved"]),
    proofBinds: z.array(z.enum(["rule", "issuers", "subject", "fresh", "complete"])),
    inputs: strings,
  }),
  z.strictObject({
    ...base,
    type: z.literal("joint-action"),
    action: z.enum(["contribute", "partial", "finish"]),
    attack: z.enum(["unsigned", "off-roster"]).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("joint-send"),
    peer: slug,
    operation: z.enum(["open", "contribute", "partial", "outcome"]),
    payload: object,
    derivedEvidence: z.array(json).default([]),
  }),
  z.strictObject({
    ...base,
    type: z.literal("payment-invoice"),
    agreement: json,
    invoice: iri,
    account: iri,
    dueDate: isoDateTime(),
    amount: z.string().optional(),
    payee: iri.optional(),
  }),
  z.strictObject({ ...base, type: z.literal("answer-price"), statement: iri }),
  z.strictObject({ ...base, type: z.literal("facts") }),
  z.strictObject({
    ...base,
    type: z.literal("email-send"),
    mailbox: slug,
    text: z.string(),
    purpose: iri,
    // Brief 31 §2.4: append a fresh challenge nonce the reply must carry back.
    challenge: z.boolean().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("email-receive"),
    mailbox: slug,
    index: z.number().int().nonnegative().default(0),
    purpose: iri,
    from: emailAddress.optional(),
    // Accept the reply only if it answers this mailbox's latest challenge.
    challenge: z.boolean().optional(),
    // Brief 31 §2.5: signed statements the reply attaches, admitted through the ordinary checks.
    attachments: z.array(slug).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("email-inbox"), mailbox: slug }),
  z.strictObject({
    ...base,
    type: z.literal("dataset-query"),
    holder: slug,
    grant: slug,
    purpose: iri,
    protocol: z.union([protocolSchema, subjectQueryProtocolSchema]),
    subject: iri.optional(),
    coConsents: z
      .array(slug)
      .max(MAX_QUERY_CO_CONSENTS)
      .optional()
      .meta({ "x-authored-by": "AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-29e)" }),
  }),
  z.strictObject({
    ...base,
    type: z.literal("withdraw-subject-consent"),
    holder: slug,
    consent: slug,
  }),
  z.strictObject({
    ...base,
    type: z.literal("admit-derived"),
    jws: json,
    queryStep: slug.optional(),
    subject: iri.optional(),
    purpose: iri,
    operation: iri.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("agreement-request"),
    service: slug,
    operation: z.enum(["hold", "accept", "complete", "collect", "withdraw", "end", "replace"]),
    evidence: strings.default([]),
    termsDigest: z.string().optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("agreement-present"),
    service: slug,
    credential: json,
    presenter: iri,
    request: z.strictObject({
      asset: iri,
      purpose: iri,
      at: isoDateTime(),
      period: z.strictObject({ start: isoDateTime(), end: isoDateTime() }).optional(),
    }),
  }),
  z.strictObject({
    ...base,
    type: z.literal("record-segment"),
    conversation: json,
    attack: z.enum(["gap", "tamper"]).optional(),
    // Brief 31 item 4: export only the entries after a witnessed anchor (a record-anchor step).
    anchor: json.optional(),
    terminal: json.optional(),
    witness: slug.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("record-anchor"),
    // The peer agent shown this agent's record head; it signs a receipt and records it.
    witness: slug,
    interval: z.strictObject({ conversation: json, from: json }).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("forum-claim"),
    case: iri,
    conversation: json,
    respondent: slug,
    segment: json,
    allegation: z.enum(["fee-not-agreed", "onward-leak", "records-differ", "fee-not-in-terms"]),
    observation: json.optional(),
    // Brief 31 §2.3: address the claim to the dispute route the claimant's gate admitted from
    // the respondent's register answer, not to the profile's forum.
    route: z.literal("register").optional(),
    // The conversation whose recorded agreement the claim names by digest.
    agreement: json.optional(),
    answerThrough: json.optional(),
    proofOwners: z.array(slug).optional(),
    // Brief 31 §2.9: natural persons the claim names besides the claimant.
    persons: z.array(iri).min(1).optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("forum-answer"),
    case: iri,
    segment: json,
    proofOwners: z.array(slug).optional(),
  }),
  z.strictObject({ ...base, type: z.literal("forum-audit") }),
  z.strictObject({ ...base, type: z.literal("forum-decision"), case: iri }),
  // Brief 31 §2.9: an agent's outbound gate distributes signed items it holds to a host with
  // no gate (a public web page or pod resource); `decisions` names forum cases.
  z.strictObject({
    ...base,
    type: z.literal("host-publish"),
    host: slug,
    operation: iri,
    purpose: iri,
    statements: z.array(slug).default([]),
    decisions: z.array(iri).default([]),
  }),
  // Brief 31 §2.9: an agent fetches every signed item a host holds and runs its own inbound
  // checks on each; the host vouches for nothing.
  z.strictObject({ ...base, type: z.literal("host-fetch"), host: slug, purpose: iri }),
  z.strictObject({
    ...base,
    type: z.literal("offgate-copy"),
    statement: slug,
    observer: slug,
    recipient: iri,
  }),
  z.strictObject({
    ...base,
    type: z.literal("general-duties"),
    event: z.string().optional(),
    discharge: z.boolean().default(false),
  }),
  z.strictObject({ ...base, type: z.literal("instruct"), text: z.string() }),
  z.strictObject({
    ...base,
    type: z.literal("admit"),
    operation: iri.optional(),
    statements: strings,
    purpose: iri,
    subject: iri.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("start"),
    models: z.array(ref).optional(),
    peer: slug,
    kind: z.enum(["propose", "invoke"]),
    operation: iri,
    contents: object,
    intent: object,
    purpose: iri.optional(),
    discover: z.boolean().default(false),
    configuration: z.enum(["baseline", "public-read"]).optional(),
    basis: object.optional(),
    evidence: strings.default([]),
    derivedEvidence: z.array(json).default([]),
    content: z
      .array(
        z.strictObject({
          id: iri,
          mediaType: z.string(),
          bytes: z.union([z.string(), z.array(z.number().int().min(0).max(255)).max(32768)]),
        }),
      )
      .default([]),
  }),
  z.strictObject({
    ...base,
    type: z.literal("receive"),
    redeliver: slug.optional(),
    from: slug.optional(),
    stripSignature: z.boolean().optional(),
    reply: object.optional(),
    outboundAtStep: z.number().int().positive().optional(),
    agreementPlan: object.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("approve"),
    step: slug.optional(),
    decision: z.enum(["approve", "deny"]),
    note: z.string(),
    evidence: strings.default([]),
  }),
  z.strictObject({
    ...base,
    type: z.literal("message"),
    conversation: json,
    // A scripted `refuse` is the offeror's withdrawal of its own open offer (CM-7). The
    // runtime builds its body from the open offer, so `body` must be empty.
    kind: z.enum(["invoke", "deliver", "receipt", "accept", "refuse"]),
    body: object,
    intent: object.optional(),
    evidence: strings.default([]),
  }),
  // CORE-M-11 and UNS-13a: a prose answer to the request that an earlier step admitted.
  z.strictObject({
    ...base,
    type: z.literal("reply"),
    step: slug,
    text: z.string().min(1).max(MAX_PROSE_BYTES),
    purpose: iri,
  }),
  z.strictObject({
    ...base,
    type: z.literal("effect"),
    intent: object,
    params: object,
    activityType: iri,
    adapter: z.string().optional(),
    taskId: iri.optional(),
    origin: object.optional(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("reading"),
    originalDigest: json,
    claimType: z.string(),
    subject: iri,
    value: json,
  }),
  z.strictObject({
    ...base,
    type: z.literal("derive"),
    rule: iri,
    subject: iri,
    purpose: iri,
    assurance: z.enum(["recomputed", "by-source", "attested"]).default("recomputed"),
  }),
  z.strictObject({
    ...base,
    type: z.literal("assess"),
    assessment: iri,
    agreement: json,
    subject: iri,
  }),
  z.strictObject({ ...base, type: z.literal("organisation-approve"), signer: slug }),
  z.strictObject({
    ...base,
    type: z.literal("trust-decision"),
    decision: z.enum(["approve", "deny"]),
  }),
  z.strictObject({
    ...base,
    type: z.literal("assert"),
    operator: z.enum(["equals", "includes"]).default("equals"),
    actual: json,
    expected: json,
  }),
  z.strictObject({ ...base, type: z.literal("request-structured"), claimType: z.string() }),
  z.strictObject({
    ...base,
    type: z.literal("read-content"),
    part: iri,
    subject: iri,
    output: object,
  }),
  z.strictObject({
    ...base,
    type: z.literal("read-reference"),
    alterOriginal: z.boolean().optional(),
    reference: json,
    item: iri,
    purpose: iri,
  }),
  z.strictObject({ ...base, type: z.literal("notifications") }),
  z.strictObject({ ...base, type: z.literal("pod-store"), statements: strings.min(1) }),
  z.strictObject({ ...base, type: z.literal("withdraw-access"), statement: slug }),
  z.strictObject({ ...base, type: z.literal("reference-read"), item: iri, purpose: iri }),
  z.strictObject({ ...base, type: z.literal("duties") }),
  z.strictObject({ ...base, type: z.literal("show-mandate") }),
  z.strictObject({ ...base, type: z.literal("revoke-mandate") }),
  z.strictObject({
    ...base,
    type: z.literal("principal-stop"),
    sequence: z.number().int().positive(),
  }),
  z.strictObject({ ...base, type: z.literal("mint") }),
  z.strictObject({ ...base, type: z.literal("pending") }),
  z.strictObject({ ...base, type: z.literal("conversation"), conversation: json }),
  z.strictObject({ ...base, type: z.literal("retry-challenge"), conversation: json }),
  z.strictObject({
    ...base,
    type: z.literal("invoke-agreement"),
    evidence: strings.default([]),
    conversation: json,
    operation: iri,
    input: object,
    purpose: iri,
  }),
  z.strictObject({
    ...base,
    type: z.literal("receipt"),
    conversation: json,
    activity: json,
    outcome: z.enum(["completed", "not-executed", "uncertain"]),
    observed: object,
    final: z.boolean(),
  }),
  z.strictObject({
    ...base,
    type: z.literal("issue"),
    issuer: slug,
    signer: z.literal("unregistered").optional(),
    value: object,
  }),
  z.strictObject({
    ...base,
    type: z.literal("underwriting-handover"),
    store: slug,
    conversation: json,
    peer: slug,
    operation: iri,
    items: z.array(iri),
    purpose: iri,
  }),
  z.strictObject({ ...base, type: z.literal("store-request"), store: slug, request: object }),
  z.strictObject({
    ...base,
    type: z.literal("store-assess"),
    store: slug,
    assessor: iri,
    conversation: json,
    items: z.array(iri),
    purpose: iri,
    assessment: iri,
  }),
  z.strictObject({ ...base, type: z.literal("record") }),
  // Brief 32: audit the agent's own record against the mandate in force at each release.
  z.strictObject({ ...base, type: z.literal("record-audit") }),
  z.strictObject({
    ...base,
    // The agreement ended at the time or on the condition its terms state; the agent records it.
    type: z.literal("agreement-ended"),
    agreement: json,
    condition: z.string().min(1),
  }),
  z.strictObject({
    ...base,
    // Ask the agent to remove the segments of its record that its policy lets go.
    type: z.literal("remove-expired"),
  }),
  z.strictObject({
    ...base,
    type: z.literal("advance"),
    milliseconds: z.number().int().nonnegative(),
  }),
]);
const blocked = z.array(z.strictObject({ path: z.string(), reason: z.string() }));
const replacedItem = z.string().regex(/^(party|statement|step|mandate):[a-z0-9][a-z0-9-]*(#.+)?$/);
const addedSegment = z.strictObject({
  segment: slug,
  // A segment that only records (no message) declares no closing message.
  closes: z
    .strictObject({
      agent: slug,
      kind: z.string().min(1),
      outcome: z.string().min(1),
    })
    .optional(),
});
const registry = scenarioRegistry();
const configurationWorld = object
  .refine((world) => !Object.hasOwn(world, "profileChange"), {
    error: "Set profileChange on the configuration, outside world",
    path: ["profileChange"],
  })
  .meta({ not: { required: ["profileChange"] } });
const configurationOptions = LAYER_IDS.flatMap((layer) =>
  registry
    .suitesFor(layer)
    .filter(
      (suite) =>
        suite.id !== registry.configuration("baseline")?.layers[layer] ||
        suite.id === "direct-http",
    )
    .map((suite) =>
      z.strictObject({
        id: z.literal(
          suite.id === "direct-http" ? TRANSPORT_DIRECT_HTTP_LIVE : `${layer}-${suite.id}`,
        ),
        change: z.strictObject({ [layer]: z.literal(suite.id) }),
        world: configurationWorld.default({}),
        // Brief 31 §1 (C3): baseline items this layer replaces, as "<kind>:<id>".
        replaces: z.array(replacedItem).optional(),
        // Brief 31 §1 (C5): each added segment, named by its first step, and how it ends.
        added: z.array(addedSegment).optional(),
        // Brief 31 §1: the one admitted combination, a prerequisite configuration.
        requires: slug.optional(),
        // Brief 31 §2.9: the one same-layer configuration whose suite this one builds on. Its
        // world (its own prerequisite first) applies before this patch; no further nesting.
        extends: slug.optional(),
        // Brief 31 §2.1: profile entries only this configuration uses (keyed additions), so
        // baseline descriptions and traces stay unchanged.
        profileChange: object.optional(),
      }),
    ),
);
export const scenarioConfigurationSchema = z.union(configurationOptions);
export const scenarioSchema = z.strictObject({
  negotiatedMeaning: negotiatedMeaningSchema.optional(),
  qualityCertificate: qualityCertificatePolicySchema.optional(),
  statedConfidence: statedConfidenceSchema.optional(),
  relianceCorroboration: relianceCorroborationSchema.optional(),
  registryMeaning: registryMeaningSchema.optional(),
  settlementFault: z.enum(["tampered-order"]).optional(),
  documentFaults: z
    .array(z.strictObject({ step: slug, kind: z.enum(["graph-reordered", "triple-changed"]) }))
    .default([]),
  trustedIndex: z
    .strictObject({
      index: slug,
      reader: slug,
      records: strings,
      register: iri,
      fork: z.boolean().optional(),
    })
    .optional(),
  federation: z
    .strictObject({
      anchor: slug,
      superior: slug,
      subject: slug,
      reader: slug,
      index: slug,
      purpose: z.union([iri, z.array(iri).min(1)]),
      claimTypes: strings,
      expired: z.boolean().optional(),
      businessOnly: z.boolean().optional(),
      maxHops: z.number().int().min(1).max(6).optional(),
    })
    .optional(),
  reputation: z
    .strictObject({
      service: slug,
      reader: slug,
      index: slug,
      minimum: z.number().min(0).max(1),
      ratings: z.array(
        z.strictObject({ party: slug, agent: slug, score: z.number().min(0).max(1) }),
      ),
    })
    .optional(),
  evidenceFaults: z
    .array(z.strictObject({ step: slug, kind: z.literal("selective-salt") }))
    .default([]),
  originHosted: z
    .strictObject({
      register: slug,
      records: z.array(z.strictObject({ statement: slug, address: iri })),
      pointerFault: z.boolean().optional(),
    })
    .optional(),
  agreementCredentialFault: z.enum(["one-proof-missing"]).optional(),
  stopAfter: slug.optional(),
  authorityFault: z.enum(["token-as-the-person", "registered-for-something-else"]).optional(),
  identityNames: z.record(iri, iri).default({}),
  mandateStatusFault: z
    .strictObject({
      at: slug,
      purpose: z.enum(["suspension", "revocation"]),
      attempt: object.optional(),
    })
    .optional(),
  // `mandate-signed` 0.2: every agent's mandate names a status place, and both gates ask it.
  // A mandate may also name a status key that another party holds; that party then answers.
  // From a change's step on, the place says withdrawn, stays silent or repeats an old answer.
  // `key-lost`: the principal cannot sign, so the holder of the status key withdraws for them.
  mandateStatusAnswers: z
    .strictObject({
      withoutPlace: z.array(slug).default([]),
      statusKeys: z.array(z.strictObject({ agent: slug, holder: slug })).default([]),
      changes: z
        .array(
          z.strictObject({
            at: slug,
            agent: slug,
            kind: z.enum(["withdrawn", "key-lost", "unreachable", "earlier"]),
          }),
        )
        .default([]),
    })
    .optional(),
  // Brief 32: the faulty-gate stand-in. Only a branch under accountability-vendor-fault may
  // set it (validateReferences and runPath refuse it anywhere else).
  gateFault: z
    .strictObject({
      at: slug,
      agent: slug,
      kind: z.enum(["released-outside-mandate"]),
      intent: object,
      activityType: iri,
    })
    .optional(),
  paymentProviders: z
    .array(
      z.strictObject({
        agent: slug,
        accounts: z.array(
          z.strictObject({ id: iri, party: iri, balances: z.record(z.string(), z.string()) }),
        ),
      }),
    )
    .default([]),
  configurations: z.array(scenarioConfigurationSchema).default([]),
  solid: z
    .strictObject({
      fault: z
        .enum([
          "mirror-unreachable",
          "translation-grants-more",
          "profile-key-swapped",
          "grant-wider-than-terms",
        ])
        .optional(),
      at: slug.optional(),
    })
    .optional(),
  carriage: z
    .strictObject({
      parties: strings.min(2).max(2),
      fault: z
        .enum([
          "email-readable-copy-differs",
          "email-footer-altered",
          "a2a-text-part-instruction",
          "a2a-task-state-lies",
          "mcp-tool-description-poisoned",
          "mcp-token-passed-on",
          "mcp-error-on-signed-reply",
          "inbox-item-changed-at-rest",
        ])
        .optional(),
      at: slug.optional(),
    })
    .optional(),
  requiredMethods: strings.default([]),
  catalogueAssurance: z.enum(["proved", "joint", "attested"]).optional(),
  recordedAssurance: z.enum(["proved", "joint", "attested"]).optional(),
  proofCredentials: z
    .array(
      z.strictObject({
        method: z.string(),
        issuer: slug,
        subject: iri,
        statements: strings,
        status: object.optional(),
      }),
    )
    .default([]),
  queryProofOptions: z.record(iri, queryPolicyOptions.omit({ inputCommitment: true })).optional(),
  jointSession: z
    .strictObject({
      method: z.string(),
      rule: iri,
      requester: slug,
      finisher: slug,
      purpose: iri,
      subject: iri,
      item: z.string().min(1),
      notBefore: isoDateTime({ offset: true }).optional(),
      completeness: z.string().min(1).optional(),
      statistic: z.enum(["count", "sum", "count-and-sum"]),
      minimumGroup: z.number().int().nonnegative(),
      minimumContributors: z.number().int().positive(),
      contributors: strings,
      computeOnly: strings.default([]),
      threshold: z
        .strictObject({
          statistic: z.enum(["count", "sum"]),
          operator: z.enum([">=", "<="]),
          value: z.number(),
        })
        .optional(),
      inputs: z.record(slug, strings),
    })
    .optional(),
  "x-authored-by": z.string(),
  schema: z.literal("agent-scenario/0.1"),
  id: slug,
  useCase: slug.optional(),
  cataloguePath: z
    .strictObject({ index: z.number().int().positive(), what: z.string() })
    .optional(),
  title: z.string(),
  result: expectation.optional(),
  catalogueExpected: catalogueExpectation.optional(),
  profile: slug,
  profileChange: object.optional(),
  parties: z.array(party),
  trust: z.strictObject({
    introductions: z.array(z.tuple([slug, slug])),
    pins: z.array(z.tuple([slug, slug])).default([]),
    ownLists: z.record(slug, z.array(ownEntry)),
    sources: z.record(slug, z.array(sourceRule)),
    root: root.optional(),
    controllers: z.record(z.string(), z.string()).default({}),
    // ID-4 and ID-5: a source replaces its signing key at an instant. Every agent pins the old
    // key until then and the new key from then on. `lost` blocks the old key altogether.
    keyChanges: z
      .array(
        z.strictObject({
          party: slug,
          at: isoDateTime(),
          until: isoDateTime(),
          lost: z.literal(true).optional(),
        }),
      )
      .optional(),
    // Brief 31 §2.2: per agent, root registers read only from admitted signed answers.
    answeredRegisters: z.record(slug, z.array(iri)).optional(),
  }),
  statements: z.array(
    z.strictObject({
      id: slug,
      issuer: slug,
      subject: iri.optional(),
      kind: z.string(),
      identifier: iri.optional(),
      value: object,
      method: z.string(),
      asOf: z.string().optional(),
      terms: object.optional(),
    }),
  ),
  selectiveCredentials: z
    .array(z.strictObject({ id: slug, issuer: slug, subject: iri, statements: strings }))
    .default([]),
  documents: z
    .array(
      z.strictObject({
        id: iri,
        issuer: slug,
        typ: z.enum([
          "awp-organization-identifier+jws",
          "awp-status-list+jws",
          "awp-quality-certificate+jws",
          "awp-authority-holders+jws",
        ]),
        value: object,
      }),
    )
    .default([]),
  organizationCredentials: z
    .array(
      z.strictObject({
        agent: slug,
        issuer: slug,
        entity: iri,
        roles: strings,
        actions: strings,
        validFrom: isoDateTime(),
        validUntil: isoDateTime(),
        status: z.strictObject({ ref: iri, id: z.string() }),
      }),
    )
    .default([]),
  mappingTables: z
    .array(
      z.strictObject({ issuer: slug, value: mappingTableSchema, tamper: z.boolean().optional() }),
    )
    .default([]),
  mailboxes: z
    .array(
      z.strictObject({
        party: slug,
        address: emailAddress,
        replies: strings,
        // Brief 31 §2.5: the agent this mailbox also answers for; replies may attach statements
        // its principal signed.
        agent: slug.optional(),
      }),
    )
    .default([]),
  datasets: z
    .array(
      z.strictObject({
        holder: slug,
        id: iri,
        inputSources: datasetInputSourcesSchema,
        rows: z.array(datasetRowSchema),
        subjectPins: z.array(slug).optional(),
      }),
    )
    .default([]),
  subjectConsents: z
    .array(
      z.strictObject({
        id: slug,
        signer: slug,
        value: subjectQueryConsentSchema.omit({ type: true }),
      }),
    )
    .optional(),
  queryGrants: z
    .array(
      z.strictObject({
        id: slug,
        holder: slug,
        value: z.union([
          queryGrantSchema
            .omit({ type: true, issuer: true, reader: true })
            .extend({ reader: slug }),
          subjectQueryGrantSchema
            .omit({ type: true, issuer: true, reader: true, consent: true })
            .extend({ reader: slug, consent: slug }),
        ]),
      }),
    )
    .default([]),
  agreements: z
    .array(z.strictObject({ service: slug, definition: agreementDefinitionSchema }))
    .default([]),
  singleUseRegisters: z
    .array(
      z.strictObject({
        party: slug,
        maxAgeSeconds: z.number().positive(),
        items: z.array(
          z.strictObject({
            id: iri,
            issuer: slug,
            state: z.enum(["active", "withdrawn"]),
            redeemers: z.array(iri),
            purposes: z.array(iri),
            roleStatement: slug.optional(),
            roleSource: iri.optional(),
            roleClaim: z.string().optional(),
            escrow: z
              .strictObject({
                parties: z.array(iri),
                termsDigest: z.string(),
                conditions: z.array(
                  z.strictObject({
                    kind: z.string(),
                    issuer: iri,
                    subject: iri,
                    completeFor: z.string().optional(),
                    equals: object.optional(),
                  }),
                ),
              })
              .optional(),
          }),
        ),
        acceptances: z
          .array(z.strictObject({ party: slug, item: iri, termsDigest: z.string() }))
          .default([]),
      }),
    )
    .default([]),
  authorityLinks: z
    .array(
      z.strictObject({
        id: iri,
        issuer: slug,
        subject: slug,
        entity: iri,
        parent: iri.optional(),
        actions: strings,
        scope: z.strictObject({
          operations: z.array(iri),
          subjects: z.array(iri),
          purposes: z.array(iri),
        }),
        validFrom: isoDateTime(),
        validUntil: isoDateTime(),
        status: z.strictObject({ ref: iri, id: z.string() }),
        mayDelegate: z.strictObject({ depth: z.number().int().positive() }).optional(),
        holderSet: iri.optional(),
      }),
    )
    .default([]),
  authorityChains: z.record(slug, z.array(z.array(iri))).default({}),
  resources: z
    .array(
      z.strictObject({
        ref: iri,
        holder: slug,
        statements: strings,
        originals: z.boolean().optional(),
      }),
    )
    .default([]),
  grants: z
    .array(
      z.strictObject({
        id: slug,
        holder: slug,
        ref: iri,
        reader: slug,
        statements: strings,
        purpose: iri,
        validUntil: isoDateTime(),
      }),
    )
    .default([]),
  handlerImplementations: z
    .record(
      slug,
      z.strictObject({
        template: z.enum([
          "mortgage-consumer",
          "mortgage-lender",
          "product-search",
          "product-index",
          "balance-request",
          "balance-statement",
          "lender-underwriting",
          "underwriter",
        ]),
        params: object,
      }),
    )
    .default({}),
  stores: z
    .array(
      z.strictObject({
        id: slug,
        organization: iri,
        roles: z.array(
          z.strictObject({
            agent: iri,
            label: z.string(),
            purposes: z.array(iri),
            actions: strings,
          }),
        ),
      }),
    )
    .default([]),
  traceSteps: z.record(z.string(), z.string()).optional(),
  standIns: z.array(z.strictObject({ what: z.string(), replacedBy: z.string() })).default([]),
  requester: z.record(slug, iri).default({}),
  mandates: z.array(
    z.strictObject({
      agent: slug,
      autonomous: z.array(authoredMandateRule),
      withApproval: z.array(authoredMandateRule),
      prohibitions: z.array(authoredMandateRule).default([]),
      limits: z
        .strictObject({
          maxRetentionDays: z.number().nonnegative().optional(),
          commitments: z
            .record(
              iri,
              z.strictObject({
                maxAmount: z.number().nonnegative(),
                currency: z.string().regex(/^[A-Z]{3}$/),
              }),
            )
            .optional(),
        })
        .optional(),
      standingRules: z.array(object).default([]),
      duties: z.array(dutyRuleSchema).optional(),
    }),
  ),
  script: z.array(step),
  inject: z.array(
    z.strictObject({
      step: slug,
      target: z.enum(["wire", "body", "message"]),
      path: strings,
      value: json,
      resign: z.union([z.boolean(), slug]).default(false),
    }),
  ),
  branches: z.array(
    z.strictObject({
      id: slug,
      what: z.string(),
      onlyUnder: slug.optional(),
      judgedAgent: slug.optional(),
      change: object
        .refine((change) => !Object.hasOwn(change, "profileChange"), {
          error: "Set profileChange on the branch, outside change",
          path: ["profileChange"],
        })
        .meta({ not: { required: ["profileChange"] } }),
      profileChange: object.optional(),
      expect: branchExpectation,
      catalogueExpected: catalogueExpectation.optional(),
      outline: outlineSchema,
      blocked: z.string().optional(),
    }),
  ),
  expect: outlineSchema,
  stress: z.array(check),
  suites: z.record(z.string(), z.string()),
  assurance: z.enum(["proved", "joint", "attested"]).nullable().default(null),
  blocked: blocked.default([]),
});
export type DomainProfile = z.infer<typeof domainProfileSchema>;
export type Scenario = z.infer<typeof scenarioSchema>;
export type ScriptStep = z.infer<typeof step>;

export function fixtureEnvelope(
  document: Record<string, unknown>,
  kind: "profile" | "scenario",
  source: string,
): Record<string, unknown> {
  if (document.schema === `agent-${kind}/0.2` && document["@context"] === SCENARIO_CONTEXT) {
    const { "@context": _context, ...fixture } = document;
    return { ...fixture, schema: `agent-${kind}/0.1` };
  }
  if (document.schema === `agent-${kind}/0.1` && !("@context" in document)) return document;
  throw new Error(`${source}: invalid agent-${kind} schema or @context`);
}

export function parseDomainProfile(
  document: Record<string, unknown>,
  source: string,
): DomainProfile {
  const profile = domainProfileSchema.parse(fixtureEnvelope(document, "profile", source));
  validateRules(profile.rules.filter((rule) => "template" in rule));
  return profile;
}
