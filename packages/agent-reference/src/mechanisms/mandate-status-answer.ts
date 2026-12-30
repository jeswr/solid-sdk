// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY Codex GPT-6.2 Sol
/**
 * The status answer of `mandate-signed` 0.2 (AU-7, AU-7a): a statement signed with the key
 * that signed the mandate, or with the status key that the mandate gives. It names the mandate
 * by digest, says whether it is withdrawn, and states when it was made and when it expires.
 * The mandate names the place the answer is fetched from. Anything short of a fresh, verified
 * answer decides nothing.
 */
import { z } from "zod";
import { digestBytes, digestOf } from "../core/canonical.js";
import type { PilotLimits } from "../core/limits.js";
import { id, instantAtOrBefore, instantBefore, iso } from "../core/schema.js";
import type { Iri } from "../core/types.js";
import { decodeJws } from "../wire/inspect.js";
import type { SigningKey } from "./jws.js";
import { mandateWindowFailure, type OwnerMandate, statusMandateSchema } from "./mandate.js";
import type { MandateStatusFailure } from "./mandate-status.js";
import { signStatement, TYP, verifyStatement } from "./statements.js";
import { statusKeyOf } from "./status-key.js";
import type { PinnedKey, TrustStore } from "./trust.js";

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
  text: "Before an action with lasting effect, a signed answer about the status of the mandate must have been made since the message arrived, or since the action was proposed or resumed, and must not have expired.",
};

export const mandateStatusAnswerSchema = z.strictObject({
  type: z.literal("MandateStatusAnswer"),
  /** The principal who gave the mandate, whichever key signs. The `kid` says which one did. */
  issuer: id,
  /** Digest of the mandate, as the ledger and the representation records state it. */
  mandate: z.string().regex(/^sha-256:[0-9a-f]{64}$/),
  withdrawn: z.boolean(),
  madeAt: iso,
  validUntil: iso,
});
export type MandateStatusAnswer = z.infer<typeof mandateStatusAnswerSchema>;

/** Sign a status answer, or a withdrawal, with the mandate's own key or with its status key. */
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

/** Which mandate a signed text claims to be. It verifies nothing. */
export function mandateDigest(jws: unknown): string | undefined {
  const payload = typeof jws === "string" ? decodeJws(jws).payload : undefined;
  return payload && digestOf(payload);
}

/** Mandates known to be withdrawn. A withdrawn mandate does not come back. */
export interface WithdrawnMandates {
  has(digest: string): boolean;
  /** More were withdrawn for the same agent than are kept, so this may be one of the others. */
  full(mandate: OwnerMandate): boolean;
  add(digest: string, mandate: OwnerMandate): void;
}

export type MandateStatusResult =
  | { readonly ok: true; readonly validUntil: string; readonly mandate: string }
  | { readonly ok: false; readonly reason: MandateStatusFailure };

/** A withdrawal that was verified. It counts from then on, whenever it is recorded. */
export interface VerifiedWithdrawal {
  readonly digest: string;
  readonly mandate: OwnerMandate;
  readonly records: readonly Recorded[];
}
type Recorded = { readonly type: string };

/** How the host lets the places that mandates name be asked. */
export interface MandateStatusOptions {
  /**
   * Fetches the signed answer from the `https` address a mandate names, or gives nothing. The
   * address comes from the other party. This package does no HTTP of its own, so the host's
   * resolver MUST refuse private, loopback and link-local addresses (also after a redirect and
   * after name resolution), stay on `https`, send no credentials, limit redirects and cap the
   * size of what it reads.
   * `@jeswr/guarded-fetch` does this. It should stop when `signal` is aborted.
   */
  readonly resolver: {
    resolve(place: string, options?: { readonly signal: AbortSignal }): Promise<string | undefined>;
  };
  /** How long one place may take to answer. Default 5000 ms. */
  readonly timeoutMs?: number;
  /**
   * How long one other principal's places may keep the agent waiting in a sender window.
   * Default 30000 ms. One place that does not answer gets at most half of it.
   */
  readonly maxWaitPerPrincipalMs?: number;
  /** Fetches about one other principal's mandates in a sender window. Default 120. */
  readonly maxPerPrincipal?: number;
  /** Fetches from one host for other principals' mandates in a sender window. Default 600. */
  readonly maxPerHost?: number;
}

const DEFAULT_TIMEOUT_MS = 5_000;
const DEFAULT_MAX_WAIT_MS = 30_000;
const DEFAULT_MAX_PER_PRINCIPAL = 120;
const DEFAULT_MAX_PER_HOST = 600;

const later = (a: string, b: string): string => (instantBefore(a, b) ? b : a);

/** One wait for a place, on the host's clock (`at`) and on one that only runs forward. */
interface Wait {
  readonly place: string;
  readonly at: number;
  readonly from: number;
  /** Absent while waiting. */
  to?: number;
  answered: boolean;
}

/** How long there was a wait at all: waits at the same time count once. */
function together(waits: readonly Wait[], now: number): number {
  let total = 0;
  let until = 0;
  for (const { from, to = now } of [...waits].sort((a, b) => a.from - b.from)) {
    total += Math.max(0, to - Math.max(from, until));
    until = Math.max(until, to);
  }
  return total;
}

