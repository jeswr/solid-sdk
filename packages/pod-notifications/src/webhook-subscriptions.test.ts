// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.5
import { parseRdf } from "@jeswr/fetch-rdf";
import { createPodClient, type PodClient } from "@jeswr/storage-client";
import type { WebhookSubscriptionRequest } from "./webhook-subscriptions.js";

type StorageDescription = PodClient["description"];

import { NamedNodeAs, OptionalFrom, TermWrapper } from "@rdfjs/wrapper";
import { DataFactory } from "n3";
import { beforeEach, expect, it, vi } from "vitest";
import { createWebhookSubscriptions, WebhookCleanupError } from "./webhook-subscriptions.js";

vi.mock("@jeswr/storage-client", () => ({ createPodClient: vi.fn() }));
function discovered(value: StorageDescription) {
  vi.mocked(createPodClient).mockResolvedValue({ description: value } as PodClient);
}
const NS = "http://www.w3.org/ns/solid/notifications#";
const storage = "https://pod.example/alice/";
const endpoint = "https://pod.example/.notifications/WebhookChannel2023/";
const channel = `${endpoint}one`;
const initialTopic = `${storage}inbox/`;
const request: WebhookSubscriptionRequest = {
  protocol: "solid",
  storage,
  inbox: "https://relay.example/inbox/registration/secret",
  requestedExpiresAt: 800_000_000,
  topics: [initialTopic],
  signal: new AbortController().signal,
};
function description(protocol: "solid" | "lws" = "solid", service = endpoint): StorageDescription {
  return {
    id: storage,
    root: storage,
    protocol,
    descriptionUrl: null,
    owner: null,
    capabilities: [],
    sources: [],
    fetchedAt: 0,
    etag: null,
    maxAgeMs: 0,
    verificationMethods: [],
    services: [
      {
        endpoint: service,
        type: [
          protocol === "solid"
            ? "https://jeswr.org/ns/solid-sd#SolidNotificationService"
            : "https://www.w3.org/ns/lws#NotificationService",
        ],
        extra:
          protocol === "solid"
            ? { [`${NS}channelType`]: `${NS}WebhookChannel2023` }
            : { subscriptionType: ["https://www.w3.org/ns/lws#WebhookSubscription"] },
      },
    ],
  };
}
function turtle(
  overrides: {
    topic?: string;
    expires?: string;
    sender?: string;
    channel?: string;
    sendTo?: string;
  } = {},
): Response {
  const returnedChannel = overrides.channel ?? channel;
  return new Response(
    `@prefix n: <${NS}>.
    <${returnedChannel}> a n:WebhookChannel2023; n:topic <${overrides.topic ?? request.topics[0]}>;
    n:sendTo <${overrides.sendTo ?? request.inbox}>; n:endAt "${overrides.expires ?? new Date(500_000_000).toISOString()}".
    ${overrides.sender ? `<${returnedChannel}> n:sender <${overrides.sender}>.` : ""}`,
    { headers: { "content-type": "text/turtle" } },
  );
}
beforeEach(() => {
  discovered(description());
});

it("writes a typed seven-day request, retains actual expiry and sender, and keeps labels out of relay metadata", async () => {
  const transport = vi.fn<typeof fetch>(async () =>
    turtle({ sender: "https://pod.example/sender#me" }),
  );
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  const bound = await callbacks.subscribe(request);
  expect(bound).toEqual([
    {
      topic: `${storage}inbox/`,
      channel,
      expiresAt: 500_000_000,
      sender: "https://pod.example/sender#me",
    },
  ]);
  const [url, init] = transport.mock.calls[0] ?? [];
  expect(url).toBe(endpoint);
  expect(init).toMatchObject({ method: "POST", credentials: "omit", redirect: "error" });
  const dataset = await parseRdf(String(init?.body), "text/turtle");
  const subject = dataset.getSubjects(DataFactory.namedNode(`${NS}sendTo`), null, null)[0];
  expect(subject).toBeDefined();
  if (!subject) throw new Error("Missing subscription subject");
  const node = new TermWrapper(subject, dataset, DataFactory);
  expect(OptionalFrom.subjectPredicate(node, `${NS}sendTo`, NamedNodeAs.string)).toBe(
    request.inbox,
  );
  expect(dataset.getObjects(subject, DataFactory.namedNode(`${NS}endAt`), null)[0]?.value).toBe(
    new Date(request.requestedExpiresAt).toISOString(),
  );
});

