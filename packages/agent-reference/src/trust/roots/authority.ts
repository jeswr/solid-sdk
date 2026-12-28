// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
/**
 * Is this party accepted for this purpose, kind of claim and action (TA-3, TA-5, TA-10)? The walk
 * starts from a root that the principal accepted and verifies each reply before it follows it.
 */
import { digestBytes } from "../../core/canonical.js";
import { instantAtOrBefore, instantBefore } from "../../core/schema.js";
import type { Iri } from "../../core/types.js";
import type { PublicKeyRecord } from "../../mechanisms/jws.js";
import type { FederationKey } from "../../wire/federation.js";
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
import { currentKeys, overlap, type Reply, type ReplyScope, readReply, within } from "./replies.js";
import type { RootProfile } from "./settings.js";
import { documentAddress, webIdKeys } from "./webid-document.js";

export interface LookupContext {
  readonly roots: readonly AcceptedRoot[];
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

const MAX_REPLIES_AT_ONCE = 8;
/** Stands for "anything at all" where a question names no kind of claim. */
const ANY_CLAIM = "*";
/** Listed with the keys of every answer that authorizes, so an answer that does not ends it. */
const STANDING = "authorized";

export const earliest = (...ends: readonly (string | undefined)[]): string | undefined =>
  ends.reduce(
    (first, end) =>
      end !== undefined && (first === undefined || instantBefore(end, first)) ? end : first,
    undefined,
  );

const covers = ({ purposes, claimTypes }: ReplyScope, question: RootQuestion) =>
  purposes.includes(question.purpose) &&
  question.claimTypes.every((type) => claimTypes.includes(type));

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

type Route =
  | { readonly found: "accepted" | "refused" | "undecided"; readonly answer: Authority }
  | { readonly found: "absent" };

interface Walk {
  readonly path: RootStep[];
  readonly news: SignedAnswer[];
}

/** Whether the principal accepted this root for all of what is asked, now. */
export function rootCovers(root: AcceptedRoot, question: RootQuestion, at: string): boolean {
  return (
    question.claimTypes.length + question.actions.length > 0 &&
    instantAtOrBefore(root.addedAt, at) &&
    instantBefore(at, root.expiresAt) &&
    covers(root, question) &&
    question.actions.every((action) => root.actions.includes(action))
  );
}

async function follow(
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
          expires: root.expiresAt,
        },
      };

    let keys: readonly FederationKey[] = usable.map(({ kid, alg, publicJwk, validUntil }) => ({
      kid,
      alg,
      publicJwk,
      ...(validUntil === undefined ? {} : { exp: Math.floor(Date.parse(validUntil) / 1000) }),
    }));
    let received: ReplyScope = root;
    let above: ReplyScope | undefined;
    let expires: string | undefined = root.expiresAt;
    let rootKey: PublicKeyRecord | undefined;
    let using: ((kid: string) => AnswerInUse) | undefined;
    const visited = new Set<Iri>([root.root]);
    for (let count = 1; ; count++) {
      if (count > profile.replies) {
        step(asked, "reply", "too-many-replies");
        return failed();
      }
      const statements = [...new Set(await dereference.replies(asked, question.party))];
      if (statements.length > MAX_REPLIES_AT_ONCE) {
        step(asked, "reply", "invalid");
        return invalid();
      }
      const read = await Promise.all(
        statements.map((statement) => readReply(statement, asked, keys, at)),
      );
      if (read.includes("invalid")) {
        step(asked, "reply", "invalid");
        return invalid();
      }
      const replies = read.filter((reply): reply is Reply => typeof reply !== "string");
      for (const reply of replies) news.push(...newsOf(reply, question.party, received, at));

      // The issuer's word about the party itself goes before its word about who else to ask.
      const direct = replies.filter(({ about }) => about === question.party);
      const bearing = (direct.length ? direct : replies).filter((reply) => bears(reply, question));
      if (!bearing.length) {
        if (direct.length) {
          step(asked, "reply", "outside-scope", { about: question.party });
          return end("refused", "fail", "source-not-authoritative");
        }
        // One that is not current may be all that the issuer had to say about this.
        if (replies.length < read.length) {
          step(asked, "reply", "not-current");
          return failed();
        }
        step(asked, "reply", replies.length ? "outside-scope" : "no-entry");
        return { found: "absent" };
      }
      let lastSaid = (bearing[0] as Reply).issuedAt;
      for (const { issuedAt } of bearing)
        if (instantBefore(lastSaid, issuedAt)) lastSaid = issuedAt;
      const last = bearing.filter(({ issuedAt }) => issuedAt === lastSaid);
      // Of two answers signed at one time, the one that takes away wins. Two that give differ.
      const reply = last.find(({ status }) => status !== "authorized") ?? (last[0] as Reply);
      const facts = {
        about: reply.about,
        evidence: reply.evidence,
        signedBy: reply.signedBy,
        issuedAt: reply.issuedAt,
        expiresAt: reply.expiresAt,
      };
      if (reply.status !== "authorized") {
        step(asked, "reply", reply.status ?? "no-status", facts);
        const delegation = reply.about !== question.party && reply.status !== undefined;
        return end("refused", "fail", delegation ? "status-withdrawn" : "source-not-authoritative");
      }
      if (last.length > 1) {
        step(asked, "reply", "contradictory");
        return end("undecided", "indeterminate", "indeterminate-policy");
      }
      const answer = reply.about === question.party;
      // TA-3: whoever received a delegation cannot pass on more than it got.
      if (!answer && above && !within(reply.stated, above)) {
        step(asked, "reply", "wider-than-received", facts);
        return invalid();
      }
      if (visited.has(reply.about) || !isRootIdentifier(reply.about)) {
        step(asked, "reply", "invalid", facts);
        return invalid();
      }
      if (vetoed(reply.about)) return blocked(reply.about);
      const claims = question.claimTypes.length ? question.claimTypes : [ANY_CLAIM];
      const { about, issuedAt } = reply;
      const resting = (name: string, key: string): AnswerInUse => ({ name, claims, issuedAt, key });
      const word = wordOn(asked, about, question.purpose);
      backing.push(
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
      expires = earliest(expires, reply.expiresAt);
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
    step(asked, "document", "unreachable");
    return failed(error.why);
  }
}

