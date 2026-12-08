// AUTHORED-BY Claude Opus 5.5
import { compareUniqueId } from "./validation";

/**
 * Threads (reply to a message). A reply names its parent with `inReplyTo`; a reply to a reply
 * joins the root's thread, as in Slack, so a thread is always one level deep. Only messages in
 * the given list are known: a reply whose root is not loaded stays in the main timeline.
 */
export interface ThreadMessage {
  readonly id: string;
  readonly inReplyTo?: string | undefined;
  readonly published?: string | undefined;
  readonly author?: string | undefined;
  readonly deleted?: boolean | undefined;
}

export interface ThreadSummary {
  /** Replies that are not deleted. */
  readonly count: number;
  /** The newest reply's publication time, if any reply has one. */
  readonly lastReply: string | undefined;
  /** Distinct reply authors, in order of first reply. */
  readonly authors: readonly string[];
}

/** Chains longer than this are treated as unresolved, so hostile data cannot loop or spin. */
export const MAX_THREAD_DEPTH = 32;

function byTime(a: ThreadMessage, b: ThreadMessage): number {
  return (a.published ?? "").localeCompare(b.published ?? "") || compareUniqueId(a.id, b.id);
}

/** The root of each reply whose chain resolves to a loaded message that is not itself a reply. */
export function threadRoots(messages: readonly ThreadMessage[]): Map<string, string> {
  const byId = new Map(messages.map((message) => [message.id, message]));
  const roots = new Map<string, string>();
  for (const message of messages) {
    let parent = message.inReplyTo;
    let depth = 0;
    while (parent !== undefined && parent !== message.id && depth < MAX_THREAD_DEPTH) {
      const found = byId.get(parent);
      if (!found) break;
      if (found.inReplyTo === undefined) {
        roots.set(message.id, found.id);
        break;
      }
      parent = found.inReplyTo;
      depth++;
    }
  }
  return roots;
}

/** Messages for the main timeline: everything except replies whose thread root is loaded. */
export function mainTimeline<T extends ThreadMessage>(messages: readonly T[]): T[] {
  const roots = threadRoots(messages);
  return messages.filter((message) => !roots.has(message.id));
}

/** Reply counts by root message ID; roots with no reply are absent. */
export function threadSummaries(messages: readonly ThreadMessage[]): Map<string, ThreadSummary> {
  const roots = threadRoots(messages);
  const replies = new Map<string, ThreadMessage[]>();
  for (const message of messages) {
    const root = roots.get(message.id);
    if (root === undefined) continue;
    replies.set(root, [...(replies.get(root) ?? []), message]);
  }
  const result = new Map<string, ThreadSummary>();
  for (const [root, list] of replies) {
    const live = list.filter((message) => !message.deleted).sort(byTime);
    if (!live.length) continue;
    result.set(root, {
      count: live.length,
      lastReply: live.findLast((message) => message.published !== undefined)?.published,
      authors: [
        ...new Set(
          live.flatMap((message) => (message.author === undefined ? [] : [message.author])),
        ),
      ],
    });
  }
  return result;
}

/** The root followed by its replies (deleted ones included, to keep their place), oldest first. */
export function threadMessages<T extends ThreadMessage>(messages: readonly T[], root: string): T[] {
  const roots = threadRoots(messages);
  const head = messages.find((message) => message.id === root);
  if (!head || head.inReplyTo !== undefined) return [];
  return [head, ...messages.filter((message) => roots.get(message.id) === root).sort(byTime)];
}
