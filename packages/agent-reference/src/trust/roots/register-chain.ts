// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** register-chain 0.2. Verify each reply before using its keys or asking the next issuer. */
import { type Digest, digestBytes, digestOf } from "../../core/canonical.js";
import { instantBefore } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import {
  admitRegisterReply,
  type FederationKey,
  federationKeyCurrent,
  LAST_EXPIRY_SECONDS,
  sharedScope,
} from "../../wire/federation.js";
import { type TrustPolicy, vetoOf } from "../material.js";
import {
  type AnswerInUse,
  type SignedAnswer,
  type SignedAnswers,
  stillBacked,
} from "../signed-answers.js";
import { type Dereference, LookupNotMade, type NotMade } from "./dereference.js";
import { type AcceptedRoot, isRootIdentifier } from "./entry.js";
import type {
  AuthorityAnswer,
  RootQuestion,
  RootReason,
  RootStep,
  RootVerdict,
} from "./question.js";
import { REGISTER_REPLY_LIMIT, type RootProfile } from "./settings.js";
import { type DocumentKey, documentAddress, webIdKeys } from "./webid-document.js";

/** Stands for "anything at all" where a reply names no kind of claim. */
const ANY_CLAIM = "*";
/** Listed alongside the current keys only while the subject is authorized. */
const STANDING = "authorized";

export interface LookupContext {
  readonly roots: readonly AcceptedRoot[];
  readonly requiresRegister?: boolean;
  readonly policy: TrustPolicy;
  readonly profile: RootProfile;
  readonly dereference: Dereference;
  readonly at: string;
  /** The time now. A lookup takes a while, and a reply is judged when it is read. */
  readonly now: () => string;
  /** The replies already known. Read only: a lookup reports its own as news. */
  readonly answers: Pick<SignedAnswers, "ends">;
  /** Replies served by the issuer for this party, after verification. */
  readonly served: (issuer: Iri, digests: readonly Digest[]) => void;
  /** The signed words of a register, as soon as they are verified. The lookup may never end. */
  readonly heard?: (words: readonly SignedAnswer[]) => void;
  readonly routes: Observation[];
  /** Methods observed for each identifier and relationship in a fetched document. */
  readonly methods: Map<string, readonly DocumentKey[]>;
}

/** An authority answer with what the rest of the lookup needs from it. */
export interface Authority extends AuthorityAnswer {
  /** The entry of the store that the answer rests on. */
  readonly entry?: AcceptedRoot;
  /** The root's key that signed its delegation. */
  readonly rootKey?: PublicKeyRecord;
  readonly expires?: string;
  /** The keys listed in the signed answer about the party. */
  readonly answered?: readonly FederationKey[];
  readonly allKeysBlocked?: true;
  readonly backing: readonly AnswerInUse[];
  readonly news: readonly SignedAnswer[];
  readonly notMade?: NotMade;
  readonly downRoot?: Digest;
}

type Route =
  | { readonly found: "accepted" | "refused" | "undecided"; readonly answer: Authority }
  | { readonly found: "absent" };

export interface Walk {
  readonly path: RootStep[];
  readonly news: SignedAnswer[];
}

export const earliest = (...ends: readonly (string | undefined)[]): string | undefined =>
  ends.reduce(
    (first, end) =>
      end !== undefined && (first === undefined || instantBefore(end, first)) ? end : first,
    undefined,
  );

const latest = (ends: readonly (string | undefined)[]): string | undefined =>
  ends.reduce((last, end) => (last && end && instantBefore(end, last) ? last : end), undefined);

export const covers = (
  { purposes, claimTypes }: ReplyScope,
  question: Pick<RootQuestion, "purpose" | "claimTypes">,
) =>
  purposes.includes(question.purpose) &&
  question.claimTypes.every((type) => claimTypes.includes(type));

