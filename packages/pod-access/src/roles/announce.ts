// AUTHORED-BY Claude Opus 5.5
// SDK-APP-07 delivery for role changes: after a batch's writes, announce each new or changed
// WebID role on an applied resource through the LDN notifier. Delivery never affects the writes.
import { type Notify, shareNotification } from "../notify.js";
import type { AgentRef, GrantMutationOptions, Role, ShareDelivery } from "./types.js";

/** A role an agent newly holds on a resource after a write; announced only when requested. */
export interface Announcement {
  url: string;
  agent: string;
  role: Role;
}

/** Only a WebID can receive an LDN notification; public, group and app selectors cannot. */
export function announceable(
  agent: AgentRef,
  actor: string | undefined,
): agent is {
  type: "webid";
  id: string;
} {
  return agent.type === "webid" && agent.id !== actor;
}

/**
 * Callers invoke this only when `notify` was requested.
 * Deliver one share notification per (agent, resource) for resources whose writes completed.
 * Runs after every write of the batch; a notifier that throws is recorded as a network failure.
 * The notifier is always the caller's: no default is built from the pod transport, which could
 * carry the session's credentials to recipient-chosen origins.
 */
export async function deliver(
  announcements: readonly Announcement[],
  applied: readonly string[],
  options: Pick<GrantMutationOptions, "message" | "webId" | "notifier">,
): Promise<ShareDelivery[]> {
  const done = new Set(applied);
  const seen = new Set<string>();
  const pending = announcements.filter((a) => {
    const key = JSON.stringify([a.agent, a.url]);
    if (!done.has(a.url) || a.agent === options.webId || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  if (pending.length === 0) return [];
  const notifier = options.notifier as Notify;
  const deliveries: ShareDelivery[] = [];
  for (const { url, agent, role } of pending) {
    let result: ShareDelivery["result"];
    try {
      result = await notifier(agent, {
        ...shareNotification(url, role),
        ...(options.message !== undefined && { content: options.message }),
        actor: options.webId,
      });
    } catch {
      result = { delivered: false, inbox: null, reason: "network" };
    }
    deliveries.push({ url, agent, role, result });
  }
  return deliveries;
}

/** `notify: true` needs an explicit notifier; refused before any I/O. */
export function requireNotifier(options: Pick<GrantMutationOptions, "notify" | "notifier">): void {
  if (options.notify === true && options.notifier === undefined)
    throw new TypeError("notify: true needs a notifier (createNotify from ./notify)");
}
