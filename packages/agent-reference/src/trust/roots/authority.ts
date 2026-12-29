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
  const direct = context.requiresRegister
    ? []
    : context.roots.filter(({ kind, root }) => kind === "direct-party" && root === question.party);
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
    const route = await verifyRegisterChain(root, question, context, walk);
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
