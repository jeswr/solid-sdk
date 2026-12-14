// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
import assert from "node:assert/strict";
import { createMemoryCache } from "@jeswr/storage-capabilities/cache";
import { createPodClient } from "@jeswr/storage-client";
import { createMemoryStorage } from "@jeswr/storage-client/memory";
import type { RunningTarget } from "../src/types.js";

/** A synthetic LWS publisher. Discovery, subscription, normalization and writes use real SDKs. */
export async function publisher(
  channel: "websocket" | "webhook",
  sendSocket?: (message: string) => void,
) {
  const root = "http://127.0.0.1:8080/pod/";
  const id = "http://127.0.0.1:8080/description";
  const endpoint = `${root}subscriptions`;
  const subscriptionType =
    channel === "webhook"
      ? "WebhookSubscription"
      : "https://jeswr.org/ns/solid-sd#WebSocketSubscription";
  let active: string | undefined;
  const subscriptions: { type: string; topic: string[]; inbox?: string }[] = [];
  const removals: string[] = [];
  let discoveries = 0;
  const transport: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "HEAD" && request.url === root)
      return new Response(null, {
        headers: { link: `<${id}>; rel="https://www.w3.org/ns/lws#storage"` },
      });
    if (request.method === "GET" && request.url === id) {
      discoveries++;
      return Response.json(
        {
          "@context": ["https://www.w3.org/ns/cid/v1", "https://www.w3.org/ns/lws/v1"],
          id,
          type: "Storage",
          service: [
            { type: "StorageRoot", serviceEndpoint: root },
            {
              type: "NotificationService",
              serviceEndpoint: endpoint,
              subscriptionType: [subscriptionType],
            },
          ],
        },
        { headers: { "content-type": "application/lws+cid" } },
      );
    }
    if (request.method === "POST" && request.url === endpoint) {
      assert.equal(request.headers.get("content-type"), "application/lws+json");
      const body = (await request.json()) as (typeof subscriptions)[number];
      assert.equal(body.type, subscriptionType);
      assert.equal(body.topic.length, 1);
      subscriptions.push(body);
      active = `${endpoint}/${subscriptions.length}`;
      return Response.json({
        subscription: active,
        receiveFrom: `ws://127.0.0.1:8080/receive/${subscriptions.length}`,
      });
    }
    if (request.method === "DELETE") {
      assert.equal(request.url, active);
      active = undefined;
      removals.push(request.url);
      return new Response(null, { status: 204 });
    }
    throw new Error("Unexpected publisher request");
  };
  const { description, features } = await createPodClient({
    fetch: transport,
    storage: root,
    capabilities: createMemoryCache(),
  });
  assert.deepEqual(features.liveUpdates.detail.channels, [channel]);
  const storage = createMemoryStorage({ protocol: "lws", root });
  storage.features.liveUpdates = features.liveUpdates;
  let deliveries = 0;
  async function publish(type: string, object: string, parent?: string | null) {
    const subscription = subscriptions.at(-1);
    if (!active || !subscription) return;
    let current: string | null = object;
    while (current && current !== subscription.topic[0]) {
      current =
        current === object && parent !== undefined ? parent : await storage.parentOf(current);
    }
    assert(current, "Mutated resource outside the subscription");
    const message = JSON.stringify({
      type: "Notification",
      storage: id,
      activity: [{ id: crypto.randomUUID(), type, object: { id: object, type: "DataResource" } }],
    });
    if (channel === "webhook") {
      assert.equal(subscription.type, "WebhookSubscription");
      assert(subscription.inbox);
      const inbox = new URL(subscription.inbox);
      assert.equal(inbox.hostname, "127.0.0.1");
      const result = await fetch(inbox, {
        method: "POST",
        redirect: "error",
        headers: { "content-type": "application/lws+json" },
        body: message,
      });
      assert.equal(result.status, 202);
    } else {
      assert(sendSocket);
      sendSocket(message);
    }
    deliveries++;
  }
  const { create, write, delete: remove } = storage;
  storage.create = async (...args) => {
    const item = await create(...args);
    await publish("Create", item.url);
    return item;
  };
  storage.write = async (...args) => {
    const item = await write(...args);
    await publish("Update", item.url);
    return item;
  };
  storage.delete = async (...args) => {
    const parent = await storage.parentOf(args[0]);
    await remove(...args);
    await publish("Delete", args[0], parent);
  };
  const target: RunningTarget = {
    root,
    storage,
    description,
    webId: "https://identity.example/owner",
    fetch: transport,
    anonymousFetch: transport,
    claims: {},
    async stop() {},
    async authFetchFor() {
      throw new Error("No second identity");
    },
  };
  return {
    target,
    subscriptions,
    removals,
    get deliveries() {
      return deliveries;
    },
    get discoveries() {
      return discoveries;
    },
  };
}