export interface ReplyScope {
  readonly purposes: readonly string[];
  readonly claimTypes: readonly string[];
}
export interface Reply {
  readonly issuer: Iri;
  /** The party, or whoever the issuer says answers instead. */
  readonly about: Iri;
  readonly status?: "authorized" | "suspended" | "withdrawn";
  readonly stated: ReplyScope;
  /** What it allows below it: what it states, less what its policy leaves out. */
  readonly allows: ReplyScope;
  readonly keys: readonly FederationKey[];
  readonly signedBy: string;
  readonly evidence: Digest;
  readonly issuedAt: string;
  /** The first end of the reply and of the key that signed it. */
  readonly expiresAt: string;
}

export const overlap = (a: ReplyScope, b: ReplyScope): ReplyScope => ({
  purposes: sharedScope(a.purposes, b.purposes),
  claimTypes: sharedScope(a.claimTypes, b.claimTypes),
});
export const within = (inner: ReplyScope, outer: ReplyScope): boolean =>
  inner.purposes.every((purpose) => outer.purposes.includes(purpose)) &&
  inner.claimTypes.every((type) => outer.claimTypes.includes(type));

const instant = (seconds: number) =>
  new Date(Math.min(seconds, LAST_EXPIRY_SECONDS) * 1000).toISOString();

/**
 * `invalid`: it does not verify or is not this issuer's. `late`: it verifies, and is not current.
 * `unreadable`: its key is not current, so nothing is known of what it says.
 */
async function readReply(
  { jwt, evidence }: { jwt: string; evidence: Digest },
  issuer: Iri,
  keys: readonly FederationKey[],
  at: string,
): Promise<"invalid" | "unreadable" | { readonly reply: Reply; readonly late: boolean }> {
  try {
    const read = await admitRegisterReply(jwt, keys, at);
    const late = "refused" in read;
    if (late && !read.late) return read.refused === "invalid" ? "invalid" : "unreadable";
    const admitted = late ? read.late! : read;
    const { node, kid } = admitted;
    const about = node.string("sub") as Iri;
    // An issuer's word about itself is no answer and no delegation.
    if (node.string("iss") !== issuer || about === issuer) return "invalid";
    const facts = node.node("metadata")?.node("answerable");
    if (!facts) return "invalid";
    const stated: ReplyScope = {
      purposes: [...facts.strings("purposes")],
      claimTypes: [...facts.strings("claim_types")],
    };
    const policy = node.node("metadata_policy")?.node("answerable");
    const allows = policy
      ? overlap(stated, {
          purposes: policy.node("purposes")?.strings("subset_of") ?? [],
          claimTypes: policy.node("claim_types")?.strings("subset_of") ?? [],
        })
      : stated;
    const value = facts.string("status");
    const status =
      value === "authorized" || value === "suspended" || value === "withdrawn" ? value : undefined;
    const signer = keys.find((key) => key.kid === kid);
    const reply: Reply = {
      issuer,
      about,
      ...(status === undefined ? {} : { status }),
      stated,
      allows,
      keys: admitted.keys,
      signedBy: kid,
      evidence,
      issuedAt: instant(node.number("iat") as number),
      expiresAt: instant(Math.min(node.number("exp") as number, signer?.exp ?? Infinity)),
    };
    return { reply, late };
  } catch {
    return "invalid";
  }
}

export const currentKeys = (reply: Reply, at: string): readonly FederationKey[] =>
  reply.keys.filter((key) => federationKeyCurrent(key, at));
const evidenceOf = ({ about, evidence, signedBy, issuedAt, expiresAt }: Reply) => ({
  about,
  evidence,
  signedBy,
  issuedAt,
  expiresAt,
});

/** A reply that takes something away counts when it touches the question at all (TA-10). */
function bears(reply: Reply, question: Question): boolean {
  if (reply.status === "authorized") return covers(reply.allows, question);
  const { purposes, claimTypes } = reply.stated;
  return (
    (!purposes.length || purposes.includes(question.purpose)) &&
    (!claimTypes.length ||
      !question.claimTypes.length ||
      claimTypes.some((type) => question.claimTypes.includes(type)))
  );
}

