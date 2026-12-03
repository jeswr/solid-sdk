// AUTHORED-BY Claude Fable 5.2
import assert from "node:assert/strict";
import {
  type ChangeEvent,
  createNotifications,
  type Subscription,
  type WebSocketLike,
} from "@jeswr/pod-notifications";
import { createPollChannel } from "@jeswr/pod-notifications/channels/poll";
import { FakeTimers } from "@jeswr/pod-notifications/testing";
import { container, etag, text } from "./case-helpers.js";
import type { ConformanceCase, RunningTarget, SupportProbe } from "./types.js";

const INTERVAL_MS = 1000;
const NOTIFY_MARKERS = [
  "http://www.w3.org/ns/solid/notifications#",
  "https://jeswr.org/ns/solid-sd#SolidNotificationService",
  "NotificationService",
];

/**
 * Look for a notification service where a server would publish one, without the SDK's parser:
 * the legacy `Updates-Via` header, or any notification term in the linked storage description.
 */
export const liveUpdatesProbe: SupportProbe = async (target) => {
  const head = await target.fetch(target.root, { method: "HEAD", redirect: "manual" });
  await head.body?.cancel();
  assert(head.ok, "Live-update probe could not read the storage root");
  if (head.headers.has("updates-via")) return true;
  const link = head.headers.get("link") ?? "";
  const description =
    /<([^>]+)>\s*;[^,]*rel="?(?:[^",]*\s)?(?:http:\/\/www\.w3\.org\/ns\/solid\/terms#storageDescription|https:\/\/www\.w3\.org\/ns\/lws#storage)[\s"]/i.exec(
      `${link} `,
    )?.[1];
  if (!description) return false;
  const response = await target.fetch(new URL(description, target.root), { redirect: "manual" });
  assert(response.ok, "Live-update probe could not read the storage description");
  const body = await response.text();
  return NOTIFY_MARKERS.some((marker) => body.includes(marker));
};

function collect(subscription: Subscription) {
  const changes: ChangeEvent[] = [];
  subscription.on("change", (change) => changes.push(change));
  return changes;
}

/** Polling uses injected timers, so every cycle is one awaited step on any target. */
async function polling(target: RunningTarget, topics: string[]) {
  const timers = new FakeTimers(Date.now());
  const subscription = createPollChannel({
    storage: target.storage,
    topics,
    intervalMs: INTERVAL_MS,
    timers,
    now: timers.now,
  });
  const changes = collect(subscription);
  let resyncs = 0;
  subscription.on("resync", () => resyncs++);
  // The first cycle is a quiet baseline followed by one reconciliation signal.
  await timers.advanceBy(INTERVAL_MS);
  assert.equal(changes.length, 0, "The baseline must not emit changes");
  assert.equal(resyncs, 1);
  return {
    subscription,
    changes,
    async cycle() {
      changes.length = 0;
      await timers.advanceBy(INTERVAL_MS);
      return [...changes];
    },
  };
}

const pollEvents: ConformanceCase = {
  id: "SC-NOTIFY-poll-events",
  requires: [],
  async run(target) {
    const parent = await container(target, "notify-poll");
    const hot = await text(target.storage, parent, "hot.txt");
    const watch = await polling(target, [parent, hot.url]);
    try {
      assert.equal(watch.subscription.channel, "poll");
      const created = await text(target.storage, parent, "created.txt");
      const afterCreate = await watch.cycle();
      const create = afterCreate.find((change) => change.object === created.url);
      assert(create, "A new member must be reported");
      assert.equal(create.type, "Create");
      assert.equal(create.target, parent);
      assert.equal(create.via, "poll");
      await target.storage.write(hot.url, "second draft", {
        ifMatch: await etag(target.storage, hot.url),
        contentType: "text/plain",
      });
      const afterUpdate = await watch.cycle();
      assert(
        afterUpdate.some((change) => change.type === "Update" && change.object === hot.url),
        "A watched resource edit must produce an Update",
      );
      assert(!afterUpdate.some((change) => change.object === created.url));
      await target.storage.delete(created.url, {
        ifMatch: await etag(target.storage, created.url),
      });
      const afterDelete = await watch.cycle();
      const removed = afterDelete.find((change) => change.object === created.url);
      assert(removed, "A removed member must be reported");
      assert.equal(removed.type, "Delete");
      assert.equal(removed.origin, parent);
      // Nothing changed: an idle cycle is silent.
      assert.equal((await watch.cycle()).length, 0);
    } finally {
      await watch.subscription.close();
    }
    assert.equal(watch.subscription.state, "closed");
  },
};

