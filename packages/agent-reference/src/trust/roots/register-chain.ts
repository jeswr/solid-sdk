// AUTHORED-BY Codex GPT-6.2 Sol
// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/** register-chain 0.2. Verify each reply before using its keys or asking the next issuer. */
import { type Digest, digestBytes } from "../../core/canonical.js";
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
import type { AnswerInUse, SignedAnswer, SignedAnswers } from "../signed-answers.js";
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
import { documentAddress, webIdKeys } from "./webid-document.js";

/** Stands for "anything at all" where a question names no kind of claim. */
const ANY_CLAIM = "*";
/** Listed with the keys of every answer that authorizes, so an answer that does not ends it. */
const STANDING = "authorized";

export interface LookupContext {
  readonly roots: readonly AcceptedRoot[];
  readonly requiresRegister?: boolean;
  readonly policy: TrustPolicy;
  readonly profile: RootProfile;
  readonly dereference: Dereference;
  readonly at: string;
  /** The replies already known. Read only: a lookup reports its own as news. */
  readonly answers: Pick<SignedAnswers, "ends">;
}

/** An authority answer with what the rest of the lookup needs from it. */
export interface Authority extends AuthorityAnswer {
  /** The entry of the store that the answer rests on. */
  readonly entry?: AcceptedRoot;
  /** The root's key that signed its delegation. */
  readonly rootKey?: PublicKeyRecord;
  readonly expires?: string;
  /** A register's answer about the party: the keys it lists, and what using one rests on. */
  readonly answered?: {
    readonly issuer: Iri;
    readonly keys: readonly FederationKey[];
    readonly using: (kid: string) => AnswerInUse;
  };
  readonly backing: readonly AnswerInUse[];
  readonly news: readonly SignedAnswer[];
  readonly notMade?: NotMade;
  readonly downRoot?: Iri;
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

export const covers = ({ purposes, claimTypes }: ReplyScope, question: RootQuestion) =>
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

/** `invalid`: it does not verify or is not this issuer's. `not-current`: it or its key is not. */
async function readReply(
  jwt: string,
  issuer: Iri,
  keys: readonly FederationKey[],
  at: string,
): Promise<Reply | "invalid" | "not-current"> {
  try {
    const admitted = await admitRegisterReply(jwt, keys, at);
    if ("refused" in admitted) return admitted.refused === "invalid" ? "invalid" : "not-current";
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
    return {
      issuer,
      about,
      ...(status === undefined ? {} : { status }),
      stated,
      allows,
      keys: admitted.keys,
      signedBy: kid,
      evidence: digestBytes(jwt),
      issuedAt: instant(node.number("iat") as number),
      expiresAt: instant(Math.min(node.number("exp") as number, signer?.exp ?? Infinity)),
    };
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
function bears(reply: Reply, question: RootQuestion): boolean {
  if (reply.status === "authorized") return covers(reply.allows, question);
  const { purposes, claimTypes } = reply.stated;
  return (
    (!purposes.length || purposes.includes(question.purpose)) &&
    (!claimTypes.length ||
      !question.claimTypes.length ||
      claimTypes.some((type) => question.claimTypes.includes(type)))
  );
}

/** Names for an issuer's word on a subject, and on who answers about a party. */
const wordOn = (issuer: Iri, subject: Iri, purpose: string) =>
  digestBytes(JSON.stringify(["word", issuer, subject, purpose]));
const whoAnswers = (issuer: Iri, party: Iri, purpose: string) =>
  digestBytes(JSON.stringify(["who-answers", issuer, party, purpose]));

const revisionOf = (issuer: Iri, party: Iri) =>
  digestBytes(JSON.stringify(["revision", issuer, party]));

/** A refusal that leaves a dimension empty speaks for all of it. */
function shares(a: Reply, b: Reply, field: keyof ReplyScope): boolean {
  const first = a.stated[field];
  const second = b.stated[field];
  return (
    (!first.length && a.status !== "authorized") ||
    (!second.length && b.status !== "authorized") ||
    first.some((item) => second.includes(item))
  );
}

function latestIssue(replies: readonly Reply[]): string {
  let latest = (replies[0] as Reply).issuedAt;
  for (const { issuedAt } of replies) if (instantBefore(latest, issuedAt)) latest = issuedAt;
  return latest;
}

/** A later reply that overlaps an older one replaces it in full, including what it drops. */
function revision(name: string, replies: readonly Reply[]): SignedAnswer {
  const keys = replies
    .filter(
      (reply) =>
        !replies.some(
          (later) =>
            instantBefore(reply.issuedAt, later.issuedAt) &&
            shares(reply, later, "purposes") &&
            shares(reply, later, "claimTypes"),
        ),
    )
    .map(({ evidence }) => evidence);
  return { name, claims: [ANY_CLAIM], issuedAt: latestIssue(replies), keys };
}

/** What a reply says within what its issuer may speak about. The rest is not its to say. */
function newsOf(reply: Reply, party: Iri, received: ReplyScope, at: string): SignedAnswer[] {
  const authorized = reply.status === "authorized";
  const { purposes, claimTypes } = authorized ? reply.allows : reply.stated;
  const scope = overlap(received, {
    purposes: authorized || purposes.length ? purposes : received.purposes,
    claimTypes: authorized || claimTypes.length ? claimTypes : received.claimTypes,
  });
  const claims = [...scope.claimTypes, ANY_CLAIM];
  const { issuer, about, issuedAt } = reply;
  return scope.purposes.flatMap((purpose) => [
    {
      name: wordOn(issuer, about, purpose),
      claims,
      issuedAt,
      ...(authorized && { keys: [STANDING, ...currentKeys(reply, at).map(({ kid }) => kid)] }),
    },
    // Only a reply that names who answers replaces an earlier one that named someone else.
    ...(authorized
      ? [{ name: whoAnswers(issuer, party, purpose), claims, issuedAt, keys: [about] }]
      : []),
  ]);
}

export async function verifyRegisterChain(
  root: AcceptedRoot,
  question: RootQuestion,
  { policy, profile, dereference, at, answers }: LookupContext,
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
      downRoot: root.root,
      ...(notMade && { notMade }),
    });
  const blocked = (issuer: Iri) => {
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
    const accepted = own?.keys.filter(
      ({ kid }) => root.onlyKey === undefined || kid === root.onlyKey,
    );
    if (!own || !accepted?.length) {
      step(root.root, "document", own ? "no-such-key" : "invalid", {
        ...(own && { evidence: own.digest }),
      });
      return invalid();
    }
    const usable = accepted.filter(({ kid }) => !vetoed(root.root, kid));
    if (!usable.length) return blocked(root.root);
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
    let above: ReplyScope | undefined;
    let expires: string | undefined = root.expiresAt;
    let rootKey: (PublicKeyRecord & { validUntil?: string }) | undefined;
    let using: ((kid: string) => AnswerInUse) | undefined;
    const visited = new Set<Iri>([root.root]);
    let remaining = REGISTER_REPLY_LIMIT;
    for (;;) {
      if (!remaining) {
        step(asked, "reply", "too-many-replies");
        return failed();
      }
      asking = "reply";
      const statements = [...new Set(await dereference.replies(asked, question.party))];
      if (statements.length > remaining) {
        step(asked, "reply", "too-many-replies");
        return failed();
      }
      remaining -= statements.length;
      const read = await Promise.all(
        statements.map((statement) => readReply(statement, asked, keys, at)),
      );
      if (read.includes("invalid")) {
        step(asked, "reply", "invalid");
        return invalid();
      }
      const replies = read.filter((reply): reply is Reply => typeof reply !== "string");
      const name = revisionOf(asked, question.party);
      if (replies.length) news.push(revision(name, replies));
      for (const reply of replies) news.push(...newsOf(reply, question.party, received, at));

      // The issuer's word about the party itself goes before its word about who else to ask.
      const direct = replies.filter(({ about }) => about === question.party);
      const bearing = (direct.length ? direct : replies).filter((reply) => bears(reply, question));
      if (!bearing.length) {
        if (direct.length) {
          for (const reply of direct) step(asked, "reply", "outside-scope", evidenceOf(reply));
          return end("refused", "fail", "source-not-authoritative");
        }
        // One that is not current may be all that the issuer had to say about this.
        if (replies.length < read.length) {
          step(asked, "reply", "not-current");
          return failed();
        }
        if (!replies.length) step(asked, "reply", "no-entry");
        for (const reply of replies) step(asked, "reply", "outside-scope", evidenceOf(reply));
        return { found: "absent" };
      }
      const lastSaid = latestIssue(bearing);
      const last = bearing.filter(({ issuedAt }) => issuedAt === lastSaid);
      // Of two answers signed at one time, the one that takes away wins. Two that give differ.
      const reply = last.find(({ status }) => status !== "authorized") ?? (last[0] as Reply);
      const facts = evidenceOf(reply);
      if (reply.status !== "authorized") {
        step(asked, "reply", reply.status ?? "no-status", facts);
        const delegation = reply.about !== question.party && reply.status !== undefined;
        return end("refused", "fail", delegation ? "status-withdrawn" : "source-not-authoritative");
      }
      if (last.length > 1) {
        for (const conflict of last) step(asked, "reply", "contradictory", evidenceOf(conflict));
        return end("undecided", "indeterminate", "indeterminate-policy");
      }
      const answer = reply.about === question.party;
      // TA-3: whoever received a delegation cannot pass on more than it got.
      if (!answer && above && !within(reply.stated, above)) {
        step(asked, "reply", "wider-than-received", facts);
        return invalid();
      }
      if (
        visited.has(reply.about) ||
        !isRootIdentifier(reply.about) ||
        !reply.about.startsWith("https:")
      ) {
        step(asked, "reply", "invalid", facts);
        return invalid();
      }
      if (vetoed(reply.about)) return blocked(reply.about);
      const claims = question.claimTypes.length ? question.claimTypes : [ANY_CLAIM];
      const { about, issuedAt } = reply;
      const resting = (name: string, key: string): AnswerInUse => ({ name, claims, issuedAt, key });
      const word = wordOn(asked, about, question.purpose);
      backing.push(
        {
          name,
          claims: [ANY_CLAIM],
          issuedAt,
          key: reply.evidence,
        },
        ...(using ? [using(reply.signedBy)] : []),
        resting(whoAnswers(asked, question.party, question.purpose), about),
        resting(word, STANDING),
      );
      if (backing.some((item) => answers.ends(item).length)) {
        step(asked, "reply", "superseded", facts);
        return failed();
      }
      using = (kid) => resting(word, kid);
      step(asked, "reply", answer ? "authorized" : "delegates", facts);
      rootKey ??= usable.find(({ kid }) => kid === reply.signedBy);
      const listed = currentKeys(reply, at).filter(({ kid }) => !vetoed(about, kid));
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
            answered: { issuer: asked, keys: listed, using },
            ...(expires === undefined ? {} : { expires }),
          },
        };
      visited.add(about);
      above = reply.allows;
      received = overlap(received, reply.allows);
      keys = listed;
      asked = about;
    }
  } catch (error) {
    if (!(error instanceof LookupNotMade)) throw error;
    step(asked, asking, "unreachable");
    return failed(error.why);
  }
}