type Question = NonNullable<AuthorityAnswer["question"]>;
interface Verified {
  received: ReplyScope;
  replies: readonly Reply[];
  /** What it served that was not current any more. */
  late: readonly Reply[];
  /** It served something that could not be read. */
  unreadable: boolean;
}
/** What one lookup saw of a route, whether or not the route decided. */
export interface Observation {
  readonly root: AcceptedRoot;
  /** What each register served, by the delegation it was asked under. The root has none.
   * Another delegation to the same register can give it other keys or another scope. */
  readonly registers: Map<Digest | undefined, Verified>;
  /** Whether the root's own document authenticated it. */
  authenticated?: true;
  /** When the last key of that document ends. */
  authenticatedUntil?: string;
  /** Who the lookup could not follow. A block or an outage holds for every delegation to them.
   * With `under`, it holds only for that signed reply. */
  stopped?: {
    readonly at: Iri;
    readonly why: "blocked" | "bad-evidence" | "down";
    readonly under?: Digest;
    /** The lookup reached a limit of its own there, which says nothing about them (TA-19). */
    readonly limited?: true;
  };
}

const endedBy = ({ why, limited }: NonNullable<Observation["stopped"]>) => ({
  found: why,
  ...(limited && { limited }),
});

/** Follow only the delegations this question would take. A missing register is a request
 * to fetch it on a fresh walk, and no decision about an older path on replay. */
export function decideRoute(
  { root, registers, authenticated, authenticatedUntil, stopped }: Observation,
  question: Question,
  /** Judge what the lookup saw at this later time: a reply that ended since is not current. */
  at?: string,
) {
  // Without the root, the route says the same about every question.
  if (!authenticated) return stopped ? endedBy(stopped) : ({ found: "down" } as const);
  // A key that ended since authenticates nothing now.
  if (at && authenticatedUntil && !instantBefore(at, authenticatedUntil))
    return { found: "down" } as const;
  if (root.kind === "direct-party") return { found: "accepted", reply: undefined } as const;
  const stopAt = (party: Iri, under?: Digest) =>
    stopped?.at === party && (stopped.under === undefined || stopped.under === under)
      ? endedBy(stopped)
      : undefined;
  const visited = new Set<Iri>();
  let issuer = root.root;
  let delegation: Reply | undefined;
  for (;;) {
    visited.add(issuer);
    const batch = registers.get(delegation?.evidence);
    if (!batch) {
      const end = stopAt(issuer, delegation?.evidence);
      return end ?? ({ found: "missing", delegation } as const);
    }
    if (at && delegation?.keys.length && !currentKeys(delegation, at).length)
      return { found: "down" } as const;
    const { received } = batch;
    const ended = ({ expiresAt }: Reply) => !!at && !instantBefore(at, expiresAt);
    const replies = batch.replies.filter((reply) => !ended(reply));
    // One that is not current leaves the route undecided only when it is about this question.
    const incomplete =
      batch.unreadable ||
      [...batch.late, ...batch.replies.filter(ended)].some((reply) => bears(reply, question));
    if (!covers(received, question)) return { found: "absent" } as const;
    // A word about the party itself goes before a word about who else to ask.
    const relevant = replies.filter((reply) => bears(reply, question));
    const direct = relevant.filter(({ about }) => about === question.party);
    const bearing = direct.length ? direct : relevant;
    const first = bearing[0];
    if (!first) {
      // An authorization lists what the party may do. A balance-only withdrawal says
      // nothing about registration, so a fresh lookup continues to the next route.
      const outside = replies.filter(
        (reply) =>
          reply.about === question.party &&
          (reply.status === "authorized" || !within(reply.stated, received)),
      );
      if (outside.length)
        return {
          found: "refused",
          reason: "source-not-authoritative",
          replies: outside,
          says: "outside-scope",
        } as const;
      if (incomplete) return { found: "down" } as const;
      return { found: "absent" } as const;
    }
    let latest = first.issuedAt;
    for (const { issuedAt } of bearing) if (instantBefore(latest, issuedAt)) latest = issuedAt;
    const last = bearing.filter(({ issuedAt }) => issuedAt === latest);
    // At the same instant a withdrawal wins. Two authorizations conflict.
    const reply = last.find(({ status }) => status !== "authorized") ?? (last[0] as Reply);
    if (reply.status !== "authorized") {
      const withdrawn = reply.about !== question.party && reply.status !== undefined;
      return {
        found: "refused",
        reason: withdrawn ? "status-withdrawn" : "source-not-authoritative",
        replies: [reply],
        says: reply.status ?? "no-status",
      } as const;
    }
    if (last.length > 1) return { found: "conflict", last } as const;
    // TA-3: whoever received a delegation cannot pass on more than it got.
    if (reply.about !== question.party && delegation && !within(reply.stated, delegation.allows))
      return { found: "invalid", reply, reason: "wider-than-received" } as const;
    if (
      visited.has(reply.about) ||
      !isRootIdentifier(reply.about) ||
      !reply.about.startsWith("https:")
    )
      return { found: "invalid", reply, reason: "invalid" } as const;
    if (reply.about === question.party) {
      const end = stopAt(reply.about, reply.evidence);
      return end ?? ({ found: "accepted", reply } as const);
    }
    delegation = reply;
    issuer = reply.about;
  }
}