/**
 * Ask the routes in their order: the party itself where the principal accepted it, then the other
 * roots as they stand in the store. The first that answers decides. After a route that could not be
 * followed, a later one can only refuse (TA-10).
 */
export async function resolveAuthority(
  question: RootQuestion,
  context: LookupContext,
): Promise<Authority> {
  const walk: Walk = { path: [], news: [] };
  const direct = context.roots.filter(
    ({ kind, root }) => kind === "direct-party" && root === question.party,
  );
  // Nobody answers for themselves, so a register that is the party is asked about elsewhere.
  const others = context.roots.filter(
    ({ kind, root }) => kind !== "direct-party" && root !== question.party,
  );
  let undecided: Authority | undefined;
  for (const root of [...direct, ...others]) {
    if (!rootCovers(root, question, context.at)) {
      walk.path.push({
        at: root.root,
        kind: "accepted-root",
        says: "outside-scope",
        verifiedAt: context.at,
        expiresAt: root.expiresAt,
      });
      continue;
    }
    const route = await follow(root, question, context, walk);
    if (route.found === "absent") continue;
    if (route.found === "refused") return route.answer;
    if (undecided) continue;
    if (route.found === "accepted") return route.answer;
    // Only a route that could not be reached leaves room for a later one to refuse.
    if (route.answer.reason !== "lookup-failed") return route.answer;
    undecided = route.answer;
  }
  return (
    undecided ?? {
      verdict: "fail",
      reason: "source-unknown",
      path: walk.path,
      news: walk.news,
      backing: [],
    }
  );
}
