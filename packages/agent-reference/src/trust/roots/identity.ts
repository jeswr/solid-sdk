// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Which key is this identifier's in this role (TA-2, TA-4)? A register that answered for the party
 * names the party's own keys. Every other key comes from the identifier's own HTTPS address.
 */
import { LAST_EXPIRY_SECONDS } from "../../wire/federation.js";
import { vetoOf } from "../material.js";
import type { AnswerInUse } from "../signed-answers.js";
import type { Authority, LookupContext } from "./authority.js";
import { LookupNotMade, type NotMade } from "./dereference.js";
import { isRootIdentifier } from "./entry.js";
import type {
  IdentityAnswer,
  RootQuestion,
  RootReason,
  RootStep,
  RootVerdict,
} from "./question.js";
import { documentAddress, webIdKeys } from "./webid-document.js";

export interface Identity extends IdentityAnswer {
  readonly expires?: string;
  /** Set when a current signed answer bound the party to this key, which explains a change. */
  readonly bound?: AnswerInUse;
  readonly notMade?: NotMade;
}

const instant = (seconds: number) =>
  new Date(Math.min(seconds, LAST_EXPIRY_SECONDS) * 1000).toISOString();

export async function resolveIdentity(
  question: RootQuestion,
  authority: Pick<Authority, "answered" | "entry" | "path">,
  context: LookupContext,
): Promise<Identity> {
  const { identifier, role, kid, party } = question;
  const { policy, profile, dereference, at, answers } = context;
  const path: RootStep[] = [];
  if (!identifier.startsWith("https:") || !isRootIdentifier(identifier)) {
    return {
      verdict: "fail",
      reason: "unknown-key",
      path: [{ at: identifier, kind: "document", says: "invalid", verifiedAt: at }],
    };
  }
  const step = (says: RootStep["says"], more: Partial<RootStep> = {}) => {
    path.push({ at: identifier, kind: "document", says, ...more, verifiedAt: at });
  };
  const refuse = (reason: RootReason, verdict: RootVerdict = "fail"): Identity => ({
    verdict,
    reason,
    path,
  });
  // Only an agent may have another identifier than the party that the authority is about.
  if (role !== "actor" && identifier !== party) {
    step("invalid");
    return refuse("sender-key-mismatch");
  }
  if (vetoOf(policy, { parties: [identifier], kid }, at)) {
    step("blocked");
    return refuse("prohibited");
  }

  const { answered } = authority;
  if (answered && role !== "actor") {
    const key = answered.keys.find((listed) => listed.kid === kid);
    path.push(...authority.path);
    const last = (says: RootStep["says"]) => {
      const step = path.at(-1);
      if (step) path[path.length - 1] = { ...step, says };
    };
    if (!key || !profile.algorithms.includes(key.alg)) {
      last("no-such-key");
      return refuse("unknown-key");
    }
    const bound = answered.using(kid);
    if (answers.ends(bound).length) {
      last("superseded");
      return refuse("lookup-failed", "indeterminate");
    }
    return {
      verdict: "pass",
      path,
      bound,
      method: {
        identifier,
        role,
        kid,
        alg: key.alg,
        publicJwk: key.publicJwk,
        ...(key.nbf === undefined ? {} : { validFrom: instant(key.nbf) }),
        ...(key.exp === undefined ? {} : { validUntil: instant(key.exp) }),
      },
      ...(key.exp === undefined ? {} : { expires: instant(key.exp) }),
    };
  }

  try {
    const document = await dereference.document(documentAddress(identifier));
    const found = document && (await webIdKeys(identifier, role, document, profile.algorithms, at));
    if (!found) {
      step(document ? "invalid" : "no-entry");
      return refuse("unknown-key");
    }
    const evidence = { evidence: found.digest };
    const key = found.keys.find((listed) => listed.kid === kid);
    // The principal may have named the only key that authenticates a party it accepted directly.
    const only = authority.entry?.root === identifier ? authority.entry.onlyKey : undefined;
    if (!key || (only !== undefined && only !== kid)) {
      step("no-such-key", evidence);
      return refuse(key || found.otherwise.includes(kid) ? "sender-key-mismatch" : "unknown-key");
    }
    const { method, publicJwk, alg, validUntil } = key;
    step("key", { ...evidence, ...(validUntil && { expiresAt: validUntil }) });
    return {
      verdict: "pass",
      path,
      method: { identifier, role, kid, alg, publicJwk, method, ...(validUntil && { validUntil }) },
      ...(validUntil && { expires: validUntil }),
    };
  } catch (error) {
    if (!(error instanceof LookupNotMade)) throw error;
    step("unreachable");
    return { ...refuse("lookup-failed", "indeterminate"), notMade: error.why };
  }
}
