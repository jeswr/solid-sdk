// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-14)
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-28)
// AUTHORED-BY Claude Opus 5.5 (Brief 60-28c)
/** One party's durable state machine. Network scheduling belongs to the binding.
 * No method runs another party's protocol function. All receive calls must follow
 * that party's ordinary inbound gate (the operation handler supplies its peer).
 */
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import {
  BoundsError,
  JOINT_ATTESTATION_MAX_BYTES,
  jointLimits,
  parseBoundedJson,
} from "../core/limits.js";
import type { Json, JsonObject } from "../core/types.js";
import type { FixedJointSession, JointOutcome, JointProtocol } from "../derive/verifiers.js";
import type { AgentRuntime } from "../runtime/agent.js";
import type { HandlerContext } from "../runtime/operations.js";
import type { StateStore } from "../store/state.js";
import { buildAttestation, jointInputKinds, jointQuestionSchema } from "./joint-attestation.js";

export const JOINT_OPERATIONS = ["open", "contribute", "partial", "outcome"].map(
  (s) => `urn:op:joint:${s}`,
);
const object = z.record(z.string(), z.json());
const attestation = z.string().max(JOINT_ATTESTATION_MAX_BYTES);
const outcomeSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("release"),
    count: z.number().optional(),
    sum: z.number().optional(),
    evidence: object,
  }),
  z.strictObject({ type: z.literal("threshold-verdict"), verdict: z.boolean(), evidence: object }),
  z.strictObject({ type: z.literal("below-minimum-group"), evidence: object }),
  z.strictObject({ type: z.literal("too-few-contributors"), evidence: object }),
]);
const jointOpeningSchema = z.strictObject({
  sessionId: z.string(),
  session: object,
  ruleDigest: z.string(),
  question: jointQuestionSchema,
});
export const jointOutcomePayloadSchema = z.strictObject({
  sessionId: z.string(),
  outcome: outcomeSchema,
  contributions: z.array(object),
  attestations: z.array(attestation),
});
export const jointPayloadSchema = z.union([
  jointOpeningSchema,
  z.strictObject({
    sessionId: z.string(),
    contribution: object,
    share: object,
    attestation: attestation.optional(),
  }),
  z.strictObject({ sessionId: z.string(), partial: object }),
  jointOutcomePayloadSchema,
]);
interface JointState {
  fixedDigest: string;
  opened: boolean;
  contributions: Record<string, JsonObject>;
  shares: Record<string, JsonObject>;
  attestations: Record<string, string>;
  partials: Record<string, JsonObject>;
  own?: JsonObject;
  localPartial?: JsonObject;
  outcome?: JointOutcome;
}
const inFlight = new WeakMap<StateStore, Set<string>>();
export class JointParty {
  private claim(key: string): (() => void) | undefined {
    const seen = inFlight.get(this.options.store) ?? new Set<string>();
    inFlight.set(this.options.store, seen);
    if (seen.has(key)) return undefined;
    seen.add(key);
    return () => seen.delete(key);
  }
  constructor(
    readonly options: {
      party: string;
      requester: string;
      protocol: JointProtocol;
      secretKeys: JsonObject;
      fixed: FixedJointSession;
      runtime: () => AgentRuntime;
      store: StateStore;
      inputs: readonly string[];
      purpose: string;
      recipient: string;
    },
  ) {}
  private load(): JointState {
    const fixedDigest = digestOf(this.options.fixed);
    const state = structuredClone(
      (this.options.store.load().domain.joint ?? {
        fixedDigest,
        opened: this.options.party === this.options.requester,
        contributions: {},
        shares: {},
        attestations: {},
        partials: {},
      }) as unknown as JointState,
    );
    if (state.fixedDigest !== fixedDigest) throw new Error("replay-conflict");
    return state;
  }
  private save(value: JointState) {
    const state = this.options.store.load();
    state.domain.joint = value as unknown as Json;
    this.options.store.save(state);
  }
  async receive(ctx: HandlerContext, operation: string, message: JsonObject) {
    const state = this.load(),
      fixed = this.options.fixed;
    if (message.sessionId !== fixed.session.sessionId || !ctx.peer.party)
      throw new Error("joint session or sender missing");
    const kind = operation.slice(operation.lastIndexOf(":") + 1) as
      | "open"
      | "contribute"
      | "partial"
      | "outcome";
    parseBoundedJson(
      JSON.stringify(message),
      jointLimits(kind, (fixed.session.roster as JsonObject[]).length),
    );
    const release = this.claim(`${message.sessionId}:${operation}:${ctx.peer.party}`);
    if (!release) return { ok: false, reason: "replay-conflict" };
    try {
      if (operation === "urn:op:joint:open") {
        if (state.opened) return { ok: false, reason: "replay-conflict" };
        const reject = (failedTest: string) => {
          ctx.record({
            type: "joint-message",
            operation,
            sender: ctx.peer.party,
            session: fixed.session.sessionId,
            reason: "rule-not-accepted",
            failedTest,
          });
          return { ok: false, reason: "rule-not-accepted" };
        };
        const failure = this.openingFailure(ctx.peer.party, message);
        if (failure) return reject(failure);
        if (fixed.session.wire) {
          const { ruleDigest, wire, ...params } = message.session as JsonObject;
          const computed = await this.options.protocol.newSession(
            params as unknown as import("../derive/verifiers.js").SessionParams,
          );
          if (
            computed.ruleDigest !== ruleDigest ||
            digestOf(computed.session) !== digestOf(fixed.session)
          )
            return reject("session");
          void wire;
        }
        // The native session check can await while other invocations use the store.
        Object.assign(state, this.load());
        state.opened = true;
      } else {
        if (!state.opened) throw new Error("joint session was not opened");
        if (operation === "urn:op:joint:contribute") {
          const c = message.contribution as JsonObject;
          if (!c || c.party !== ctx.peer.party)
            throw new Error("joint contributor differs from authenticated sender");
          if (state.contributions[ctx.peer.party]) return { ok: false, reason: "replay-conflict" };
          const member = (fixed.session.roster as JsonObject[]).find(
            (p) => p.party === ctx.peer.party,
          );
          const token = message.attestation;
          if (typeof token === "string" && token.length > JOINT_ATTESTATION_MAX_BYTES)
            throw new BoundsError(
              "too-large",
              "joint input attestation exceeds its size allowance",
            );
          if (
            !member ||
            (member.computeOnly === true ? token !== undefined : typeof token !== "string")
          )
            return { ok: false, reason: "derivation-not-verified" };
          if (typeof token === "string") state.attestations[ctx.peer.party] = token;
          state.contributions[ctx.peer.party] = c;
          if (message.share) state.shares[ctx.peer.party] = message.share as JsonObject;
        } else if (operation === "urn:op:joint:partial") {
          const p = message.partial as JsonObject;
          if (!p || p.party !== ctx.peer.party)
            throw new Error("joint partial differs from authenticated sender");
          if (fixed.session.wire) {
            const roster = fixed.session.roster as JsonObject[],
              index = roster.findIndex((p) => p.party === this.options.party);
            if (index < 0 || (p.message as JsonObject)?.recipient !== index)
              return { ok: false, reason: "source-not-accepted" };
          }
          if (
            state.partials[ctx.peer.party] &&
            digestOf(state.partials[ctx.peer.party]) !== digestOf(p)
          )
            throw new Error("conflicting partial");
          state.partials[ctx.peer.party] = p;
        } else if (operation === "urn:op:joint:outcome") {
          if (state.outcome) return { ok: false, reason: "replay-conflict" };
          const contributions = message.contributions as JsonObject[];
          const checked = await this.options.protocol.verifyOutcome({
            session: fixed.session,
            outcome: message.outcome as unknown as JointOutcome,
            contributions,
          });
          const attestations = checked.ok
            ? await this.options
                .runtime()
                .verifyInputAttestations(fixed, contributions, message.attestations, ctx.peer.party)
            : undefined;
          if (!checked.ok || !attestations?.ok) {
            this.release("joint outcome", {
              evidenceOk: false,
              partyAtFault: checked.ok
                ? attestations?.ok === false
                  ? attestations.partyAtFault
                  : undefined
                : checked.partyAtFault,
              record: checked.ok
                ? { reason: "derivation-not-verified" }
                : {
                    reason: checked.reason,
                    check: checked.check ?? "unknown",
                    index: checked.index ?? null,
                  },
            });
            return { ok: false, reason: "derivation-not-verified" };
          }
          Object.assign(state, this.load());
          if (state.outcome) return { ok: false, reason: "replay-conflict" };
          state.outcome = message.outcome as unknown as JointOutcome;
        }
      }
      this.save(state);
      ctx.record({
        type: "joint-message",
        operation,
        sender: ctx.peer.party,
        session: fixed.session.sessionId,
        ...(operation === "urn:op:joint:partial"
          ? { recipient: this.options.party, digest: digestOf(message) }
          : { evidence: message }),
      });
      return { ok: true };
    } finally {
      release();
    }
  }
  openingFailure(sender: string, payload: unknown): string | undefined {
    const { fixed } = this.options;
    if (sender !== this.options.requester) return "requester";
    const parsed = jointOpeningSchema.safeParse(payload);
    if (!parsed.success) return "question";
    const { session, sessionId, ruleDigest, question } = parsed.data;
    if (
      sessionId !== fixed.session.sessionId ||
      ruleDigest !== fixed.ruleDigest ||
      digestOf(session) !== digestOf(fixed.session)
    )
      return "session";
    const entry = this.options.runtime().acceptedJointPolicy(fixed);
    if (question.rule !== fixed.rule) return "rule";
    if (question.purpose !== fixed.purpose) return "purpose";
    if (!entry) return "acceptedJoint";
    if (!(entry.receivers ?? [this.options.requester]).includes(question.receiver))
      return "receiver";
    if (question.item !== entry.item) return "item";
    if (question.subject !== fixed.question.subject) return "subject";
    if (digestOf(question) !== digestOf(fixed.question)) return "question";
    if (Number(fixed.session.minimumContributors) < entry.minimumContributors)
      return "minimumContributors";
    if (this.slot()?.computeOnly !== true) {
      const facts = this.inputFacts();
      const kinds = Object.values(jointInputKinds(entry));
      if (facts.length !== this.options.inputs.length || !facts.length) return "inputs";
      const failed = this.options.runtime().jointInputFailure(facts, question);
      if (failed) return failed;
      if (
        facts.some(
          (fact) =>
            Number((fact.terms as JsonObject | undefined)?.minimumGroup ?? 0) >
            Number(fixed.session.minimumGroup),
        )
      )
        return "minimumGroup";
      if (
        !facts.every(
          (fact) => fact.issuer === this.options.party && kinds.includes(String(fact.claimType)),
        )
      )
        return "inputs";
    }
    return undefined;
  }