it("batches LWS topics in one subscription and deduplicates deletion", async () => {
  discovered(description("lws"));
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE"
      ? new Response(null, { status: 404 })
      : Response.json({ subscription: channel, expires: new Date(500_000_000).toISOString() }),
  );
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  const next = {
    ...request,
    protocol: "lws" as const,
    topics: [...request.topics, `${storage}chat/room/`],
  };
  const topics = await callbacks.subscribe(next);
  expect(transport).toHaveBeenCalledTimes(1);
  expect(JSON.parse(String(transport.mock.calls[0]?.[1]?.body))).toMatchObject({
    type: "WebhookSubscription",
    inbox: request.inbox,
    topic: next.topics,
    expires: new Date(request.requestedExpiresAt).toISOString(),
  });
  await callbacks.remove({
    protocol: "lws",
    storage,
    topics,
    signal: request.signal,
  });
  expect(transport).toHaveBeenCalledTimes(2);
});

it.each([
  "https://evil.example/subscribe",
  "http://pod.example/subscribe",
  "https://u@pod.example/subscribe",
])("refuses an unsafe service before POST: %s", async (endpoint) => {
  discovered(description("solid", endpoint));
  const transport = vi.fn<typeof fetch>();
  await expect(createWebhookSubscriptions(transport).subscribe(request)).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it("refuses out-of-storage topics and unsupported services", async () => {
  const transport = vi.fn<typeof fetch>();
  await expect(
    createWebhookSubscriptions(transport).subscribe({
      ...request,
      topics: ["https://evil.example/inbox/"],
    }),
  ).rejects.toThrow();
  discovered({ ...description(), services: [] });
  await expect(createWebhookSubscriptions(transport).subscribe(request)).rejects.toThrow(
    "does not offer",
  );
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  { expires: "yesterday" },
  { expires: new Date(0).toISOString() },
  { topic: `${storage}other/` },
  { sender: "http://pod.example/sender" },
])("cleans up channels with malformed or unbound metadata %j", async (overrides) => {
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE" ? new Response(null, { status: 204 }) : turtle(overrides),
  );
  await expect(createWebhookSubscriptions(transport, () => 0).subscribe(request)).rejects.toThrow();
  expect(transport.mock.calls.at(-1)).toMatchObject([
    channel,
    { method: "DELETE", redirect: "error" },
  ]);
});

it("rolls back earlier topics when later setup fails, and refuses foreign cleanup URLs", async () => {
  let count = 0;
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE"
      ? new Response(null, { status: 204 })
      : ++count === 1
        ? turtle()
        : new Response(null, { status: 403 }),
  );
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  await expect(
    callbacks.subscribe({
      ...request,
      topics: [...request.topics, initialTopic],
    }),
  ).rejects.toThrow();
  expect(transport.mock.calls.at(-1)?.[1]?.method).toBe("DELETE");
  transport.mockClear();
  await expect(
    callbacks.remove({
      protocol: "solid",
      storage,
      topics: [
        {
          index: 0,
          kind: "inbox",
          topic: storage,
          channel: "https://evil.example/delete",
          expiresAt: 10,
        },
      ],
      signal: request.signal,
    }),
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  "https://www.w3.org/ns/solid/notification/v1",
  "https://www.w3.org/ns/solid/notifications-context/v1",
])("accepts the bundled notification context %s without fetching it", async (contextUrl) => {
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json(
      {
        "@context": contextUrl,
        id: channel,
        type: "WebhookChannel2023",
        topic: request.topics[0],
        sendTo: request.inbox,
        endAt: new Date(500_000_000).toISOString(),
      },
      { headers: { "content-type": "application/ld+json" } },
    ),
  );
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  expect(await callbacks.subscribe(request)).toHaveLength(1);
  expect(transport).toHaveBeenCalledTimes(1);
});

it("parses the bundled JSON-LD context but refuses remote contexts and oversized bodies", async () => {
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json(
      {
        "@context": "https://www.w3.org/ns/solid/notifications-context/v1",
        id: channel,
        type: "WebhookChannel2023",
        topic: request.topics[0],
        sendTo: request.inbox,
        endAt: new Date(500_000_000).toISOString(),
      },
      { headers: { "content-type": "application/ld+json" } },
    ),
  );
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  expect(await callbacks.subscribe(request)).toHaveLength(1);
  transport.mockImplementation(async () => new Response("x".repeat(65_537)));
  await expect(callbacks.subscribe(request)).rejects.toThrow("too large");
  transport.mockImplementation(async () =>
    Response.json(
      { "@context": "https://evil.example/context" },
      { headers: { "content-type": "application/ld+json" } },
    ),
  );
  await expect(callbacks.subscribe(request)).rejects.toThrow();
});