const pollDepth: ConformanceCase = {
  id: "SC-NOTIFY-poll-depth",
  requires: [],
  async run(target) {
    const parent = await container(target, "notify-depth");
    const nested = (
      await target.storage.create(parent, null, { name: "nested", kind: "container" })
    ).url;
    const watch = await polling(target, [parent]);
    try {
      // A container topic covers its own membership, not its descendants'.
      const deep = await text(target.storage, nested, "deep.txt");
      const outer = await watch.cycle();
      assert(!outer.some((change) => change.object === deep.url));
      assert(!outer.some((change) => change.type === "Create" || change.type === "Delete"));
    } finally {
      await watch.subscription.close();
    }
    // Watching the nested container itself reports its member.
    const inner = await polling(target, [nested]);
    try {
      const sibling = await text(target.storage, nested, "sibling.txt");
      const changes = await inner.cycle();
      const create = changes.find((change) => change.object === sibling.url);
      assert(create, "A watched container must report its member");
      assert.equal(create.type, "Create");
      assert.equal(create.target, nested);
    } finally {
      await inner.subscription.close();
    }
  },
};

async function until(condition: () => boolean, label: string, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    assert(Date.now() < deadline, `Timed out waiting for ${label}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** A real push subscription; sockets are observed so a scenario can kill them. */
async function push(target: RunningTarget, topics: string[], hot: string[]) {
  const sockets: WebSocketLike[] = [];
  const notifications = createNotifications({
    fetch: target.fetch,
    storage: target.storage,
    allowInsecureLoopback: target.allowInsecureLoopback === true,
    socketFactory(url, protocols) {
      const socket = new WebSocket(url, protocols) as unknown as WebSocketLike;
      sockets.push(socket);
      return socket;
    },
  });
  assert.notEqual(notifications.plan().channel, "poll", "An advertised channel must be planned");
  // No polling fallback: every event below has to arrive over the advertised channel.
  const subscription = await notifications.subscribe(topics, { hot, pollIntervalMs: 0 });
  const changes = collect(subscription);
  await until(() => subscription.state === "live", "the live channel");
  assert(subscription.channel !== null && subscription.channel !== "poll");
  return { subscription, changes, sockets };
}

const concerns = (change: ChangeEvent, url: string) =>
  change.object === url || change.target === url || change.origin === url;

const pushEvents: ConformanceCase = {
  id: "SC-NOTIFY-push-events",
  requires: ["liveUpdates"],
  needs: ["outbound-network"],
  checks: { liveUpdates: liveUpdatesProbe },
  async run(target) {
    const parent = await container(target, "notify-push");
    const hot = await text(target.storage, parent, "hot.txt");
    const watch = await push(target, [parent], [hot.url]);
    try {
      const created = await text(target.storage, parent, "created.txt");
      await until(
        () => watch.changes.some((change) => concerns(change, created.url)),
        "the create notification",
      );
      const create = watch.changes.find((change) => concerns(change, created.url));
      assert(create && ["Create", "Add", "Update"].includes(create.type));
      assert.equal(create.via, watch.subscription.channel);
      watch.changes.length = 0;
      await target.storage.write(hot.url, "second draft", {
        ifMatch: await etag(target.storage, hot.url),
        contentType: "text/plain",
      });
      await until(
        () => watch.changes.some((change) => change.type === "Update" && change.object === hot.url),
        "the update notification",
      );
      watch.changes.length = 0;
      await target.storage.delete(hot.url, { ifMatch: await etag(target.storage, hot.url) });
      await until(
        () =>
          watch.changes.some(
            (change) => ["Delete", "Remove"].includes(change.type) && concerns(change, hot.url),
          ),
        "the delete notification",
      );
    } finally {
      await watch.subscription.close();
    }
    assert.equal(watch.subscription.state, "closed");
  },
};

const pushReconnect: ConformanceCase = {
  id: "SC-NOTIFY-push-reconnect",
  requires: ["liveUpdates"],
  needs: ["outbound-network"],
  checks: { liveUpdates: liveUpdatesProbe },
  async run(target) {
    const parent = await container(target, "notify-reconnect");
    const watch = await push(target, [parent], []);
    try {
      const states: string[] = [];
      let resyncs = 0;
      watch.subscription.on("state", (state) => states.push(state));
      watch.subscription.on("resync", () => resyncs++);
      const before = watch.sockets.length;
      assert(before > 0, "The channel must have opened a socket");
      for (const socket of [...watch.sockets]) socket.close();
      await until(() => states.includes("degraded"), "the dropped connection");
      await until(() => states.at(-1) === "live", "the reconnection", 60_000);
      assert(watch.sockets.length > before, "Reconnection must open a fresh socket");
      await until(() => resyncs > 0, "the resync signal");
      // The fresh subscription delivers again.
      const created = await text(target.storage, parent, "after-reconnect.txt");
      await until(
        () => watch.changes.some((change) => concerns(change, created.url)),
        "a notification after reconnecting",
      );
    } finally {
      await watch.subscription.close();
    }
  },
};

/** Polling runs everywhere; push scenarios require an advertised live channel (ADR-009 D4). */
export const notifyCases: readonly ConformanceCase[] = [
  pollEvents,
  pollDepth,
  pushEvents,
  pushReconnect,
];
