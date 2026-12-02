// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import { type ChangeEvent, createNotifications, type Subscription } from "@jeswr/pod-notifications";
import { container, etag, text } from "./case-helpers.js";
import { serviceAbsent } from "./optional-cases.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

const SOLID_NOTIFICATIONS = "https://www.w3.org/ns/solid/notification/v1";

/**
 * Probe the target's trusted subscription route with a real subscription request, bypassing
 * the SDK's advertisement-driven plan. Only 404/405/410/501 establish absence.
 */
export const notifyProbe: SupportProbe = async (target) => {
  const endpoint = target.serviceEndpoints?.notifications;
  assert(endpoint && target.storage.isWithinStorage(endpoint), "Missing notification probe route");
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": "application/ld+json" },
    body: JSON.stringify({
      "@context": [SOLID_NOTIFICATIONS],
      type: "WebSocketChannel2023",
      topic: target.root,
    }),
  });
  await response.body?.cancel();
  return response.ok ? true : serviceAbsent(response.status);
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