it.each([
  `${storage}important.ttl`,
  endpoint,
  `${endpoint}?delete=all`,
  `${endpoint}../private.ttl`,
])("never deletes an arbitrary resource named as a returned channel: %s", async (returnedChannel) => {
  const transport = vi.fn<typeof fetch>(async () => turtle({ channel: returnedChannel }));
  await expect(createWebhookSubscriptions(transport, () => 0).subscribe(request)).rejects.toThrow();
  expect(transport.mock.calls.some(([, init]) => init?.method === "DELETE")).toBe(false);
});

it("validates every cleanup URL before any deletion and needs no session for expired subscriptions", async () => {
  const transport = vi.fn<typeof fetch>();
  const callbacks = createWebhookSubscriptions(transport, () => 100);
  const valid = {
    index: 0,
    kind: "inbox" as const,
    topic: `${storage}inbox/`,
    channel,
    expiresAt: 200,
  };
  await expect(
    callbacks.remove({
      protocol: "solid",
      storage,
      topics: [valid, { ...valid, channel: `${storage}important.ttl` }],
      signal: request.signal,
    }),
  ).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  vi.mocked(createPodClient).mockClear();
  await callbacks.remove({
    protocol: "solid",
    storage,
    topics: [{ ...valid, expiresAt: 99 }],
    signal: request.signal,
  });
  expect(createPodClient).not.toHaveBeenCalled();
});

it("discovers LWS through a topic within StorageRoot while registering the distinct canonical storage ID", async () => {
  const storageId = "https://pod.example/.well-known/storage/alice";
  discovered({ ...description("lws"), id: storageId });
  const transport = vi.fn<typeof fetch>(async () =>
    Response.json({ subscription: channel, expires: new Date(500_000_000).toISOString() }),
  );
  const result = await createWebhookSubscriptions(transport, () => 0).subscribe({
    ...request,
    protocol: "lws",
    storage: storageId,
  });
  expect(result).toHaveLength(1);
  expect(createPodClient).toHaveBeenLastCalledWith(
    expect.objectContaining({ storage: request.topics[0] }),
  );
});

it("cancels a stalled response reader on sign-out", async () => {
  const controller = new AbortController();
  let reading = () => {};
  const started = new Promise<void>((resolve) => {
    reading = resolve;
  });
  const cancel = vi.fn();
  const transport = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream({
          start() {
            reading();
          },
          cancel,
        }),
        { headers: { "content-type": "text/turtle" } },
      ),
  );
  const pending = createWebhookSubscriptions(transport, () => 0).subscribe({
    ...request,
    signal: controller.signal,
  });
  await started;
  controller.abort();
  await expect(pending).rejects.toThrow();
  expect(cancel).toHaveBeenCalled();
});

it.each([
  { protocol: "lws" as const },
  { id: "https://pod.example/other/" },
])("rejects changed storage discovery before creating a channel: %j", async (change) => {
  discovered({ ...description(), ...change });
  const transport = vi.fn<typeof fetch>();
  await expect(createWebhookSubscriptions(transport).subscribe(request)).rejects.toThrow(
    "Storage changed",
  );
  expect(transport).not.toHaveBeenCalled();
});

it.each([
  "none",
  "blank",
  "multiple",
  "missing-expiry",
  "inbox",
])("refuses malformed Solid channel RDF: %s", async (kind) => {
  const body =
    kind === "none"
      ? ""
      : kind === "blank"
        ? `[] a <${NS}WebhookChannel2023>.`
        : kind === "multiple"
          ? `<${channel}> a <${NS}WebhookChannel2023>. <${channel}2> a <${NS}WebhookChannel2023>.`
          : await turtle().text();
  const raw =
    kind === "missing-expiry"
      ? body.replace(/; n:endAt "[^"]*"/u, "")
      : kind === "inbox"
        ? body.replace(request.inbox, "https://relay.example/other")
        : body;
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE"
      ? new Response(null, { status: 204 })
      : new Response(raw, { headers: { "content-type": "text/turtle" } }),
  );
  await expect(createWebhookSubscriptions(transport, () => 0).subscribe(request)).rejects.toThrow();
});

