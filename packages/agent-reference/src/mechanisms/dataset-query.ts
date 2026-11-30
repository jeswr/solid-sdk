// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6
/** A source answers an approved closed rule. The reader never receives dataset rows. */

import { z } from "zod";
import { digestBytes, digestOf } from "../core/canonical.js";
import { id, instantAtOrBefore, instantBefore, iso } from "../core/schema.js";
import type { Json, JsonObject, ReasonCode } from "../core/types.js";
import { evaluateRule, ruleInputs, ruleSchema, validateRules } from "../derive/rules.js";
import { type ContextItem, GateMemory, type ItemTerms } from "../gates/common.js";
import { acceptsOfferedTerms, unsupportedTerms } from "../gates/quality.js";
import { randomUUID } from "../platform/index.js";
import type { StateStore } from "../store/state.js";
import { peekHeader, type SigningKey } from "./jws.js";
import { type ServiceContext, ServiceGate } from "./service-gate.js";
import { signStatement, TYP } from "./statements.js";

export const subjectQueryProtocolSchema = z.strictObject({
  rules: z.array(ruleSchema).min(1),
  rule: id,
});
export const protocolSchema = subjectQueryProtocolSchema.extend({
  cohort: z.strictObject({
    field: z.string(),
    equals: z.union([z.string(), z.number(), z.boolean()]),
  }),
});
export const queryGrantSchema = z.strictObject({
  type: z.literal("QueryGrant"),
  id,
  issuer: id,
  dataset: id,
  reader: z.strictObject({ actor: id, party: id }),
  purpose: id,
  protocol: z.array(protocolSchema).min(1),
  minimumPeople: z.number().int().min(2),
  relatedQueryCap: z.number().int().positive(),
  validUntil: iso,
});
const constraint = z.strictObject({
  leftOperand: z.string(),
  operator: z.string(),
  rightOperand: z.union([z.string(), z.number(), z.array(z.union([z.string(), z.number()]))]),
});
const policyRule = z.strictObject({
  id: id.optional(),
  action: z.string(),
  target: id.optional(),
  constraints: z.array(constraint).optional(),
});
const permission = policyRule.extend({
  type: z.literal("permission").optional(),
  assigner: id.optional(),
  assignee: id.optional(),
});
const consentTermsSchema = z.strictObject({
  policy: z.strictObject({
    id,
    type: z.enum(["Set", "Agreement", "Offer"]).optional(),
    assigner: id.optional(),
    assignee: id.optional(),
    conflict: z.literal("prohibit").optional(),
    permissions: z.array(permission).optional(),
    prohibitions: z
      .array(permission.extend({ type: z.literal("prohibition").optional() }))
      .optional(),
    obligations: z.array(policyRule.extend({ type: z.literal("duty").optional() })).optional(),
  }),
});
export const subjectQueryConsentSchema = z.strictObject({
  type: z.literal("SubjectQueryConsent"),
  id,
  subject: id,
  holder: id,
  reader: z.strictObject({ party: id }),
  purpose: id,
  rules: z.array(z.string().regex(/^sha-256:[a-f0-9]{64}$/)).min(1),
  terms: consentTermsSchema,
  maxAnswers: z.number().int().positive(),
  approvalLevel: z.enum(["declared", "user-verified", "attested"]).optional(),
  validUntil: iso,
});
export const subjectQueryGrantSchema = queryGrantSchema.omit({ minimumPeople: true }).extend({
  type: z.literal("SubjectQueryGrant"),
  subject: id,
  consent: z.string(),
  protocol: z.array(subjectQueryProtocolSchema).min(1),
});
type QueryGrant = z.infer<typeof queryGrantSchema>;
export type SubjectQueryGrant = z.infer<typeof subjectQueryGrantSchema>;
export type SubjectQueryConsent = z.infer<typeof subjectQueryConsentSchema>;
type Protocol = z.infer<typeof subjectQueryProtocolSchema>;
const subjectRefusal = { ok: false, reason: "rule-not-accepted" } as const;
const registeredGrantsKey = "subject-query-grants";
const consentKey = (id: string) => `query-consent:${id}`;