  private slot() {
    return (this.options.fixed.session.roster as JsonObject[]).find(
      (member) => member.party === this.options.party,
    );
  }

  private inputFacts() {
    return this.options
      .runtime()
      .admittedStatements()
      .filter((fact) => this.options.inputs.includes(String(fact.id)));
  }

  private async verifyInputs(state: JointState, way: "joint partial" | "joint outcome") {
    const attestations = Object.values(state.attestations);
    // Each token is kept under the party that sent it, and a failure is blamed on that sender.
    const checked = await this.options
      .runtime()
      .queueInputAttestations(
        this.options.fixed,
        Object.values(state.contributions),
        attestations,
        Object.keys(state.attestations),
      );
    // The principal can stop the agent while the attestations are checked.
    const stopped = this.stopped;
    if (stopped) return stopped;
    if (checked.ok) return { ok: true as const, attestations };
    this.release(way, {
      evidenceOk: false,
      partyAtFault: checked.partyAtFault,
      record: { reason: "derivation-not-verified", check: checked.detail },
    });
    return { ok: false as const, reason: "derivation-not-verified" };
  }

  private release(
    way: "joint contribution" | "joint partial" | "joint outcome",
    extra: {
      evidenceOk?: boolean;
      partyAtFault?: string;
      suppressed?: boolean;
      record?: JsonObject;
    } = {},
    contributionSession?: FixedJointSession,
  ) {
    return this.options.runtime().derivationRelease(
      {
        subject: this.options.fixed.question.subject,
        purpose: this.options.fixed.question.purpose,
        recipient: this.options.fixed.question.receiver,
        minimumGroup: Number(this.options.fixed.session.minimumGroup),
        inputs: this.options.inputs,
        way,
        ...extra,
      },
      contributionSession,
    );
  }
  /** A stopped agent makes nothing, saves nothing and gives nothing back (CORE-OUT-10). */
  private get stopped() {
    return this.options.runtime().derivationStopped(this.options.fixed.question.subject)
      ? { ok: false as const, reason: "stopped-by-principal" }
      : undefined;
  }
  async contribute() {
    const release = this.claim("own-contribution");
    if (!release) return { ok: false as const, reason: "replay-conflict" };
    try {
      const refused = this.stopped;
      if (refused) return refused;
      const s = this.load();
      if (!s.opened) throw new Error("joint session was not opened");
      if (s.own) return { ok: false as const, reason: "replay-conflict" };
      const { fixed } = this.options;
      const runtime = this.options.runtime();
      const entry = runtime.acceptedJointPolicy(fixed);
      const computeOnly = this.slot()?.computeOnly === true;
      const facts = computeOnly ? [] : this.inputFacts();
      const inputKinds = new Set(facts.map((fact) => fact.claimType));
      if (
        !entry ||
        !this.slot() ||
        !(entry.receivers ?? [this.options.requester]).includes(fixed.question.receiver) ||
        (!computeOnly &&
          (facts.length !== this.options.inputs.length ||
            facts.length !== 2 ||
            inputKinds.size !== 2 ||
            facts.some((fact) => fact.issuer !== this.options.party) ||
            new Set(facts.map((fact) => fact.currency ?? null)).size > 1))
      )
        throw new Error("joint inputs are unavailable or invalid");
      if (!computeOnly && runtime.jointInputFailure(facts, fixed.question)) {
        this.release("joint contribution", {}, fixed);
        throw new Error("joint inputs are unavailable or invalid");
      }
      // Only a completeness statement fit under the profile and the question is referenced.
      const completeness =
        entry.completeness && !computeOnly
          ? runtime.jointCompleteness(fixed, entry.completeness)
          : undefined;
      const kinds = jointInputKinds(entry);
      const count = computeOnly ? 0 : facts.find((f) => f.claimType === kinds.count)?.value;
      const sum = computeOnly ? 0 : facts.find((f) => f.claimType === kinds.sum)?.value;
      if (
        typeof count !== "number" ||
        typeof sum !== "number" ||
        !Number.isSafeInteger(count) ||
        !Number.isSafeInteger(sum) ||
        count < 0 ||
        sum < 0
      )
        throw new Error("joint inputs are unavailable or invalid");
      if (!this.release("joint contribution", {}, this.options.fixed))
        return { ok: false as const, reason: "prohibited" };
      const result = await this.options.protocol.contribute({
        session: this.options.fixed.session,
        party: this.options.party,
        secretKeys: this.options.secretKeys,
        count,
        sum,
      });
      let token: string | undefined;
      if (!computeOnly) {
        const statement = buildAttestation(
          facts,
          fixed,
          result.contribution,
          completeness,
          runtime.jointMethodOrder(fixed),
        );
        if (!statement) throw new Error("joint inputs are unavailable or invalid");
        try {
          token = await runtime.signJointInputAttestation(statement);
        } catch (error) {
          const stopped = this.stopped;
          if (stopped) return stopped;
          throw error;
        }
        if (token.length > JOINT_ATTESTATION_MAX_BYTES)
          throw new BoundsError("too-large", "joint input attestation exceeds its size allowance");
      }
      const stopped = this.stopped;
      if (stopped) return stopped;
      const updated = this.load();
      updated.contributions[this.options.party] = result.contribution;
      if (token) updated.attestations[this.options.party] = token;
      updated.own = result as unknown as JsonObject;
      this.save(updated);
      const { local, auditOpening, ...publicResult } = result;
      void local;
      void auditOpening;
      return { ok: true as const, ...publicResult, ...(token ? { attestation: token } : {}) };
    } finally {
      release();
    }
  }
  async partial() {
    const release = this.claim("own-partial");
    if (!release) return { ok: false as const, reason: "replay-conflict" };
    try {
      const refused = this.stopped;
      if (refused) return refused;
      const s = this.load();
      if (!s.opened) throw new Error("joint session was not opened");
      if (s.partials[this.options.party])
        return { ok: true as const, partial: s.partials[this.options.party] as JsonObject };
      const inputs = await this.verifyInputs(s, "joint partial");
      if (!inputs.ok) return inputs;
      const result = await this.options.protocol.receiveAndPartial({
        session: this.options.fixed.session,
        party: this.options.party,
        secretKeys: this.options.secretKeys,
        contributions: Object.values(s.contributions),
        shares: Object.values(s.shares),
        local: s.own?.local as JsonObject | undefined,
      });
      const stopped = this.stopped;
      if (stopped) return stopped;
      if (
        !this.release("joint partial", {
          evidenceOk: result.ok,
          ...(!result.ok ? { partyAtFault: result.partyAtFault } : {}),
          record: {
            contributions: Object.values(s.contributions),
            ...(!result.ok
              ? {
                  reason: result.reason,
                  check: result.check ?? "unknown",
                  index: result.index ?? null,
                }
              : {}),
          },
        })
      )
        return { ok: false as const, reason: "derivation-not-verified" };
      if (result.ok) {
        const updated = this.load();
        updated.partials[this.options.party] = result.partial;
        updated.localPartial = result.local;
        this.save(updated);
      }
      return result.ok ? { ok: true as const, partial: result.partial } : result;
    } finally {
      release();
    }
  }
  async finish() {
    const release = this.claim("own-outcome");
    if (!release) return { ok: false as const, reason: "replay-conflict" };
    try {
      const refused = this.stopped;
      if (refused) return refused;
      const s = this.load();
      if (!s.opened) throw new Error("joint session was not opened");
      if (s.outcome) return { ok: false as const, reason: "replay-conflict" };
      const inputs = await this.verifyInputs(s, "joint outcome");
      if (!inputs.ok) return inputs;
      const { attestations } = inputs;
      const contributions = Object.values(s.contributions);
      let outcome: JointOutcome;
      try {
        outcome = await this.options.protocol.finish({
          session: this.options.fixed.session,
          contributions,
          partials: Object.values(s.partials),
          party: this.options.party,
          secretKeys: this.options.secretKeys,
          local: s.localPartial,
        });
      } catch (error) {
        const stopped = this.stopped;
        if (stopped) return stopped;
        const failure = error as { reason?: unknown; check?: unknown; index?: unknown };
        const index = typeof failure.index === "number" ? failure.index : null;
        this.release("joint outcome", {
          evidenceOk: false,
          ...(index === null
            ? {}
            : {
                partyAtFault: String(
                  (this.options.fixed.session.roster as JsonObject[])[index]?.party ?? "unknown",
                ),
              }),
          record: {
            reason: typeof failure.reason === "string" ? failure.reason : "derivation-not-verified",
            check: typeof failure.check === "string" ? failure.check : "verifier-failed",
            index,
          },
        });
        return { ok: false as const, reason: "derivation-not-verified" };
      }
      const checked = await this.options.protocol.verifyOutcome({
        session: this.options.fixed.session,
        outcome,
        contributions,
      });
      const stopped = this.stopped;
      if (stopped) return stopped;
      if (!checked.ok) {
        this.release("joint outcome", {
          evidenceOk: false,
          partyAtFault: checked.partyAtFault,
          record: {
            contributions,
            reason: checked.reason,
            check: checked.check ?? "unknown",
            index: checked.index ?? null,
          },
        });
        return { ok: false as const, reason: "derivation-not-verified" };
      }
      const suppressed = ["below-minimum-group", "too-few-contributors"].includes(outcome.type);
      const released = this.release("joint outcome", {
        suppressed,
        record: { contributions, attestations, outcome: outcome as unknown as JsonObject },
      });
      const updated = this.load();
      updated.outcome = outcome;
      this.save(updated);
      return {
        ok: released,
        outcome,
        contributions,
        attestations,
        ...(suppressed ? { reason: "prohibited" } : {}),
      };
    } finally {
      release();
    }
  }
}