export class MandateStatusAnswers {
  private readonly asking = new Set<AbortController>();
  /** Turns the principal asked for that have not begun. Until they do, nobody is asked. */
  private interrupts = 0;
  /** When each principal and host was asked, inside the present window. */
  private readonly asked = new Map<string, number[]>();
  /** When each principal's places were waited for, inside the present window. */
  private readonly waits = new Map<Iri, Wait[]>();

  constructor(
    private readonly options: MandateStatusOptions & {
      trust: TrustStore;
      limits: PilotLimits;
      now: () => string;
      verifier: Iri;
      record: (record: Recorded) => void;
      withdrawn: WithdrawnMandates;
    },
  ) {}

  /**
   * Whether the mandate is in force for an action whose decision began at `since`. The status
   * is fetched on every call: an answer made earlier is never used (AU-7a). The limits on
   * fetches are for places that others choose, so they do not hold the agent's own mandate.
   */
  async check(shown: ShownMandate, since: string, own = false): Promise<MandateStatusResult> {
    const read = await this.mandate(shown);
    if (!read) return { ok: false, reason: "representation-invalid" };
    const { mandate, digest } = read;
    if (this.options.withdrawn.has(digest)) return { ok: false, reason: "mandate-withdrawn" };
    if (!mandate.statusPlace || this.options.withdrawn.full(mandate))
      return { ok: false, reason: "lookup-failed" };
    let answer: MandateStatusAnswer | undefined;
    try {
      const jws = await this.fetch(mandate.statusPlace, own ? undefined : mandate.issuer);
      if (jws) answer = await this.answer(jws, read, this.options.record, mandate.statusPlace);
    } catch {
      // Whatever went wrong, there is no answer.
    }
    if (!answer) return { ok: false, reason: "lookup-failed" };
    // Withdrawal is permanent, so one published before `since` still ends the mandate.
    if (answer.withdrawn) {
      this.options.withdrawn.add(digest, mandate);
      return { ok: false, reason: "mandate-withdrawn" };
    }
    // A withdrawal can be handed over directly while the place is being asked.
    if (this.options.withdrawn.has(digest)) return { ok: false, reason: "mandate-withdrawn" };
    if (!instantAtOrBefore(since, answer.madeAt)) return { ok: false, reason: "lookup-failed" };
    return {
      ok: true,
      mandate: digest,
      validUntil: instantBefore(answer.validUntil, mandate.validUntil)
        ? answer.validUntil
        : mandate.validUntil,
    };
  }

  /** What is already known of a mandate that was accepted before. Nobody is asked. */
  async recall(shown: ShownMandate): Promise<MandateStatusFailure | undefined> {
    const read = await this.mandate(shown);
    if (!read) return "representation-invalid";
    if (this.options.withdrawn.has(read.digest)) return "mandate-withdrawn";
    return this.options.withdrawn.full(read.mandate) ? "lookup-failed" : undefined;
  }

  /** Verify a signed withdrawal handed over directly. It is recorded when it is accepted. */
  async withdrawal(shown: ShownMandate, jws: string): Promise<VerifiedWithdrawal | undefined> {
    const read = await this.mandate(shown, true);
    if (!read) return undefined;
    const records: Recorded[] = [];
    const answer = await this.answer(jws, read, (record) => records.push(record));
    return answer?.withdrawn ? { digest: read.digest, mandate: read.mandate, records } : undefined;
  }

  accept({ digest, mandate, records }: VerifiedWithdrawal): void {
    for (const record of records) this.options.record(record);
    this.options.withdrawn.add(digest, mandate);
  }

  /** Ask nobody, and stop waiting for those already asked, until the returned call. */
  interrupt(): () => void {
    this.interrupts++;
    for (const asking of this.asking) asking.abort();
    let over = false;
    return () => {
      if (!over) this.interrupts--;
      over = true;
    };
  }

