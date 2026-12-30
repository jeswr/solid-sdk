// AUTHORED-BY Claude Opus 5.6 (sst-ans.338)
import { instantAtOrBefore, instantBefore } from "../../core/schema.js";
import type { AcceptedRoot } from "./entry.js";
import type { RootQuestion } from "./question.js";
import {
  type Authority,
  covers,
  type LookupContext,
  verifyRegisterChain,
  type Walk,
} from "./register-chain.js";

export type { Authority, LookupContext } from "./register-chain.js";
export { earliest } from "./register-chain.js";

type RouteQuestion = Pick<RootQuestion, "party" | "purpose" | "claimTypes" | "actions">;

/** Whether the principal accepted this root for all of what is asked, now. */
function rootCovers(root: AcceptedRoot, question: RouteQuestion, at: string): boolean {
  return (
    question.claimTypes.length + question.actions.length > 0 &&
    instantAtOrBefore(root.addedAt, at) &&
    instantBefore(at, root.expiresAt) &&
    covers(root, question) &&
    question.actions.every((action) => root.actions.includes(action))
  );
}

/** Direct first, then the other roots in store order. Keep out-of-scope routes for the trace. */
export function routesFor(
  question: RouteQuestion,
  context: Pick<LookupContext, "roots" | "requiresRegister" | "at">,
) {
  const direct = context.requiresRegister
    ? []
    : context.roots.filter(({ kind, root }) => kind === "direct-party" && root === question.party);
  // Nobody answers for themselves, so a register that is the party is asked about elsewhere.
  const others = context.roots.filter(
    ({ kind, root }) => kind !== "direct-party" && root !== question.party,
  );
  return [...direct, ...others].map((root) => ({
    root,
    inScope: rootCovers(root, question, context.at),
  }));
}

/** What a route can come to. A block refuses too. */
export type RouteWord = "absent" | "refused" | "accepted" | "conflict" | "invalid" | "down";

/** The first route that answers decides. After one that could not be followed, a later one
 * can only refuse (TA-10). Until a route decides, the last one to `wait` stands. */
export function afterRoute(word: RouteWord, waiting: boolean): "decides" | "waits" | "next" {
  if (word === "absent") return "next";
  if (word === "refused") return "decides";
  // A later grant cannot fill the gap. A conflict still bars reuse during the outage.
  if (waiting) return word === "conflict" ? "waits" : "next";
  return word === "down" ? "waits" : "decides";
}

const wordOf = (route: Awaited<ReturnType<typeof verifyRegisterChain>>): RouteWord => {
  if (route.found !== "undecided") return route.found;
  const { reason } = route.answer;
  if (reason === "lookup-failed") return "down";
  return reason === "indeterminate-policy" ? "conflict" : "invalid";
};

export async function resolveAuthority(
  question: RootQuestion,
  context: LookupContext,
): Promise<Authority> {
  const walk: Walk = { path: [], news: [] };
  let undecided: Authority | undefined;
  for (const { root, inScope } of routesFor(question, context)) {
    if (!inScope) {
      walk.path.push({
        at: root.root,
        kind: "accepted-root",
        says: "outside-scope",
        verifiedAt: context.at,
        expiresAt: root.expiresAt,
      });
      continue;
    }
    const route = await verifyRegisterChain(root, question, context, walk);
    if (route.found === "absent") continue;
    const next = afterRoute(wordOf(route), undecided !== undefined);
    if (next === "decides") return route.answer;
    if (next === "waits") undecided = route.answer;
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
