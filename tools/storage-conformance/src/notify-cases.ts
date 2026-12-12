// AUTHORED-BY Claude Opus 5.5
import assert from "node:assert/strict";
import {
  type ChangeEvent,
  createNotifications,
  type NotificationsDependencies,
  type Subscription,
  type WebSocketLike,
} from "@jeswr/pod-notifications";
import { createWebhookRelayChannel } from "@jeswr/pod-notifications/channels/webhook-relay";
import { container, etag, text } from "./case-helpers.js";
import { ConformanceGap } from "./harness.js";
import { startLoopbackRelay } from "./loopback-relay.js";
import { within } from "./observe.js";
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
export const notifyProbe: SupportProbe = async (target, observeStatus) => {
  const endpoint = target.serviceEndpoints?.notifications;
  assert(endpoint, "Missing notification probe route");
  // CSS and native LWS both host subscriptions outside the storage path. Only the
  // independent target fixture may supply this route, and only on the storage origin.
  const route = new URL(endpoint);
  assert(
    route.origin === new URL(target.root).origin &&
      !route.username &&
      !route.password &&
      !route.hash,
  );
  const request = probeSubscription(target.storage.protocol, target.root);
  const response = await target.fetch(endpoint, {
    method: "POST",
    redirect: "manual",
    headers: { "Content-Type": request.contentType },
    body: request.body,
  });
  observeStatus?.(response.status);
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
      reject(new ConformanceGap("notify-failed:delivery"));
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
      reject(new ConformanceGap("notify-failed:live-timeout"));
    }, timeoutMs);
    const stop = subscription.on("state", (state) => {
      if (state !== "live" && state !== "closed") return;
      clearTimeout(timer);
      stop();
      if (state === "live") resolve();
      else reject(new ConformanceGap("notify-failed:closed"));
    });
  });
}

/** The SDK client factory; scenarios always use `createNotifications` (tests may script one). */
export type NotificationsFactory = typeof createNotifications;

/** Enrol before mutation, including changes that arrive before the write returns its URL. */
export async function observe(
  sub: Subscription,
  operation: () => Promise<string>,
  types: ChangeEvent["type"][],
  timeoutMs = 10_000,
) {
  const seen: ChangeEvent[] = [];
  const stop = sub.on("change", (event) => seen.push(event));
  try {
    const url = await operation();
    const matches = (event: ChangeEvent) => event.object === url && types.includes(event.type);
    const event = seen.find(matches) ?? (await nextEvent(sub, matches, timeoutMs));
    assert.equal(event.via, sub.channel);
    assert.notEqual(event.via, "poll");
    return url;
  } finally {
    stop();
  }
}

/** Always exercise the SDK's real subscription lifecycle. Never allow fallback polling. */
async function withPush(
  target: RunningTarget,
  topic: string,
  depth: "resource" | "members",
  factory: NotificationsFactory,
  run: (sub: Subscription) => Promise<void>,
  forceRelay = false,
) {
  const channels = target.storage.features.liveUpdates.detail.channels;
  const webhook =
    forceRelay ||
    (channels.includes("webhook") && !channels.some((c) => c === "websocket" || c === "sse"));
  const inbox = webhook
    ? await startLoopbackRelay(target.root, target.description?.id ?? target.root)
    : undefined;
  try {
    const deps: NotificationsDependencies = {
      fetch: target.fetch,
      storage: target.storage,
      allowInsecureLoopback: true,
      relay: inbox?.relay,
    };
    const client = factory(deps);
    const planned = forceRelay ? "webhook-relay" : client.plan().channel;
    if (planned === "poll" || planned === "none") throw new ConformanceGap("notify-failed:no-push");
    const sub = forceRelay
      ? createWebhookRelayChannel({ ...deps, topics: [topic] })
      : await client.subscribe([topic], { depth, pollIntervalMs: 0 });
    try {
      await live(sub, 10_000);
      assert.equal(sub.channel, planned);
      await run(sub);
      if (inbox) assert(inbox.deliveries > 0, "The relay must have received a webhook");
    } finally {
      await sub.close();
    }
    assert.equal(sub.state, "closed");
  } finally {
    await inbox?.close();
  }
}

async function edit(target: RunningTarget, sub: Subscription, url: string) {
  await observe(sub, async () => {
    await target.storage.write(url, "second draft", {
      contentType: "text/plain",
      ifMatch: await etag(target.storage, url),
    });
    return url;
  }, ["Update"]);
}

async function remove(target: RunningTarget, sub: Subscription, url: string, membership = false) {
  await observe(
    sub,
    async () => {
      await target.storage.delete(url, { ifMatch: await etag(target.storage, url) });
      return url;
    },
    membership ? ["Delete", "Remove"] : ["Delete"],
  );
}

