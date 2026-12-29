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

/** The first route that answers decides. After one that could not be followed, a later one
 * can only refuse (TA-10). */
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
    if (route.found === "refused") return route.answer;
    if (undecided) {
      // A later grant cannot fill the gap. A conflict still bars reuse during the outage.
      if (route.answer.reason === "indeterminate-policy") undecided = route.answer;
      continue;
    }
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
