// AUTHORED-BY Claude Opus 5.6
/**
 * The ranges of its record that an agent filed with a forum, read from what it filed
 * (AC-4a, "Open claims").
 */
import { digestOf } from "../core/canonical.js";
import { decodeCompactPayload } from "../wire/inspect.js";
import { forumAnswerSchema, forumClaimSchema, recordSegmentSchema } from "./forum.js";

/** The part of a `record-range-filed` entry that the filed request states. */
export interface FiledRequest {
  readonly case: string;
  readonly conversation: string;
  readonly from: number;
  readonly through: number;
  readonly segment: string;
}

/**
 * A claim or an answer that the host filed with a forum before the agent stated a record policy,
 * and that the forum has not closed. Version 0.1 wrote no entry for the range it covers.
 */
export interface EarlierClaim {
  readonly forum: string;
  /** The signed claim or answer that was filed, as the forum was given it. */
  readonly request: string;
}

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

/** An earlier claim's range, and the hash of its last entry, which shows whose record it is of. */
export interface EarlierRange {
  readonly range: FiledRequest & { readonly forum: string };
  readonly lastHash: string;
}

/** The range an earlier claim holds. Throws unless this agent filed it about itself. */
export function earlierRange({ forum, request }: EarlierClaim, actor: string): EarlierRange {
  const { segment } = forumClaimSchema.or(forumAnswerSchema).parse(decodeCompactPayload(request));
  const filed = recordSegmentSchema.parse(decodeCompactPayload(segment));
  if (filed.actor !== actor || !filed.terminal)
    throw new Error("An earlier claim must file a range of this agent's own record");
  return { range: { ...filedRequest(request), forum }, lastHash: filed.terminal.hash };
}