async function reconnect(target: RunningTarget, factory: NotificationsFactory) {
  const parent = await container(target, "notify-reconnect");
  const { url } = await text(target.storage, parent);
  const sockets: WebSocketLike[] = [];
  let posts = 0;
  let discoveries = 0;
  const instrumented: NotificationsFactory = (deps) =>
    factory({
      ...deps,
      fetch: async (input, init) => {
        const response = await deps.fetch(input, init);
        if (init?.method === "HEAD") discoveries++;
        if (init?.method === "POST" && response.ok) posts++;
        return response;
      },
      socketFactory(address, protocols) {
        const socket = new WebSocket(address, protocols) as unknown as WebSocketLike;
        sockets.push(socket);
        return socket;
      },
    });
  await withPush(target, url, "resource", instrumented, async (sub) => {
    assert.equal(sub.channel, "websocket");
    const started = Date.now();
    await edit(target, sub, url);
    const original = sockets.at(-1);
    assert(original && original.readyState === 1 && posts > 0);
    const before = posts;
    const initialDiscoveries = discoveries;
    const states: string[] = [];
    const stop = sub.on("state", (state) => states.push(state));
    let unsubscribe!: () => void;
    const resync = new Promise<Date>((resolve) => {
      unsubscribe = sub.on("resync", resolve);
    });
    try {
      const dropped = Date.now();
      original.close();
      const since = await within(resync, 10_000, "notify-failed:resync");
      assert(since.getTime() >= started && since.getTime() <= dropped);
      assert(discoveries > initialDiscoveries, "Reconnect must rediscover");
      assert(states.includes("degraded") && states.at(-1) === "live");
      assert.notEqual(sockets.at(-1), original);
      assert.equal(sockets.at(-1)?.readyState, 1);
      assert(posts > before, "Reconnect must re-subscribe");
      await remove(target, sub, url);
    } finally {
      stop();
      unsubscribe();
    }
  });
}

/** SC-NOTIFY over a notifications client factory. */
export function notifyScenarios(
  factory: NotificationsFactory = createNotifications,
): readonly ConformanceCase[] {
  const push = { requires: ["liveUpdates"], checks: { liveUpdates: notifyProbe } } as const;
  return [
    {
      ...push,
      id: "SC-NOTIFY-container-events",
      async run(target) {
        const parent = await container(target, "notify-container");
        await withPush(target, parent, "members", factory, async (sub) => {
          await observe(sub, async () => (await text(target.storage, parent)).url, [
            "Create",
            "Add",
          ]);
        });
      },
    },
    {
      ...push,
      id: "SC-NOTIFY-resource-update-delete",
      async run(target) {
        const parent = await container(target, "notify-resource");
        const { url } = await text(target.storage, parent);
        await withPush(target, url, "resource", factory, async (sub) => {
          await edit(target, sub, url);
          await remove(target, sub, url);
        });
      },
    },
    {
      ...push,
      id: "SC-NOTIFY-members-depth",
      async run(target) {
        const parent = await container(target, "notify-depth");
        const nested = await target.storage.create(parent, null, {
          kind: "container",
          name: "nested",
        });
        await withPush(target, parent, "members", factory, async (sub) => {
          const seen = new Set<string>();
          const stop = sub.on("change", (event) => seen.add(event.object));
          try {
            const add = async (folder: string) => (await text(target.storage, folder)).url;
            // Bracket the grandchild mutation with positive membership witnesses. LWS retains
            // recursive push semantics even for 'members'. Solid watches only direct children.
            const child = await observe(sub, () => add(parent), ["Create", "Add"]);
            const grandchild =
              target.storage.protocol === "lws"
                ? await observe(sub, () => add(nested.url), ["Create", "Add"])
                : await add(nested.url);
            await remove(target, sub, child, true);
            assert.equal(seen.has(grandchild), target.storage.protocol === "lws");
          } finally {
            stop();
          }
        });
      },
    },
    {
      ...push,
      id: "SC-NOTIFY-reconnect",
      channel: "websocket",
      run: (target) => reconnect(target, factory),
    },
    {
      ...push,
      id: "SC-NOTIFY-webhook-relay",
      channel: "webhook",
      appliesTo: ["lws"],
      async run(target) {
        const parent = await container(target, "notify-webhook");
        const { url } = await text(target.storage, parent);
        await withPush(target, url, "resource", factory, (sub) => edit(target, sub, url), true);
      },
    },
  ];
}

export const notifyCases: readonly ConformanceCase[] = notifyScenarios();
