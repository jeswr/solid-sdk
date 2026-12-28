// AUTHORED-BY Claude Opus 5.6
/**
 * The ranges of its record that an agent filed with a forum, read from what it filed
 * (AC-4a, "Open claims").
 */
import { digestOf } from "../core/canonical.js";
import type { LedgerEntry } from "../store/ledger.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { forumAnswerSchema, forumClaimSchema, recordSegmentSchema } from "./forum.js";
import { activationStatesRecordPolicy } from "./record-policy.js";

/** The part of a `record-range-filed` entry that the filed request states. */
export interface FiledRequest {
  readonly case: string;
  readonly conversation: string;
  readonly from: number;
  readonly through: number;
  readonly segment: string;
}

const FORUM_REQUESTS = new Set<unknown>(["ForumClaim", "ForumAnswer"]);

/** The range that a claim or an answer files. Throws when the request can't be read. */
export function filedRequest(jws: string): FiledRequest {
  const request = forumClaimSchema.or(forumAnswerSchema).parse(decodeCompactPayload(jws));
  const segment = recordSegmentSchema.parse(decodeCompactPayload(request.segment));
  if (!segment.terminal) throw new Error("A filed range names its terminal");
  return {
    case: request.type === "ForumClaim" ? request.id : request.case,
    conversation: segment.conversation,
    from: segment.anchor?.seq ?? 0,
    through: segment.terminal.seq,
    segment: digestOf(request.segment),
  };
}

function forumRequest(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  try {
    return FORUM_REQUESTS.has(decodeCompactPayload(value).type) ? value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The filings an agent made before it first stated a record policy. Version 0.1 wrote no
 * `record-range-filed` entry, but the decision that permitted the filing holds the request.
 * Each is given once, unless an entry for it was written since. Throws when a request made to a
 * forum can't be read, because nothing then shows which entries it covers.
 */
export function filingsBeforePolicy(
  entries: readonly LedgerEntry[],
): (FiledRequest & { readonly forum: string; readonly activity: string })[] {
  const found = new Map<string, ReturnType<typeof filingsBeforePolicy>[number]>();
  const key = (forum: unknown, claim: unknown, segment: unknown) =>
    JSON.stringify([forum, claim, segment]);
  // A decision counts once an action follows it. Without one, nothing was filed.
  let permitted: { forum: string; request: string }[] = [];
  let stated = false;
  for (const entry of entries) {
    const { record } = entry;
    if (record.producer === "core") continue;
    stated ||= activationStatesRecordPolicy(entry);
    if (record.type === "record-range-filed") {
      found.delete(key(record.forum, record.case, record.segment));
      continue;
    }
    // From then on each filing has its own entry, written before the forum was asked.
    if (stated) continue;
    if (record.type === "authorisation-decision" && record.outcome === "permit") {
      const action = record.action as
        | { recipient?: unknown; parameters?: { request?: unknown } }
        | undefined;
      const request = forumRequest(action?.parameters?.request);
      if (request === undefined) continue;
      if (typeof action?.recipient !== "string") throw new Error("A filing names its forum");
      permitted.push({ forum: action.recipient, request });
    } else if (record.type === "activity" && typeof record.id === "string") {
      for (const { forum, request } of permitted) {
        let filed: FiledRequest;
        try {
          filed = filedRequest(request);
        } catch (cause) {
          throw new Error(
            `The record can't be kept by a policy yet: entry ${entry.seq} files a range with a forum that can't be read`,
            { cause },
          );
        }
        found.set(key(forum, filed.case, filed.segment), { ...filed, forum, activity: record.id });
      }
      permitted = [];
    }
  }
  return [...found.values()];
}
