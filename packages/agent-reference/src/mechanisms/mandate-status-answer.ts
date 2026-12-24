// AUTHORED-BY Claude Opus 5.6
/**
 * The status answer of `mandate-signed` 0.2 (AU-7, AU-7a): a statement the principal signs
 * with the key that signed the mandate. It names the mandate by digest, says whether it is
 * withdrawn, and states when it was made and when it expires. The mandate names the place
 * the answer is fetched from. Anything short of a fresh, verified answer decides nothing.
 */
import { z } from "zod";
import { digestOf } from "../core/canonical.js";
import type { PilotLimits } from "../core/limits.js";
import { id, instantAtOrBefore, instantBefore, iso } from "../core/schema.js";
import type { Iri } from "../core/types.js";
import type { SigningKey } from "./jws.js";
import { mandateSchema, mandateWindowFailure, type OwnerMandate } from "./mandate.js";
import type { MandateStatusFailure } from "./mandate-status.js";
import type { DocumentResolver } from "./organizations.js";
import { signStatement, TYP, verifyStatement } from "./statements.js";
import type { TrustStore } from "./trust.js";

export const MANDATE_STATUS_TYP = "awp-mandate-status+jws";

/**
 * The messages that commit someone, ask for work or hand something over. The specification
 * does not define "lasting effect"; these are the kinds the outbound mandate check covers.
 */
export const LASTING_KINDS: ReadonlySet<string> = new Set([
  "propose",
  "accept",
  "invoke",
  "deliver",
]);

/** What a trace cites when a verdict rests on a status answer. */
export const MANDATE_STATUS_RULE = {
  id: "AU-7a",
  text: "Before an action with lasting effect, the principal's signed answer about the mandate must have been made since the message arrived, or since the action was proposed or resumed, and must not have expired.",
};

export const mandateStatusAnswerSchema = z.strictObject({
  type: z.literal("MandateStatusAnswer"),
  issuer: id,
  /** Digest of the mandate, as the ledger and the representation records state it. */
  mandate: z.string().regex(/^sha-256:[0-9a-f]{64}$/),
  withdrawn: z.boolean(),
  madeAt: iso,
  validUntil: iso,
});
export type MandateStatusAnswer = z.infer<typeof mandateStatusAnswerSchema>;

/** The principal signs a status answer, or a withdrawal, with the key that signed the mandate. */
export function signMandateStatus(key: SigningKey, answer: MandateStatusAnswer): Promise<string> {
  return signStatement(key, MANDATE_STATUS_TYP, answer);
}

/** A mandate as shown to the checker, and who must have signed it for whom. */
export interface ShownMandate {
  readonly mandate: string | undefined;
  readonly party: Iri;
  readonly actor: Iri;
  /** Thumbprints of the keys the agent may use; the mandate must name one (AU-3). */
  readonly kids: readonly string[];
}

/** Mandates known to be withdrawn. A withdrawn mandate does not come back. */
export interface WithdrawnMandates {
  has(digest: string): boolean;
  add(digest: string, mandate: OwnerMandate): void;
}

export type MandateStatusResult =
  | { readonly ok: true; readonly validUntil: string }
  | { readonly ok: false; readonly reason: MandateStatusFailure };

export class MandateStatusAnswers {
  constructor(
    private readonly options: {
      resolver: DocumentResolver;
      trust: TrustStore;
      limits: PilotLimits;
      now: () => string;
      verifier: Iri;
      record: (record: { readonly type: string }) => void;
      withdrawn: WithdrawnMandates;
    },
  ) {}

  /**
   * Whether the mandate is in force for an action whose decision began at `since`. The status
   * is fetched on every call: an answer made earlier is never used (AU-7a).
   */
  async check(shown: ShownMandate, since: string): Promise<MandateStatusResult> {
    const read = await this.mandate(shown);
    if (!read) return { ok: false, reason: "representation-invalid" };
    const { mandate, digest } = read;
    if (this.options.withdrawn.has(digest)) return { ok: false, reason: "mandate-withdrawn" };
    if (!mandate.statusPlace) return { ok: false, reason: "lookup-failed" };
    let jws: string | undefined;
    try {
      jws = await this.options.resolver.resolve(mandate.statusPlace);
    } catch {}
    const answer = jws ? await this.answer(jws, read, mandate.statusPlace) : undefined;
    if (!answer) return { ok: false, reason: "lookup-failed" };
    // Withdrawal is permanent, so one published before `since` still ends the mandate.
    if (answer.withdrawn) {
      this.options.withdrawn.add(digest, mandate);
      return { ok: false, reason: "mandate-withdrawn" };
    }
    if (!instantAtOrBefore(since, answer.madeAt)) return { ok: false, reason: "lookup-failed" };
    return {
      ok: true,
      validUntil: instantBefore(answer.validUntil, mandate.validUntil)
        ? answer.validUntil
        : mandate.validUntil,
    };
  }

  /** Obey a signed withdrawal handed over directly (CORE-OUT-10). True when it was one. */
  async accept(shown: ShownMandate, jws: string): Promise<boolean> {
    const read = await this.mandate(shown);
    if (!read || !(await this.answer(jws, read))?.withdrawn) return false;
    this.options.withdrawn.add(read.digest, read.mandate);
    return true;
  }

  private async mandate(shown: ShownMandate) {
    if (!shown.mandate) return undefined;
    const at = this.options.now();
    const check = await verifyStatement(shown.mandate, {
      ...this.common(at),
      typ: TYP.mandate,
      schema: mandateSchema,
    });
    const mandate = check.payload as OwnerMandate | undefined;
    if (
      check.verification.outcome !== "valid" ||
      !mandate ||
      check.signer?.subject !== shown.party ||
      mandate.issuer !== shown.party ||
      mandate.subject !== shown.actor ||
      mandate.actorKid === undefined ||
      !shown.kids.includes(mandate.actorKid) ||
      mandateWindowFailure(mandate, at)
    )
      return undefined;
    return { mandate, digest: digestOf(mandate), kid: check.signer.kid };
  }

  /** The answer, when it is verified, names this mandate and is within its own validity. */
  private async answer(
    jws: string,
    of: { mandate: OwnerMandate; digest: string; kid: string },
    place?: Iri,
  ): Promise<MandateStatusAnswer | undefined> {
    const at = this.options.now();
    const check = await verifyStatement(jws, {
      ...this.common(at),
      typ: MANDATE_STATUS_TYP,
      schema: mandateStatusAnswerSchema,
    });
    this.options.record(check.verification);
    const answer = check.payload;
    if (
      check.verification.outcome !== "valid" ||
      !answer ||
      check.signer?.kid !== of.kid ||
      answer.issuer !== of.mandate.issuer ||
      answer.mandate !== of.digest ||
      !instantAtOrBefore(answer.madeAt, at) ||
      !instantBefore(at, answer.validUntil)
    )
      return undefined;
    // CORE-K-2: the answer is kept with where it came from and its own expiry.
    this.options.record({
      type: "mandate-status-answer",
      ...(place ? { place } : {}),
      statement: check.verification.protectedObject,
      mandate: of.digest,
      withdrawn: answer.withdrawn,
      madeAt: answer.madeAt,
      validUntil: answer.validUntil,
      at,
    } as { type: string });
    return answer;
  }

  private common(at: string) {
    const { trust, limits, verifier } = this.options;
    return { trust, limits, verifier, role: "party" as const, at };
  }
}
