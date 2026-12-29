// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
/** Common admission for separately keyed local capability services. No core chooses verdicts. */
import type { z } from "zod";
import { DEFAULT_LIMITS } from "../core/limits.js";
import type { Json, ReasonCode } from "../core/types.js";
import type { EvidenceLedger } from "../store/ledger.js";
import type { Configuration } from "../suites/registry.js";
import type { TraceEventInput } from "../trace/types.js";
import { representationSchema, TYP, verifyStatement } from "./statements.js";
import type { TrustStore } from "./trust.js";

export interface ServiceContext {
  configuration?: Configuration;
  identity: string;
  trust: TrustStore;
  ledger: EvidenceLedger;
  now: () => string;
  sink?: (event: TraceEventInput) => void;
}
/** Runs already used on a ledger, so two services that share one never share a run. */
const usedRuns = new WeakMap<EvidenceLedger, number>();
export function nextServiceRun(ledger: EvidenceLedger) {
  const run =
    (usedRuns.get(ledger) ?? ledger.head?.().seq ?? ledger.entries().at(-1)?.seq ?? 0) + 1;
  usedRuns.set(ledger, run);
  return run;
}

/** One gate judges one request: every verdict and the decision carry the same run (CORE-C-1). */
export class ServiceGate {
  constructor(
    readonly context: ServiceContext,
    private run?: number,
  ) {}
  /** Taken with the first verdict. A gate that only verifies and records uses no run. */
  private get gateRun() {
    this.run ??= nextServiceRun(this.context.ledger);
    return this.run;
  }
  check(check: "integrity" | "source" | "authority" | "terms" | "fitness", reason?: ReasonCode) {
    const success = {
      integrity: "intact",
      source: "source-accepted",
      authority: "authority-valid",
      terms: "terms-acceptable",
      fitness: "fit-for-use",
    } as const;
    const event: TraceEventInput = {
      part: "inbound-gate",
      kind: "check",
      gateRun: this.gateRun,
      check,
      verdict: reason ? "fail" : "pass",
      reason: reason ?? success[check],
      caption: `The service checks ${check}${reason ? `: ${reason}` : "."}`,
    };
    this.context.ledger.append({ type: "service-check", ...event }, this.context.now());
    this.context.sink?.(event);
  }
  decision(reason?: ReasonCode) {
    const event: TraceEventInput = {
      part: "inbound-gate",
      kind: "decision",
      gateRun: this.gateRun,
      outcome: reason ? "refuse" : "admit",
      reason: reason ?? "authority-valid",
      caption: reason
        ? `The service refuses: ${reason}.`
        : "The service admits the signed request.",
    };
    this.context.ledger.append({ type: "service-decision", ...event }, this.context.now());
    this.context.sink?.(event);
  }
  fail(
    reason: ReasonCode,
    check: "integrity" | "source" | "authority" | "terms" | "fitness" = "authority",
  ) {
    this.check(check, reason);
    this.decision(reason);
    return { ok: false as const, reason };
  }
  async verify<T>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    role: "actor" | "party" | "issuer",
  ) {
    let checked = await verifyStatement(jws, {
      trust: this.context.trust,
      typ,
      schema,
      role,
      limits: DEFAULT_LIMITS,
      at: this.context.now(),
      verifier: this.context.identity,
    });
    if (role === "issuer" && checked.verification.outcome === "unknown-key")
      checked = await verifyStatement(jws, {
        trust: this.context.trust,
        typ,
        schema,
        role: "party",
        limits: DEFAULT_LIMITS,
        at: this.context.now(),
        verifier: this.context.identity,
      });
    this.context.ledger.append(checked.verification, this.context.now());
    return checked;
  }
  /**
   * Judges a request and gives its verdicts. A refusal has already recorded its decision. An
   * accepted request leaves authority, terms, fitness and the decision to the caller.
   */
  async request<T extends { actor: string; party: string; at: string; representation: string }>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    operation: string,
  ) {
    const read = await this.read(jws, typ, schema, operation);
    if (read.passed.includes("integrity")) this.check("integrity");
    if (read.passed.includes("source")) this.check("source");
    return read.ok
      ? { ok: true as const, request: read.request }
      : this.fail(read.reason, read.check);
  }
  /**
   * Reads a request that was judged when it arrived, such as a stored acceptance. It is evidence
   * for the request being judged now, so it gets no verdicts or decision of its own.
   */
  async stored<T extends { actor: string; party: string; at: string; representation: string }>(
    jws: string,
    typ: string,
    schema: z.ZodType<T>,
    operation: string,
  ) {
    return this.read(jws, typ, schema, operation, true);
  }
  private async read<
    T extends { actor: string; party: string; at: string; representation: string },
  >(jws: string, typ: string, schema: z.ZodType<T>, operation: string, historical = false) {
    const passed: ("integrity" | "source")[] = [];
    const fail = (
      reason: ReasonCode,
      check: "integrity" | "authority" | "fitness" = "authority",
    ) => ({ ok: false as const, reason, check, passed });
    const checked = await this.verify(jws, typ, schema, "actor");
    const r = checked.payload;
    if (!r || checked.signer?.subject !== r.actor || checked.signer.party !== r.party)
      return fail("bad-signature", "integrity");
    passed.push("integrity");
    if (historical && Date.parse(r.at) > Date.parse(this.context.now()))
      return fail("not-yet-valid", "fitness");
    if (!historical && Math.abs(Date.parse(this.context.now()) - Date.parse(r.at)) > 60_000)
      return fail("expired", "fitness");
    passed.push("source");
    const rep = await this.verify(
      r.representation,
      TYP.representation,
      representationSchema,
      "party",
    );
    const p = rep.payload;
    if (
      !p ||
      rep.signer?.subject !== r.party ||
      p.party !== r.party ||
      p.actor !== r.actor ||
      p.actorKid !== checked.signer.kid
    )
      return fail("representation-invalid");
    if (
      Date.parse(p.validFrom) > Date.parse(historical ? r.at : this.context.now()) ||
      Date.parse(p.validUntil) <= Date.parse(historical ? r.at : this.context.now())
    )
      return fail("representation-expired");
    if (!p.operations.includes(operation)) return fail("representation-out-of-scope");
    return { ok: true as const, request: r, passed };
  }
  record(type: string, value: Record<string, unknown>) {
    this.context.ledger.append(
      { type, ...value } as { type: string; [key: string]: Json },
      this.context.now(),
    );
  }
}