export const datasetRequestSchema = z.strictObject({
  type: z.literal("DatasetQuery"),
  id,
  actor: id,
  party: id,
  representation: z.string(),
  at: iso,
  grant: z.string(),
  purpose: id,
  subject: id.optional(),
  protocol: z.json(),
});
export const datasetRowSchema = z.strictObject({
  person: id,
  labels: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
  claims: z.array(z.record(z.string(), z.json())).min(1),
});
type DatasetRequest = z.infer<typeof datasetRequestSchema>;
export type DatasetRow = z.infer<typeof datasetRowSchema>;
interface QueryState {
  grantDigest: string;
  count: number;
  requests: Record<string, string>;
  nonce: string;
}
export class LocalDatasetHolder {
  private gateRun = 0;
  readonly gate: ServiceGate;
  private readonly rows: DatasetRow[];
  constructor(
    readonly options: ServiceContext & {
      key: SigningKey;
      store: StateStore;
      dataset: string;
      rows: DatasetRow[];
      nonce?: string;
      withdrawnConsents?: ReadonlySet<string>;
    },
  ) {
    this.gate = new ServiceGate(options);
    this.rows = z.array(datasetRowSchema).parse(structuredClone(options.rows));
  }
  private requestGate(gateRun: number) {
    return new ServiceGate({
      ...this.options,
      sink: (event) =>
        this.options.sink?.(
          event.verdict === "fail" || event.outcome === "refuse"
            ? {
                ...event,
                gateRun,
                reason: subjectRefusal.reason,
                caption: "The holder refuses the query.",
              }
            : event,
        ),
    });
  }
  count(id: string) {
    const { domain } = this.options.store.load();
    return Number(
      ((domain[consentKey(id)] ?? domain[`query:${id}`]) as JsonObject | undefined)?.count ?? 0,
    );
  }

  /** Validate the consent and persist this grant for DA-16 before its bytes leave the holder. */
  async issueSubjectGrant(value: unknown): Promise<string> {
    const grant = subjectQueryGrantSchema.parse(value);
    if (grant.issuer !== this.options.identity || grant.dataset !== this.options.dataset)
      throw new Error("Subject query grant does not belong to this holder and dataset");
    const consent = await this.checkConsent(grant);
    if (!consent) throw new Error("Subject query consent is not accepted");
    const jws = await signStatement(this.options.key, TYP.subjectQueryGrant, grant);
    if (!this.live(grant, consent)) throw new Error("Subject query consent is no longer live");
    const state = this.options.store.load();
    const registered = (state.domain[registeredGrantsKey] ?? {}) as JsonObject;
    state.domain[registeredGrantsKey] = { ...registered, [digestOf(grant)]: jws };
    this.options.store.save(state);
    return jws;
  }

  private live(grant: SubjectQueryGrant, consent: SubjectQueryConsent): boolean {
    return (
      !this.options.withdrawnConsents?.has(consent.id) &&
      instantBefore(this.options.now(), grant.validUntil) &&
      instantBefore(this.options.now(), consent.validUntil)
    );
  }

  private async checkConsent(grant: SubjectQueryGrant) {
    const { payload: consent, signer } = await this.gate.verify(
      grant.consent,
      TYP.subjectQueryConsent,
      subjectQueryConsentSchema,
      "party",
    );
    const ruleDigests = [...new Set(grant.protocol.flatMap((p) => p.rules.map(digestOf)))].sort();
    let reason: ReasonCode | undefined;
    if (
      !consent ||
      signer?.subject !== grant.subject ||
      consent.subject !== grant.subject ||
      consent.holder !== grant.issuer ||
      consent.reader.party !== grant.reader.party
    )
      reason = "not-authorised";
    else if (
      consent.purpose !== grant.purpose ||
      digestOf([...consent.rules].sort()) !== digestOf(ruleDigests) ||
      !grant.protocol.every((p) => this.acceptsProtocol(p))
    )
      reason = "purpose-not-permitted";
    else if (this.options.withdrawnConsents?.has(consent.id)) reason = "status-withdrawn";
    else if (!instantAtOrBefore(grant.validUntil, consent.validUntil) || !this.live(grant, consent))
      reason = "expired";
    else if (grant.relatedQueryCap > consent.maxAnswers) reason = "limit-exceeded";
    else if (!acceptsConsentTerms(consent)) reason = "terms-not-acceptable";
    this.gate.record("subject-query-consent", {
      grant: digestOf(grant),
      consent: digestBytes(grant.consent),
      ...(consent?.approvalLevel && signer?.subject === grant.subject
        ? { approvalLevel: consent.approvalLevel }
        : {}),
      ...(reason ? { reason } : {}),
    });
    return reason ? undefined : consent;
  }