  private async fetch(place: string, party: Iri | undefined): Promise<string | undefined> {
    const url = new URL(place);
    if (url.protocol !== "https:" || url.username || url.password) return undefined;
    const { timeoutMs = DEFAULT_TIMEOUT_MS } = this.options;
    const waitMs =
      party === undefined ? timeoutMs : Math.min(timeoutMs, this.waitLeft(party, place));
    if (this.interrupts || waitMs <= 0) return undefined;
    if (party !== undefined && !this.mayAsk(party, url.host)) return undefined;
    const asking = new AbortController();
    const { signal } = asking;
    this.asking.add(asking);
    const wait: Wait = {
      place,
      at: Date.parse(this.options.now()),
      from: performance.now(),
      answered: false,
    };
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      asking.abort();
    }, waitMs);
    if (party !== undefined) this.waits.set(party, [...(this.waits.get(party) ?? []), wait]);
    try {
      const given: unknown = await Promise.race([
        this.options.resolver.resolve(place, { signal }),
        new Promise<void>((none) => {
          signal.addEventListener("abort", () => none(), { once: true });
        }),
      ]);
      // A place that was cut off by the agent's own principal did not fail.
      wait.answered = typeof given === "string" || (signal.aborted && this.interrupts > 0);
      return typeof given === "string" ? given : undefined;
    } finally {
      clearTimeout(timer);
      this.asking.delete(asking);
      // An early timer still spends the full allowance.
      wait.to = Math.max(performance.now(), timedOut ? wait.from + waitMs : wait.from);
    }
  }

  /**
   * How long this place may still be waited for. All waits for the principal's places count
   * towards the limit, so that the agent is held no longer than that. Those that brought no
   * answer count for the place as well: one dead place leaves time for the others.
   */
  private waitLeft(party: Iri, place: string): number {
    const at = Date.parse(this.options.now());
    for (const [key, waits] of this.waits) {
      const recent = waits.filter(
        (wait) => wait.to === undefined || at - wait.at < this.options.limits.senderWindowMs,
      );
      if (recent.length) this.waits.set(key, recent);
      else this.waits.delete(key);
    }
    const { maxWaitPerPrincipalMs: limit = DEFAULT_MAX_WAIT_MS } = this.options;
    const waits = this.waits.get(party) ?? [];
    const failed = waits.filter((wait) => wait.place === place && !wait.answered);
    const now = performance.now();
    // Timers have whole milliseconds, and can end a little early.
    return Math.floor(
      Math.min(limit - together(waits, now), limit / 2 - together(failed, now)) - 1,
    );
  }

  private mayAsk(party: Iri, host: string): boolean {
    const now = Date.parse(this.options.now());
    for (const [key, times] of this.asked) {
      const recent = times.filter((time) => now - time < this.options.limits.senderWindowMs);
      if (recent.length) this.asked.set(key, recent);
      else this.asked.delete(key);
    }
    const limits = [
      [`party ${party}`, this.options.maxPerPrincipal ?? DEFAULT_MAX_PER_PRINCIPAL],
      [`host ${host}`, this.options.maxPerHost ?? DEFAULT_MAX_PER_HOST],
    ] as const;
    if (limits.some(([key, max]) => (this.asked.get(key)?.length ?? 0) >= max)) return false;
    for (const [key] of limits) this.asked.set(key, [...(this.asked.get(key) ?? []), now]);
    return true;
  }

  /** The mandate as shown, verified. One that has not started can already be withdrawn. */
  private async mandate(shown: ShownMandate, early = false) {
    if (!shown.mandate) return undefined;
    const at = this.options.now();
    const check = await verifyStatement(shown.mandate, {
      ...this.common(at),
      typ: TYP.mandate,
      schema: statusMandateSchema,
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
      mandateWindowFailure(mandate, early ? later(at, mandate.validFrom) : at)
    )
      return undefined;
    const statusKey = await statusKeyOf(mandate, shown.kids, this.options.trust);
    if (!statusKey.ok) return undefined;
    return {
      mandate,
      digest: digestOf(mandate),
      kid: check.signer.kid,
      ...(statusKey.key ? { statusKey: statusKey.key } : {}),
    };
  }

  /** The answer, when it is verified, names this mandate and is within its own validity. */
  private async answer(
    jws: string,
    of: { mandate: OwnerMandate; digest: string; kid: string; statusKey?: PinnedKey },
    record: (record: Recorded) => void,
    place?: Iri,
  ): Promise<MandateStatusAnswer | undefined> {
    const at = this.options.now();
    const { trust } = this.options;
    const principal = trust.resolver("party", undefined, trust.receiptTime(digestBytes(jws), at));
    const check = await verifyStatement(jws, {
      ...this.common(at),
      // The mandate is what makes the status key count, so only its own mandate resolves it.
      // A lost or lapsed key that this checker knows of still verifies nothing (ID-4).
      resolve: (kid) => {
        if (kid === of.kid) return principal(kid);
        return kid === of.statusKey?.kid && trust.allowsKeyAt(kid, at) ? of.statusKey : undefined;
      },
      typ: MANDATE_STATUS_TYP,
      schema: mandateStatusAnswerSchema,
    });
    record(check.verification);
    const answer = check.payload;
    if (
      check.verification.outcome !== "valid" ||
      !answer ||
      answer.issuer !== of.mandate.issuer ||
      answer.mandate !== of.digest ||
      // A withdrawal counts whatever time of making it states.
      !(answer.withdrawn || instantAtOrBefore(answer.madeAt, at)) ||
      !instantBefore(at, answer.validUntil)
    )
      return undefined;
    // CORE-K-2: the answer is kept with where it came from and its own expiry.
    record({
      type: "mandate-status-answer",
      ...(place ? { place } : {}),
      statement: check.verification.protectedObject,
      mandate: of.digest,
      withdrawn: answer.withdrawn,
      madeAt: answer.madeAt,
      validUntil: answer.validUntil,
      at,
    } as Recorded);
    return answer;
  }

  private common(at: string) {
    const { trust, limits, verifier } = this.options;
    return { trust, limits, verifier, role: "party" as const, at };
  }
}