/** Only the party asked about depends on this exact signed reply, within what its issuer received:
 * the same issuer may have received something else by another delegation. */
function partyAnswers(reply: Reply, party: Iri, received: ReplyScope): SignedAnswer[] {
  const { issuer, issuedAt, evidence, stated, status } = reply;
  const refusal = status !== "authorized";
  const scope = overlap(stated, received);
  const purposes = refusal && !stated.purposes.length ? received.purposes : scope.purposes;
  const claims = stated.claimTypes.length
    ? scope.claimTypes
    : [...(refusal ? received.claimTypes : []), ANY_CLAIM];
  return purposes.map((purpose) => ({
    name: digestBytes(JSON.stringify([issuer, party, purpose])),
    claims,
    issuedAt,
    keys: [evidence],
  }));
}

const wordOn = (issuer: Iri, subject: Iri, purpose: string) =>
  digestBytes(JSON.stringify(["word", issuer, subject, purpose]));

/** A delegation speaks for the register across parties, within what the issuer received. */
function subjectAnswers(reply: Reply, received: ReplyScope, at: string): SignedAnswer[] {
  const authorized = reply.status === "authorized";
  const { purposes, claimTypes } = authorized ? reply.allows : reply.stated;
  const scope = overlap(received, {
    purposes: authorized || purposes.length ? purposes : received.purposes,
    claimTypes: authorized || claimTypes.length ? claimTypes : received.claimTypes,
  });
  const claims = [...scope.claimTypes, ANY_CLAIM];
  const { issuer, about, issuedAt } = reply;
  return scope.purposes.map((purpose) => ({
    name: wordOn(issuer, about, purpose),
    claims,
    issuedAt,
    ...(authorized && { keys: [STANDING, ...currentKeys(reply, at).map(({ kid }) => kid)] }),
  }));
}