  private acceptsProtocol(protocol: Protocol): boolean {
    try {
      validateRules(protocol.rules);
    } catch {
      return false;
    }
    return (
      protocol.rules.some((rule) => rule.id === protocol.rule) &&
      protocol.rules.every(
        (rule) =>
          rule.inputsFrom.every((source) => source === this.options.identity) &&
          rule.assurances.includes("by-source"),
      )
    );
  }

  private async separatelyGranted(reader: string) {
    // Verify the stored grants against the current holder pins and withdrawal list. If an
    // issuance happened during verification, repeat against the updated registry.
    for (;;) {
      const registered = this.options.store.load().domain[registeredGrantsKey] as
        | JsonObject
        | undefined;
      const live: { grant: SubjectQueryGrant; consent: SubjectQueryConsent }[] = [];
      for (const token of Object.values(registered ?? {})) {
        if (typeof token !== "string") continue;
        const checked = await this.gate.verify(
          token,
          TYP.subjectQueryGrant,
          subjectQueryGrantSchema,
          "issuer",
        );
        const grant = checked.payload;
        if (
          !grant ||
          checked.signer?.subject !== this.options.identity ||
          grant.issuer !== this.options.identity ||
          grant.reader.party !== reader ||
          !instantBefore(this.options.now(), grant.validUntil)
        )
          continue;
        const consent = await this.checkConsent(grant);
        if (consent) live.push({ grant, consent });
      }
      const registryDigest = digestOf(registered ?? null);
      if (this.registryDigest() === registryDigest)
        return {
          registryDigest,
          excluded: new Set(
            live
              .filter(({ grant, consent }) => this.live(grant, consent))
              .map(({ grant }) => grant.subject),
          ),
        };
    }
  }
  private registryDigest() {
    return digestOf(this.options.store.load().domain[registeredGrantsKey] ?? null);
  }

  private release(
    gateRun: number,
    check: "data-terms" | "limits-approval" | "disclosure" | "evidence",
    reason?: ReasonCode,
    hideReason = false,
  ) {
    const event = {
      part: "outbound-gate" as const,
      kind: "check" as const,
      check,
      verdict: reason ? ("fail" as const) : ("pass" as const),
      reason:
        reason ??
        (
          {
            "data-terms": "terms-allow",
            "limits-approval": "within-limits",
            disclosure: "minimal-disclosure",
            evidence: "evidence-complete",
          } as const
        )[check],
      caption: reason
        ? `The holder withholds the answer: ${reason}.`
        : "The holder checks the approved answer before release.",
    };
    this.gate.record("query-release-check", event);
    this.options.sink?.({
      ...event,
      ...(reason && hideReason
        ? { reason: subjectRefusal.reason, caption: "The holder withholds the answer." }
        : {}),
      gateRun,
    });
    if (reason) {
      const decision = {
        part: "outbound-gate" as const,
        kind: "decision" as const,
        outcome: "stop" as const,
        reason,
        caption: `The holder stops: ${reason}.`,
      };
      this.gate.record("query-release-decision", decision);
      this.options.sink?.({
        ...decision,
        ...(hideReason
          ? { reason: subjectRefusal.reason, caption: "The holder refuses the query." }
          : {}),
        gateRun,
      });
      return { ok: false as const, reason };
    }
    return undefined;
  }
  async query(jws: string) {
    const gateRun = ++this.gateRun;
    const requestGate = this.requestGate(gateRun);
    const checked = await requestGate.request(
      jws,
      "awp-dataset-query+jws",
      datasetRequestSchema,
      "urn:op:dataset-query",
    );
    if (!checked.ok) return subjectRefusal;
    const r = checked.request;
    const subjectQuery = peekHeader(r.grant).typ === TYP.subjectQueryGrant;
    if (subjectQuery) {
      try {
        const result = await this.querySubject(gateRun, r, requestGate);
        return result.ok ? result : subjectRefusal;
      } catch {
        this.release(gateRun, "evidence", "prohibited", true);
        return subjectRefusal;
      }
    }
    const verified = await this.gate.verify(
      r.grant,
      "awp-query-grant+jws",
      queryGrantSchema,
      "issuer",
    );
    const grant = verified.payload;
    if (r.subject !== undefined) {
      requestGate.fail("not-authorised");
      return subjectRefusal;
    }
    if (
      !grant ||
      verified.signer?.subject !== this.options.identity ||
      !this.matchesRequest(grant, r)
    )
      return this.gate.fail("not-authorised");
    const registered = this.options.store.load().domain[registeredGrantsKey];
    const population = registered
      ? await this.separatelyGranted(grant.reader.party)
      : { registryDigest: digestOf(null), excluded: new Set<string>() };
    return this.answer(gateRun, r, grant, undefined, population);
  }

