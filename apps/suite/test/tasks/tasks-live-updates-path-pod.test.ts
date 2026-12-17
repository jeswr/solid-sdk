// AUTHORED-BY Claude Opus 5.5
/**
 * Tasks live updates against a pod hosted under a path (`https://pods.example/alice/`), the
 * Community Solid Server layout: the storage description and the WebSocket subscription service
 * sit at the server root, outside the pod. Drives the real `watchInvalidations` with the
 * `@jeswr/pod-notifications` testing socket.
 */
import { type WatchInvalidationsOptions, watchInvalidations } from "@jeswr/pod-notifications";
import { FakeWebSocket } from "@jeswr/pod-notifications/testing";
import { describe, expect, it, vi } from "vitest";
import { createLiveWatcher, LIVE_BATCH_MS } from "../../src/apps/tasks/lib/share/live";

const host = "https://pods.example";
const storageUrl = `${host}/alice/`;
const tracker = `${storageUrl}tasks/projects/home.ttl`;
const folder = `${storageUrl}tasks/projects/home/`;
const STORAGE_DESCRIPTION = "http://www.w3.org/ns/solid/terms#storageDescription";
const subscribe = `${host}/.notifications/WebSocketChannel2023/`;

function server(service = subscribe) {
  const calls: string[] = [];
  const link = (type: string) =>
    [
      `<http://www.w3.org/ns/ldp#${type}>; rel="type"`,
      `<${host}/.well-known/solid>; rel="${STORAGE_DESCRIPTION}"`,
    ].join(", ");
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = (init?.method ?? "GET").toUpperCase();
    calls.push(`${method} ${url}`);
    if (url === storageUrl)
      return new Response(null, {
        headers: {
          link: `${link("BasicContainer")}, <http://www.w3.org/ns/pim/space#Storage>; rel="type"`,
        },
      });
    if (url.startsWith(storageUrl))
      return new Response(null, {
        headers: { link: link(url.endsWith("/") ? "BasicContainer" : "Resource") },
      });
    if (url === `${host}/.well-known/solid`)
      return Response.json(
        {
          "@context": ["https://www.w3.org/ns/solid/notification/v1"],
          id: `${host}/.well-known/solid`,
          subscription: [
            {
              id: service,
              channelType: "WebSocketChannel2023",
              feature: ["accept", "endAt", "rate", "startAt", "state"],
            },
          ],
        },
        { headers: { "content-type": "application/ld+json" } },
      );
    if (url === subscribe && method === "POST") {
      const topic = JSON.parse(String(init?.body)).topic;
      return Response.json(
        {
          "@context": ["https://www.w3.org/ns/solid/notification/v1"],
          id: `${subscribe}${encodeURIComponent(topic)}`,
          type: "WebSocketChannel2023",
          topic,
          receiveFrom: `wss://pods.example/.notifications/socket/${encodeURIComponent(topic)}`,
        },
        { headers: { "content-type": "application/ld+json" } },
      );
    }
    return new Response(null, { status: 404 });
  });
  return { fetch: fetch as unknown as typeof globalThis.fetch, calls };
}

function socketWatch(sockets: FakeWebSocket[]) {
  return (options: WatchInvalidationsOptions) =>
    watchInvalidations({
      ...options,
      socketFactory: (url: string, protocols?: string[]) => {
        const socket = new FakeWebSocket(url, protocols);
        sockets.push(socket);
        return socket;
      },
    });
}

describe("Tasks live updates on a path-based pod", () => {
  it("discovers the root service, subscribes the tracker and folder and reports changes", async () => {
    const { fetch, calls } = server();
    const sockets: FakeWebSocket[] = [];
    const onChange = vi.fn();
    const onReconcile = vi.fn();
    const live = createLiveWatcher({
      storageUrl,
      fetch,
      onChange,
      onReconcile,
      watch: socketWatch(sockets),
    });
    live.update([{ url: tracker, topics: [tracker, folder] }]);
    await vi.waitFor(() => expect(sockets).toHaveLength(2), { timeout: 5_000 });
    expect(calls).toEqual([
      `HEAD ${storageUrl}`,
      `GET ${host}/.well-known/solid`,
      `OPTIONS ${storageUrl}`,
      // The capability probe reads the root's access-control links from HEAD when OPTIONS
      // carries none (sst-2c9b).
      `HEAD ${storageUrl}`,
      `POST ${subscribe}`,
      `POST ${subscribe}`,
    ]);
    for (const socket of sockets) socket.open();
    await new Promise((resolve) => setTimeout(resolve, LIVE_BATCH_MS + 50));
    expect(onReconcile).toHaveBeenCalledExactlyOnceWith(tracker);
    expect(onChange).not.toHaveBeenCalled();
    sockets[1]?.message(
      JSON.stringify({
        "@context": [
          "https://www.w3.org/ns/activitystreams",
          "https://www.w3.org/ns/solid/notification/v1",
        ],
        id: "urn:uuid:1",
        type: "Add",
        object: `${folder}task-1.ttl`,
        target: folder,
        published: new Date().toISOString(),
      }),
    );
    await vi.waitFor(() => expect(onChange).toHaveBeenCalled());
    expect(onChange.mock.calls[0]?.[0]).toContain(`${folder}task-1.ttl`);
    expect(calls.every((call) => call.split(" ")[1]?.startsWith(host))).toBe(true);
    live.stop();
  });

  it("never sends the account's fetch to a notification service on another origin", async () => {
    const { fetch, calls } = server("https://notify.example/subscribe/");
    const sockets: FakeWebSocket[] = [];
    const onChange = vi.fn();
    const live = createLiveWatcher({
      storageUrl,
      fetch,
      onChange,
      onReconcile: vi.fn(),
      watch: socketWatch(sockets),
    });
    live.update([{ url: tracker, topics: [tracker, folder] }]);
    await vi.waitFor(() => expect(calls).toContain(`OPTIONS ${storageUrl}`));
    await new Promise((resolve) => setTimeout(resolve, LIVE_BATCH_MS + 50));
    expect(calls.some((call) => call.includes("notify.example"))).toBe(false);
    expect(sockets).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
    live.stop();
  });
});
