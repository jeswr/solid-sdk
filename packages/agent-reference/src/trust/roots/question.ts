// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** What a gate asks the trust roots, and the two separate answers it gets (TA-5, TA-9, TA-16). */
import type { Digest } from "../../core/canonical.js";
import type { Iri, ReasonCode } from "../../core/types.js";
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import type { KeyRole } from "../../mechanisms/trust.js";
import type { AnswerInUse, SignedAnswer } from "../signed-answers.js";
import type { NotMade } from "./dereference.js";
import type { RootKind, RootScope } from "./entry.js";

export interface RootQuestion {
  /** Whose authority the check needs. */
  readonly party: Iri;
  /** Whose key the check needs: the party itself, or an agent that says it acts for the party. */
  readonly identifier: Iri;
  readonly role: KeyRole;
  /** A hint. It selects a key inside the authenticated binding. Only outbound discovery uses an empty hint. */
  readonly kid: string;
  /** Outbound only. The gate selects a method from the authenticated binding. */
  readonly discover?: true;
  /** The operation at hand. An empty list of kinds and actions asks for nothing and gets nothing. */
  readonly purpose: Iri;
  /** The subject of the claim, where the source policy restricts it. */
  readonly subject?: Iri;
  readonly claimTypes: RootScope["claimTypes"];
  readonly actions: RootScope["actions"];
  /** Ask again even while an entry is fresh, as before an action with lasting effect (TA-7). */
  readonly askAgain?: boolean;
  /**
   * Statements that explain a changed key, each signed with an earlier key (TA-18). They come from
   * whoever sent the message, so they carry thumbprints only and are checked like any other.
   */
  readonly changes?: readonly string[];
}

export type RootVerdict = "pass" | "fail" | "ask-principal" | "indeterminate";
export type RootReason = Extract<
  ReasonCode,
  | "source-unknown"
  | "lookup-failed"
  | "unknown-key"
  | "sender-key-mismatch"
  | "evidence-invalid"
  | "source-not-authoritative"
  | "status-withdrawn"
  | "prohibited"
  | "indeterminate-policy"
>;

/** One step of a path, with how fresh it was. Digests only: no key and no message content. */
export interface RootStep {
  readonly at: Iri;
  readonly kind: "accepted-root" | "document" | "reply";
  readonly says:
    | "accepted"
    | "outside-scope"
    | "no-entry"
    | "delegates"
    | "authorized"
    | "no-status"
    | "suspended"
    | "withdrawn"
    | "key"
    | "no-such-key"
    | "blocked"
    | "wider-than-received"
    | "contradictory"
    | "superseded"
    | "invalid"
    | "not-current"
    | "too-many-replies"
    | "unreachable";
  /** Whom a reply is about. */
  readonly about?: Iri;
  readonly evidence?: Digest;
  readonly signedBy?: string;
  readonly issuedAt?: string;
  readonly verifiedAt: string;
  readonly expiresAt?: string;
}

/** A key found inside an authenticated binding. For an agent it does not say whom it acts for. */
export interface ResolvedMethod extends PublicKeyRecord {
  readonly identifier: Iri;
  readonly role: KeyRole;
  /** The method's own address, or none when a register's answer listed the key. */
  readonly method?: Iri;
  readonly validFrom?: string;
  readonly validUntil?: string;
}

export interface PartAnswer {
  readonly verdict: RootVerdict;
  readonly reason?: RootReason;
  readonly path: readonly RootStep[];
}
export interface AuthorityAnswer extends PartAnswer {
  readonly question?: Pick<
    RootQuestion,
    "party" | "purpose" | "subject" | "claimTypes" | "actions"
  >;
  /** The accepted root that the answer starts from, on a pass. */
  readonly root?: {
    readonly id: Iri;
    readonly kind: RootKind;
    /** The key that signed the root's delegation. A direct party delegates nothing. */
    readonly key?: string;
  };
}
export interface IdentityAnswer extends PartAnswer {
  readonly question?: Pick<RootQuestion, "identifier" | "role" | "kid">;
  readonly method?: ResolvedMethod;
}

/** A known party's key that nothing signed explains (TA-18), for the question to the principal. */
export interface UnexplainedChange {
  readonly identifier: Iri;
  readonly role: KeyRole | "root";
  readonly found: string;
  readonly known: readonly { readonly kid: string; readonly lastVerified: string }[];
}

/** What a gate records on the check that asked. A check that passes has both parts at `pass`. */
export interface RootResolution {
  readonly verdict: RootVerdict;
  readonly reason?: RootReason;
  readonly authority: AuthorityAnswer;
  /** Absent when the authority answer already decided, so nobody was asked for the key. */
  readonly identity?: IdentityAnswer;
  readonly change?: UnexplainedChange;
  readonly checkedAt: string;
  /** The end of reuse, including the local freshness limit. */
  readonly reuseUntil?: string;
  /** The first expiry on either path. */
  readonly expires?: string;
  /** The condition that ended a previously verified path. */
  readonly ended?: "root-removed" | "method-changed" | "expired" | "blocked" | "route-changed";
  /** The evidence tried before reuse or before a saved path stopped. */
  readonly attempted?: Pick<RootResolution, "authority" | "identity"> &
    Partial<Pick<RootResolution, "checkedAt" | "expires" | "reuseUntil" | "reused">>;
  /** Set when the evidence came from the cache. */
  readonly reused?: { readonly verifiedAt: string; readonly lookup?: "down" | "limited" };
}

/** A signed reply on a path as it was served, with the key that verified it (TA-13). */
export interface ReplyProof {
  readonly evidence: Digest;
  readonly jwt: string;
  readonly key: PublicKeyRecord;
}

/** What one lookup found, with what the caller has to remember. */
export interface Looked {
  readonly resolution: RootResolution;
  /** Why a fetch that the answer needed was not made. */
  readonly notMade?: NotMade;
  /** The digest of the acceptance whose route could not be followed (TA-10). */
  readonly downRoot?: Digest;
  /** Every verified reply, for TA-7: a later one ends what rests on an earlier one. */
  readonly news: readonly SignedAnswer[];
  readonly backing: readonly AnswerInUse[];
}