it.each([
  204, 404, 410, 500,
])("handles cleanup status %s without discarding failures", async (status) => {
  const transport = vi.fn<typeof fetch>(async () => new Response(null, { status }));
  const pending = createWebhookSubscriptions(transport, () => 0).remove({
    protocol: "solid",
    storage,
    signal: request.signal,
    topics: [{ topic: initialTopic, channel, expiresAt: 500 }],
  });
  if (status === 500) await expect(pending).rejects.toThrow("cleanup pending");
  else await pending;
});

it.each([
  { services: [] },
  { protocol: "lws" as const },
  { id: "https://pod.example/other" },
  { services: [{ type: ["unrelated"], endpoint, extra: {} }] },
  {
    services: [
      { type: ["https://jeswr.org/ns/solid-sd#SolidNotificationService"], endpoint, extra: {} },
    ],
  },
])("rejects changed cleanup discovery %j before DELETE", async (change) => {
  discovered({ ...description(), ...change });
  const transport = vi.fn<typeof fetch>();
  await expect(
    createWebhookSubscriptions(transport, () => 0).remove({
      protocol: "solid",
      storage,
      signal: request.signal,
      topics: [{ topic: initialTopic, channel, expiresAt: 500 }],
    }),
  ).rejects.toThrow("service changed");
  expect(transport).not.toHaveBeenCalled();
});

it("rejects null, redirected and malformed UTF-8 responses", async () => {
  for (const response of [
    new Response(null),
    Object.defineProperty(turtle(), "redirected", { value: true }),
    new Response(new Uint8Array([255])),
  ]) {
    const transport = vi.fn<typeof fetch>(async () => response);
    await expect(
      createWebhookSubscriptions(transport, () => 0).subscribe(request),
    ).rejects.toThrow();
  }
});

it("handles writer failures before creating any channel", async () => {
  const { Writer } = await import("n3");
  const spy = vi.spyOn(Writer.prototype, "end").mockImplementationOnce((callback) => {
    callback!(new Error("writer failed"), "");
  });
  const transport = vi.fn<typeof fetch>();
  try {
    await expect(createWebhookSubscriptions(transport, () => 0).subscribe(request)).rejects.toThrow(
      "writer failed",
    );
    expect(transport).not.toHaveBeenCalled();
  } finally {
    spy.mockRestore();
  }
});

it("keeps reader cancellation failures from replacing abort or parse errors", async () => {
  const controller = new AbortController();
  const started = Promise.withResolvers<void>();
  const transport = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream(
          {
            pull() {
              started.resolve();
            },
            cancel() {
              throw new Error("cancel failed");
            },
          },
          { highWaterMark: 0 },
        ),
      ),
  );
  const pending = createWebhookSubscriptions(transport, () => 0).subscribe({
    ...request,
    signal: controller.signal,
  });
  await started.promise;
  controller.abort();
  await expect(pending).rejects.toThrow();
});

it("accepts empty topic batches without creating subscriptions", async () => {
  const transport = vi.fn<typeof fetch>();
  expect(await createWebhookSubscriptions(transport).subscribe({ ...request, topics: [] })).toEqual(
    [],
  );
  expect(
    await createWebhookSubscriptions(transport).subscribe({
      ...request,
      protocol: "lws",
      topics: [],
    }),
  ).toEqual([]);
  expect(transport).not.toHaveBeenCalled();
});

it("normalizes a service path without a trailing slash for subscription cleanup", async () => {
  discovered(description("solid", endpoint.slice(0, -1)));
  const transport = vi.fn<typeof fetch>(async () => turtle());
  expect(await createWebhookSubscriptions(transport, () => 0).subscribe(request)).toHaveLength(1);
});

it("preserves a response read failure when reader cancellation also rejects", async () => {
  const transport = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream({
          start(controller) {
            controller.error(new Error("read failed"));
          },
        }),
      ),
  );
  await expect(createWebhookSubscriptions(transport, () => 0).subscribe(request)).rejects.toThrow(
    "read failed",
  );
});