export async function verifyRegisterChain(
  root: AcceptedRoot,
  question: RootQuestion,
  { policy, profile, dereference, at, now, answers, served, heard, routes, methods }: LookupContext,
  { path, news }: Walk,
): Promise<Route> {
  const backing: AnswerInUse[] = [];
  const step = (
    issuer: Iri,
    kind: RootStep["kind"],
    says: RootStep["says"],
    more: Partial<RootStep> = {},
  ) => {
    path.push({ at: issuer, kind, says, ...more, verifiedAt: at });
  };
  const end = (
    found: "refused" | "undecided",
    verdict: RootVerdict,
    reason: RootReason,
    more: Partial<Authority> = {},
  ): Route => ({ found, answer: { verdict, reason, path, news, backing, ...more } });
  const invalid = () => end("undecided", "fail", "evidence-invalid");
  const failed = (notMade?: NotMade) =>
    end("undecided", "indeterminate", "lookup-failed", {
      downRoot: digestOf(root),
      ...(notMade && { notMade }),
    });
  const observation: Observation = { root, registers: new Map() };
  routes.push(observation);
  const { registers } = observation;
  const blocked = (issuer: Iri, under?: Digest) => {
    observation.stopped = { at: issuer, why: "blocked", ...(under && { under }) };
    step(issuer, "accepted-root", "blocked");
    return end("refused", "fail", "prohibited");
  };
  const vetoed = (party: Iri, kid?: string) =>
    vetoOf(policy, { parties: [party], ...(kid === undefined ? {} : { kid }) }, at);

  let asked: Iri = root.root;
  let asking: RootStep["kind"] = "document";
  try {
    if (vetoed(root.root)) return blocked(root.root);
    step(root.root, "accepted-root", "accepted", { expiresAt: root.expiresAt });

    // TA-2: the root's own HTTPS address authenticates it. `onlyKey` can only narrow that.
    const document = await dereference.document(documentAddress(root.root));
    const own = document && (await webIdKeys(root.root, "root", document, profile.algorithms, at));
    if (own) methods.set(root.root, own.keys);
    const accepted = own?.keys.filter(
      ({ kid }) => root.onlyKey === undefined || kid === root.onlyKey,
    );
    if (!own || !accepted?.length) {
      observation.stopped = { at: root.root, why: "bad-evidence" };
      step(root.root, "document", own ? "no-such-key" : "invalid", {
        ...(own && { evidence: own.digest }),
      });
      return invalid();
    }
    const usable = accepted.filter(({ kid }) => !vetoed(root.root, kid));
    if (!usable.length) return blocked(root.root);
    observation.authenticated = true;
    const ends = usable.map(({ validUntil }) => validUntil);
    if (!ends.includes(undefined)) observation.authenticatedUntil = latest(ends);
    step(root.root, "document", "key", { evidence: own.digest });
    const { kind } = root;
    if (kind === "direct-party")
      return {
        found: "accepted",
        answer: {
          verdict: "pass",
          root: { id: root.root, kind },
          entry: root,
          path,
          news,
          backing,
          expires: earliest(root.expiresAt, ...usable.map(({ validUntil }) => validUntil)),
        },
      };

    let keys: readonly FederationKey[] = usable.map(({ kid, alg, publicJwk, validUntil }) => ({
      kid,
      alg,
      publicJwk,
      ...(validUntil === undefined ? {} : { exp: Date.parse(validUntil) / 1000 }),
    }));
    let received: ReplyScope = root;
    let expires: string | undefined = root.expiresAt;
    let rootKey: (PublicKeyRecord & { validUntil?: string }) | undefined;
    let delegation: AnswerInUse | undefined;
    let under: Digest | undefined;
    let remaining = REGISTER_REPLY_LIMIT;
    for (;;) {
      if (!remaining) {
        observation.stopped = { at: asked, why: "down" };
        step(asked, "reply", "too-many-replies");
        return failed();
      }
      asking = "reply";
      const statements = [...new Set(await dereference.replies(asked, question.party))];
      if (statements.length > remaining) {
        observation.stopped = { at: asked, why: "down" };
        step(asked, "reply", "too-many-replies");
        return failed();
      }
      remaining -= statements.length;
      const signed = statements.map((jwt) => ({ jwt, evidence: digestBytes(jwt) }));
      const readAt = now();
      const read = await Promise.all(
        signed.map((statement) => readReply(statement, asked, keys, readAt)),
      );
      if (read.includes("invalid")) {
        observation.stopped = { at: asked, why: "bad-evidence", ...(under && { under }) };
        step(asked, "reply", "invalid");
        return invalid();
      }
      const pick = (late: boolean) =>
        read.flatMap((item) =>
          typeof item !== "string" && item.late === late ? [item.reply] : [],
        );
      const replies = pick(false);
      served(
        asked,
        signed.map(({ evidence }) => evidence),
      );
      const exact = replies.flatMap((reply) => partyAnswers(reply, question.party, received));
      const words = [
        ...exact,
        ...replies.flatMap((reply) => subjectAnswers(reply, received, readAt)),
      ];
      news.push(...words);
      heard?.(words);

      registers.set(under, {
        received,
        replies,
        late: pick(true),
        unreadable: read.includes("unreadable"),
      });
      const decision = decideRoute(observation, question);
      if (decision.found === "absent") {
        if (!replies.length) step(asked, "reply", "no-entry");
        for (const reply of replies) step(asked, "reply", "outside-scope", evidenceOf(reply));
        return { found: "absent" };
      }
      if (decision.found === "refused") {
        for (const reply of decision.replies)
          step(asked, "reply", decision.says, evidenceOf(reply));
        return end("refused", "fail", decision.reason);
      }
      if (decision.found === "conflict") {
        for (const conflict of decision.last) {
          step(asked, "reply", "contradictory", evidenceOf(conflict));
          if (delegation) backing.push({ ...delegation, key: conflict.signedBy });
          expires = earliest(expires, conflict.expiresAt);
        }
        return end("undecided", "indeterminate", "indeterminate-policy", { expires });
      }
      if (decision.found === "invalid") {
        step(asked, "reply", decision.reason, evidenceOf(decision.reply));
        return invalid();
      }
      const answer = decision.found === "accepted";
      const reply =
        decision.found === "accepted"
          ? decision.reply
          : decision.found === "missing"
            ? decision.delegation
            : undefined;
      if (!reply) {
        step(asked, "reply", "not-current");
        return failed();
      }
      const facts = evidenceOf(reply);
      if (vetoed(reply.about)) return blocked(reply.about);
      const { about, evidence } = reply;
      for (const { name, claims, issuedAt, keys } of exact) {
        if (keys?.[0] !== evidence) continue;
        for (const claim of claims)
          backing.push({ name, claims: [claim], issuedAt, key: evidence });
      }
      if (delegation) backing.push({ ...delegation, key: reply.signedBy });
      delegation = {
        name: wordOn(asked, about, question.purpose),
        claims: question.claimTypes.length ? question.claimTypes : [ANY_CLAIM],
        issuedAt: reply.issuedAt,
        key: STANDING,
      };
      backing.push(delegation);
      const current = currentKeys(reply, readAt);
      const listed = current.filter(({ kid }) => !vetoed(about, kid));
      if (answer && question.role !== "actor") {
        const selected = question.kid || listed[0]?.kid;
        if (selected && listed.some(({ kid }) => kid === selected))
          backing.push({ ...delegation, key: selected });
      }
      // Losing even one claim of one purpose ends the entire reply, including on first sight.
      if (
        stillBacked(backing, words) !== backing ||
        backing.some((item) => answers.ends(item).length)
      ) {
        // An older answer already ended this reply, so it decides nothing.
        observation.stopped = { at: about, why: "down", under: evidence };
        step(asked, "reply", "superseded", facts);
        return failed();
      }
      step(asked, "reply", answer ? "authorized" : "delegates", facts);
      rootKey ??= usable.find(({ kid }) => kid === reply.signedBy);
      expires = earliest(expires, reply.expiresAt, rootKey?.validUntil);
      if (answer)
        return {
          found: "accepted",
          answer: {
            verdict: "pass",
            root: { id: root.root, kind, ...(rootKey && { key: rootKey.kid }) },
            entry: root,
            ...(rootKey && { rootKey }),
            path,
            news,
            backing,
            answered: listed,
            ...(current.length && !listed.length && { allKeysBlocked: true as const }),
            ...(expires === undefined ? {} : { expires }),
          },
        };
      // With every current key blocked, the register is blocked and its reply is not bad evidence.
      if (current.length && !listed.length) return blocked(about, evidence);
      received = overlap(received, reply.allows);
      keys = listed;
      under = evidence;
      asked = about;
    }
  } catch (error) {
    if (!(error instanceof LookupNotMade)) throw error;
    const limited = error.why === "limited" && { limited: true as const };
    observation.stopped = { at: asked, why: "down", ...limited };
    step(asked, asking, "unreachable");
    return failed(error.why);
  }
}