  private matchesRequest(grant: QueryGrant | SubjectQueryGrant, request: DatasetRequest): boolean {
    return (
      grant.issuer === this.options.identity &&
      grant.dataset === this.options.dataset &&
      grant.reader.actor === request.actor &&
      grant.reader.party === request.party
    );
  }

  private async querySubject(gateRun: number, request: DatasetRequest, requestGate: ServiceGate) {
    const checked = await this.gate.verify(
      request.grant,
      TYP.subjectQueryGrant,
      subjectQueryGrantSchema,
      "issuer",
    );
    const grant = checked.payload;
    if (
      !grant ||
      checked.signer?.subject !== this.options.identity ||
      !this.matchesRequest(grant, request) ||
      request.subject !== grant.subject
    )
      return requestGate.fail("not-authorised");
    const consent = await this.checkConsent(grant);
    if (!consent) return requestGate.fail("not-authorised");
    // Only the issuance path can make grants live. Otherwise a subject grant
    // first presented after a population release would bypass DA-16.
    const registered = this.options.store.load().domain[registeredGrantsKey] as
      | JsonObject
      | undefined;
    if (!Object.hasOwn(registered ?? {}, digestOf(grant)))
      return requestGate.fail("not-authorised");
    return this.answer(gateRun, request, grant, consent);
  }

