// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { type ChangeEvent, createNotifications, type Subscription } from "@jeswr/pod-notifications";
import { container, etag, text } from "./case-helpers.js";
import { ConformanceGap } from "./harness.js";
import { serviceAbsent } from "./optional-cases.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

const SOLID_NOTIFICATIONS = "https://www.w3.org/ns/solid/notification/v1";
const LWS_CONTEXT = "https://www.w3.org/ns/lws/v1";

/** A minimal, protocol-appropriate subscription request for `topic`. */
export function probeSubscription(
  protocol: "solid" | "lws",
  topic: string,
): { contentType: string; body: string } {
  return protocol === "lws"
    ? {
        // LWS's JSON subscription request, as `@jeswr/pod-notifications` sends it.
        contentType: "application/lws+json",
        body: JSON.stringify({
          "@context": [LWS_CONTEXT],
          type: "https://jeswr.org/ns/solid-sd#SseSubscription",
          topic: [topic],
          expires: new Date(Date.now() + 60_000).toISOString(),
        }),
      }
    : {
        contentType: "application/ld+json",
        body: JSON.stringify({
          "@context": [SOLID_NOTIFICATIONS],
          type: "WebSocketChannel2023",
          topic,
        }),
      };
}

/** Statuses by which a subscription service rejects a request it parsed. */
const REFUSED_BODY = [400, 415, 422];

/**
 * Probe the target's trusted subscription route with a real subscription request in the
 * target's protocol, bypassing the SDK's advertisement-driven plan. 2xx and 400/415/422 show a
 * service; only 404/405/410/501 establish absence.
 */
export const notifyProbe: SupportProbe = async (target) => {
  const endpoint = target.serviceEndpoints?.notifications;
  assert(endpoint && target.storage.isWithinStorage(endpoint), "Missing notification probe route");
  const request = probeSubscription(target.storage.protocol, target.root);
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": request.contentType },
    body: request.body,
  });
  await response.body?.cancel();
  // A route that validates and refuses this request body (for example a webhook-only service
  // asked for SSE) exists: that is presence, not a failed absence check.
  if (response.ok || REFUSED_BODY.includes(response.status)) return true;
  return serviceAbsent(response.status);
};

/** Resolve with the first event matching `predicate`, or reject after `timeoutMs`. */
export function nextEvent(
  subscription: Subscription,
  predicate: (event: ChangeEvent) => boolean,
  timeoutMs: number,
): Promise<ChangeEvent> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error("Notification not received in time"));
    }, timeoutMs);
    const stop = subscription.on("change", (event) => {
      if (!predicate(event)) return;
      clearTimeout(timer);
      stop();
      resolve(event);
    });
  });
}

/** Resolve once the subscription is live; reject on close or after `timeoutMs`. */
export function live(subscription: Subscription, timeoutMs: number): Promise<void> {
  if (subscription.state === "live") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error("Subscription did not become live"));
    }, timeoutMs);
    const stop = subscription.on("state", (state) => {
      if (state !== "live" && state !== "closed") return;
      clearTimeout(timer);
      stop();
      if (state === "live") resolve();
      else reject(new Error("Subscription closed before becoming live"));
    });
  });
}

/** The SDK client factory; scenarios always use `createNotifications` (tests may script one). */
export type NotificationsFactory = typeof createNotifications;

/** Push subscription with polling disabled, so a missing push channel cannot pass silently. */
export async function pushSubscription(
  target: RunningTarget,
  topics: readonly string[],
  depth: "resource" | "members",
  factory: NotificationsFactory = createNotifications,
): Promise<Subscription> {
  const channels = target.storage.features.liveUpdates.detail?.channels ?? [];
  // A webhook needs a relay inbox the harness does not run yet: a stable, named gap rather
  // than a generic failure when it is the only channel the target offers.
  if (channels.length > 0 && channels.every((channel) => channel === "webhook"))
    throw new ConformanceGap("sdk-gap:notify-relay");
  const client = factory({
    fetch: target.fetch,
    storage: target.storage,
    allowInsecureLoopback: true,
  });
  assert.notEqual(client.plan().channel, "poll", "An advertised push channel must be selected");
  const subscription = await client.subscribe(topics, { depth, pollIntervalMs: 0 });
  try {
    await live(subscription, 10_000);
  } catch (error) {
    await subscription.close();
    throw error;
  }
  return subscription;
}

/** SC-NOTIFY over a notifications client factory. */
export function notifyScenarios(
  factory: NotificationsFactory = createNotifications,
): readonly ConformanceCase[] {
  const containerEvents: ConformanceCase = {
    id: "SC-NOTIFY-container-events",
    requires: ["liveUpdates"],
    checks: { liveUpdates: notifyProbe },
    async run(target) {
      const parent = await container(target, "notify-container");
      const subscription = await pushSubscription(target, [parent], "members", factory);
      try {
        assert.notEqual(subscription.channel, "poll");
        const created = nextEvent(
          subscription,
          (event) => event.object === parent || event.object.startsWith(parent),
          10_000,
        );
        const child = await text(target.storage, parent, "created.txt");
        const event = await created;
        assert.notEqual(event.via, "poll");
        assert(["Create", "Add", "Update"].includes(event.type));
        assert(event.object === parent || event.object === child.url);
      } finally {
        await subscription.close();
      }
      assert.equal(subscription.state, "closed");
    },
  };

  const resourceEvents: ConformanceCase = {
    id: "SC-NOTIFY-resource-update-delete",
    requires: ["liveUpdates"],
    checks: { liveUpdates: notifyProbe },
    async run(target) {
      const parent = await container(target, "notify-resource");
      const item = await text(target.storage, parent);
      const subscription = await pushSubscription(target, [item.url], "resource", factory);
      try {
        const updated = nextEvent(
          subscription,
          (event) => event.object === item.url && event.type === "Update",
          10_000,
        );
        await target.storage.write(item.url, "second draft", {
          contentType: "text/plain",
          ifMatch: await etag(target.storage, item.url),
        });
        assert.equal((await updated).object, item.url);
        const deleted = nextEvent(
          subscription,
          (event) => event.object === item.url && event.type === "Delete",
          10_000,
        );
        await target.storage.delete(item.url, { ifMatch: await etag(target.storage, item.url) });
        assert.equal((await deleted).type, "Delete");
      } finally {
        await subscription.close();
      }
    },
  };

  return [containerEvents, resourceEvents];
}

export const notifyCases: readonly ConformanceCase[] = notifyScenarios();
