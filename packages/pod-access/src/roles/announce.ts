// AUTHORED-BY Claude Fable 5.2
import { createNotify, type Notify, shareNotification } from "../notify.js";
import type { Role, SetGrantsResult, ShareDelivery } from "./types.js";

/** A role newly given to (or changed for) one WebID agent on one resource. */
export interface Announcement {
  url: string;
  agent: string;
  role: Role;
}

interface AnnounceOptions {
  webId?: string | undefined;
  fetch?: typeof globalThis.fetch | undefined;
  notify?: boolean | undefined;
  message?: string | undefined;
  notifier?: Notify | undefined;
}

/** The notification summary before any delivery. */
export function notification(options: AnnounceOptions): SetGrantsResult["notification"] {
  return {
    requested: options.notify ?? false,
    delivered: false,
    deliveries: [],
    ...(options.message !== undefined ? { message: options.message } : {}),
  };
}

/**
 * Announce written shares through the SDK-APP-07 notifier. Runs only after access was written
 * and only for the resources that were applied. Delivery cannot change access or fail the
 * batch: a refused, failed or throwing delivery is recorded and the next one is attempted.
 */
export async function announce(
  result: SetGrantsResult,
  announcements: readonly Announcement[],
  options: AnnounceOptions,
): Promise<void> {
  if (options.notify !== true) return;
  const actor = options.webId;
  const sent: ShareDelivery[] = [];
  result.notification.deliveries = sent;
  const seen = new Set<string>();
  let notifier = options.notifier;
  for (const item of announcements) {
    const key = JSON.stringify([item.url, item.agent]);
    // The caller is never told about their own access, and nobody is told twice.
    if (!result.applied.includes(item.url) || item.agent === actor || seen.has(key)) continue;
    seen.add(key);
    let delivery: Pick<ShareDelivery, "delivered" | "inbox" | "reason">;
    try {
      if (notifier === undefined && actor !== undefined && options.fetch !== undefined)
        notifier = createNotify({ webId: actor, fetch: options.fetch });
      if (notifier === undefined || actor === undefined)
        delivery = { delivered: false, inbox: null, reason: "unavailable" };
      else {
        const outcome = await notifier(item.agent, {
          ...shareNotification(item.url, item.role),
          actor,
          ...(options.message !== undefined ? { content: options.message } : {}),
        });
        delivery = {
          delivered: outcome.delivered === true,
          inbox: outcome.inbox,
          ...(outcome.reason !== undefined ? { reason: outcome.reason } : {}),
        };
      }
    } catch {
      delivery = { delivered: false, inbox: null, reason: "network" };
    }
    sent.push({ ...item, ...delivery });
  }
  result.notification.delivered = sent.length > 0 && sent.every((entry) => entry.delivered);
}