  private async answer(
    gateRun: number,
    r: DatasetRequest,
    g: QueryGrant | SubjectQueryGrant,
    consent: SubjectQueryConsent | undefined,
    population?: { registryDigest: string; excluded: ReadonlySet<string> },
  ) {
    const release = (check: Parameters<LocalDatasetHolder["release"]>[1], reason?: ReasonCode) =>
      this.release(gateRun, check, reason, g.type === "SubjectQueryGrant");
    const subject = g.type === "SubjectQueryGrant" ? g.subject : this.options.dataset;
    this.gate.check("authority");
    this.gate.check("terms");
    this.gate.check("fitness");
    this.gate.decision();
    if (Date.parse(g.validUntil) <= Date.parse(this.options.now()))
      return required(release("data-terms", "expired"));
    const protocol = g.protocol.find((p) => digestOf(p) === digestOf(r.protocol));
    if (r.purpose !== g.purpose || !protocol)
      return required(release("data-terms", "purpose-not-permitted"));
    release("data-terms");
    if (!this.acceptsProtocol(protocol))
      return required(release("data-terms", "purpose-not-permitted"));
    // Count ALL approved queries against this grant, independent of request IDs and cohorts.
    // No await from load through save. A crash after this save consumes the query safely.
    const state = this.options.store.load(),
      key = `query:${g.id}`;
    const prior = state.domain[key] as unknown as QueryState | undefined;
    const consentDigest = consent && digestOf(consent);
    const consentCount = consent
      ? (state.domain[consentKey(consent.id)] as { digest: string; count: number } | undefined)
      : undefined;
    if (consent && g.type === "SubjectQueryGrant") {
      if (!this.live(g, consent))
        return required(
          release(
            "data-terms",
            this.options.withdrawnConsents?.has(consent.id) ? "status-withdrawn" : "expired",
          ),
        );
      if (consentCount && consentCount.digest !== consentDigest)
        return required(release("data-terms", "purpose-not-permitted"));
      if ((consentCount?.count ?? 0) >= consent.maxAnswers)
        return required(release("limits-approval", "limit-exceeded"));
    }
    if (prior && prior.grantDigest !== digestOf(g))
      return required(release("data-terms", "purpose-not-permitted"));
    const stored: QueryState = structuredClone(
      prior ?? {
        grantDigest: digestOf(g),
        count: 0,
        requests: {},
        nonce: this.options.nonce ?? randomUUID(),
      },
    );
    if (stored.count >= g.relatedQueryCap)
      return required(release("limits-approval", "limit-exceeded"));
    if (Object.hasOwn(stored.requests, r.id))
      return required(release("limits-approval", "limit-exceeded"));
    stored.count++;
    stored.requests[r.id] = digestOf(r);
    state.domain[key] = stored as unknown as Json;
    if (consent && consentDigest && g.type === "SubjectQueryGrant") {
      state.domain[consentKey(consent.id)] = {
        digest: consentDigest,
        count: (consentCount?.count ?? 0) + 1,
      };
    }
    this.options.store.save(state);
    this.gate.record("query-counted", { grant: g.id, count: stored.count, request: digestOf(r) });
    release("limits-approval");
    const cohort =
      g.type === "QueryGrant" ? (protocol as z.infer<typeof protocolSchema>).cohort : undefined;
    const selected = cohort
      ? this.rows.filter((row) => row.labels[cohort.field] === cohort.equals)
      : this.rows.filter((row) => row.person === subject);
    const reachable: typeof protocol.rules = [];
    const visit = (id: string) => {
      const rule = protocol.rules.find((r) => r.id === id || r.output === id);
      if (!rule || reachable.includes(rule)) return;
      reachable.push(rule);
      ruleInputs(rule).forEach(visit);
    };
    visit(protocol.rule);
    const leaves = reachable.flatMap((rule) =>
      ruleInputs(rule)
        .filter(
          (kind) =>
            !("completeness" in rule.params && kind === rule.params.completeness) &&
            !protocol.rules.some((r) => r.output === kind || r.id === kind),
        )
        .map((kind) => ({ kind, rule })),
    );
    const covering = leaves.map(
      ({ kind, rule }) =>
        new Set(
          selected
            .filter((row) =>
              row.claims.some((c) => {
                if (c.claimType !== kind) return false;
                if ("period" in rule.params && rule.params.period) {
                  const date = Date.parse(String(c.date ?? c.month ?? c.asOf ?? "")),
                    start = Date.parse(rule.params.period.start),
                    end =
                      Date.parse(rule.params.period.end) +
                      (/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(rule.params.period.end)
                        ? 86_399_999
                        : 0);
                  return date >= start && date <= end;
                }
                return true;
              }),
            )
            .map((row) => row.person),
        ),
    );
    if (
      !covering.length ||
      (g.type === "SubjectQueryGrant"
        ? selected.some((row) => row.person !== subject) ||
          covering.some((people) => people.size !== 1 || !people.has(subject))
        : covering.some(
            (people) =>
              [...people].filter((person) => !population?.excluded.has(person)).length <
              g.minimumPeople,
          ))
    )
      return required(release("disclosure", "prohibited"));
    release("disclosure");
    const memory = new GateMemory(),
      task = `urn:query:${digestOf(r).slice(8)}`,
      at = this.options.now();
    const permissions = [
      {
        type: "permission",
        action: "use",
        constraints: [{ leftOperand: "purpose", operator: "eq", rightOperand: g.purpose }],
      },
      {
        type: "permission",
        action: "distribute",
        constraints: [
          { leftOperand: "purpose", operator: "eq", rightOperand: g.purpose },
          { leftOperand: "recipient", operator: "eq", rightOperand: g.reader.party },
        ],
      },
    ];
    const inputTerms = { policy: { id: `urn:query-terms:${digestOf(g).slice(8)}`, permissions } };
    const enter = (statement: JsonObject) => {
      const item: ContextItem = {
        id: String(statement.id),
        digest: digestOf(statement),
        kind: "statement",
        source: this.options.identity,
        subject,
        claimType: String(statement.claimType),
        label: String(statement.claimType),
        method: "recorded-by-authority",
        asOf: String(statement.asOf),
        terms: inputTerms as unknown as ContextItem["terms"],
        admittedPurpose: g.purpose,
        accepted: true,
        statement,
      };
      memory.enter(task, item);
      memory.facts.set(item.id, item);
    };
    const outputKinds = new Set(protocol.rules.map((rule) => rule.output));
    const kinds = new Set(
      protocol.rules
        .flatMap(ruleInputs)
        .filter(
          (kind) => !outputKinds.has(kind) && !protocol.rules.some((rule) => rule.id === kind),
        ),
    );
    let n = 0;
    for (const row of selected)
      for (const claim of row.claims)
        if (typeof claim.claimType === "string" && kinds.has(claim.claimType))
          enter({
            ...claim,
            id: `urn:private-input:${++n}`,
            issuer: this.options.identity,
            subject,
            method: "recorded-by-authority",
            asOf:
              g.type === "SubjectQueryGrant" && typeof claim.asOf === "string" ? claim.asOf : at,
            terms: inputTerms as unknown as JsonObject,
          });
    for (const rule of protocol.rules)
      if ("completeness" in rule.params)
        enter({
          id: `urn:private-completeness:${++n}`,
          issuer: this.options.identity,
          subject,
          claimType: rule.params.completeness,
          complete: true,
          forClaim: rule.params.input,
          period: rule.params.period,
          method: "recorded-by-authority",
          asOf: at,
          terms: inputTerms as unknown as JsonObject,
        });
    const evaluated = evaluateRule({
      rules: protocol.rules,
      rule: protocol.rule,
      memory,
      task,
      subject,
      deriver: this.options.identity,
      at,
      purpose: g.purpose,
      assurance: "by-source",
    });
    if (!evaluated.ok) return required(release("evidence", evaluated.reason));
    // One source-private snapshot commitment, never per-person rows or identifiers.
    const statement = evaluated.statement,
      derivation = statement.derivation as JsonObject;
    statement.id = `urn:query-answer:${digestOf({
      grant: stored.grantDigest,
      request: digestOf(r),
      nonce: stored.nonce,
      query: stored.count,
    }).slice(8)}`;
    derivation.inputs = [...new Set(leaves.map((l) => l.kind))].map((kind) => ({
      id: `urn:dataset-snapshot:${digestOf({ dataset: g.dataset, kind, nonce: stored.nonce }).slice(8)}`,
      digest: digestOf({ rows: selected, kind, nonce: stored.nonce }),
      issuer: this.options.identity,
      claimType: kind,
      method: "recorded-by-authority",
      asOf: g.type === "SubjectQueryGrant" ? (statement.asOf ?? at) : at,
      period: null,
      currency: null,
      validUntil: null,
    }));
    derivation.chain = [];
    derivation.basis = (derivation.inputs as JsonObject[]).map(() => "recorded-by-authority");
    derivation.queryGrant = digestOf(g);
    derivation.query = stored.count;
    if (g.type === "SubjectQueryGrant") derivation.subjectConsent = digestBytes(g.consent);
    statement.terms = (consent?.terms ?? inputTerms) as unknown as JsonObject;
    release("evidence");
    const answer = await signStatement(this.options.key, TYP.statement, statement);
    if (g.type === "SubjectQueryGrant" && consent && !this.live(g, consent))
      return required(
        release(
          "data-terms",
          this.options.withdrawnConsents?.has(consent.id) ? "status-withdrawn" : "expired",
        ),
      );
    if (population && this.registryDigest() !== population.registryDigest)
      return required(release("disclosure", "prohibited"));
    const decision = {
      part: "outbound-gate" as const,
      kind: "decision" as const,
      outcome: "go" as const,
      reason: "evidence-complete" as const,
      caption: "The holder releases only the signed derived answer after saving its counter.",
    };
    this.gate.record("query-answer", { grant: g.id, answerDigest: digestOf(statement) });
    this.options.sink?.({ ...decision, gateRun });
    return { ok: true as const, jws: answer };
  }
}

function acceptsConsentTerms(consent: SubjectQueryConsent): boolean {
  const { terms, purpose, reader } = consent;
  const assignee = terms.policy.assignee;
  return (
    (!assignee || assignee === reader.party) &&
    !unsupportedTerms(terms as ItemTerms) &&
    acceptsOfferedTerms(terms as ItemTerms, [purpose]) &&
    (terms.policy.permissions ?? []).every(
      (rule) =>
        (!rule.assignee || rule.assignee === reader.party) &&
        (rule.action === "use" ||
          rule.action === "read" ||
          (rule.action === "distribute" &&
            rule.constraints?.some((constraint) => {
              const values = Array.isArray(constraint.rightOperand)
                ? constraint.rightOperand
                : [constraint.rightOperand];
              return (
                constraint.leftOperand === "recipient" &&
                (constraint.operator === "eq"
                  ? constraint.rightOperand === reader.party
                  : constraint.operator === "isAnyOf" &&
                    values.length > 0 &&
                    values.every((value) => value === reader.party))
              );
            }))),
    )
  );
}

function required<T>(value: T | undefined | null): T {
  if (value === undefined || value === null)
    throw new Error("required capability value is missing");
  return value;
}