it("discovers and cleans an LWS subscription through the real storage client", async () => {
  const actual =
    await vi.importActual<typeof import("@jeswr/storage-client")>("@jeswr/storage-client");
  vi.mocked(createPodClient).mockImplementation(actual.createPodClient);
  const id = "https://pod.example/storage-description";
  const transport = vi.fn<typeof fetch>(async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    expect(init?.credentials).toBe("omit");
    expect(init?.redirect).toBe("error");
    if (init?.method === "HEAD")
      return new Response(null, {
        headers: { link: `<${id}>; rel="https://www.w3.org/ns/lws#storage"` },
      });
    if (init?.method === "OPTIONS") return new Response(null);
    if (init?.method === "DELETE") return new Response(null, { status: 204 });
    if (init?.method === "POST")
      return Response.json({ subscription: channel, expires: new Date(500_000_000).toISOString() });
    if (url === id)
      return Response.json(
        {
          "@context": "https://www.w3.org/ns/lws/v1",
          id,
          type: "Storage",
          service: [
            { type: "StorageRoot", serviceEndpoint: storage },
            {
              type: "NotificationService",
              serviceEndpoint: endpoint,
              subscriptionType: ["WebhookSubscription"],
            },
          ],
        },
        { headers: { "content-type": "application/lws+cid" } },
      );
    throw new Error("Unexpected discovery request");
  });
  const subscriptions = createWebhookSubscriptions(transport, () => 0);
  const topics = await subscriptions.subscribe({ ...request, protocol: "lws", storage: id });
  await subscriptions.remove({ protocol: "lws", storage: id, topics, signal: request.signal });
  expect(
    transport.mock.calls.some(([url, init]) => String(url) === endpoint && init?.method === "POST"),
  ).toBe(true);
  expect(transport).toHaveBeenLastCalledWith(
    channel,
    expect.objectContaining({ method: "DELETE" }),
  );
});

// int3 A-13: the request sends normalised URLs, but the answer was compared with the caller's text.
it.each([
  [
    "an inbox without its trailing slash",
    { inbox: "https://relay.example" },
    "https://relay.example/",
  ],
  ["a host in capitals", { inbox: "https://RELAY.example/in" }, "https://relay.example/in"],
  [
    "a server that spells out the port",
    { inbox: "https://relay.example/in" },
    "https://relay.example:443/in",
  ],
])("accepts %s", async (_label, change, sendTo) => {
  const transport = vi.fn<typeof fetch>(async () => turtle({ sendTo }));
  const callbacks = createWebhookSubscriptions(transport, () => 0);
  expect(await callbacks.subscribe({ ...request, ...change })).toHaveLength(1);
  expect(transport).toHaveBeenCalledOnce();
});

it.each([
  ["another path", { sendTo: "https://relay.example/inbox/registration/other" }],
  ["another path case", { sendTo: "https://relay.example/inbox/registration/SECRET" }],
  ["another host", { sendTo: "https://relay.example.evil.example/inbox/registration/secret" }],
  ["a query", { sendTo: `${request.inbox}?x` }],
  ["a fragment", { sendTo: `${request.inbox}#x` }],
  ["credentials", { sendTo: "https://a:b@relay.example/inbox/registration/secret" }],
  ["plain http", { sendTo: "http://relay.example/inbox/registration/secret" }],
  ["a relative address that is no URL", { sendTo: "https://" }],
  ["another topic", { topic: `${storage}inbox/private` }],
])("refuses a channel bound to %s and removes it", async (_label, change) => {
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE" ? new Response(null, { status: 204 }) : turtle(change),
  );
  const failure = await createWebhookSubscriptions(transport, () => 0)
    .subscribe(request)
    .catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(WebhookCleanupError);
  expect(transport.mock.calls.at(-1)).toMatchObject([channel, { method: "DELETE" }]);
});

it.each([
  ["refuses", async () => new Response(null, { status: 500 }), true],
  [
    "redirects",
    async () => Object.defineProperty(new Response(null), "redirected", { value: true }),
    true,
  ],
  [
    "does not answer",
    async () => {
      throw new TypeError("offline");
    },
    true,
  ],
  ["already dropped", async () => new Response(null, { status: 404 }), false],
])("reports a refused channel whose deletion the pod %s", async (_label, answer, left) => {
  const transport = vi.fn<typeof fetch>(async (_url, init) =>
    init?.method === "DELETE" ? answer() : turtle({ topic: `${storage}other/` }),
  );
  const failure = await createWebhookSubscriptions(transport, () => 0)
    .subscribe(request)
    .catch((error: unknown) => error);
  if (left)
    expect(failure).toMatchObject({
      name: "WebhookCleanupError",
      channels: [channel],
      cause: { message: "Webhook channel binding changed" },
    });
  else expect(failure).toMatchObject({ message: "Webhook channel binding changed" });
});
