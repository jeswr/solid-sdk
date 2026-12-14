// AUTHORED-BY Claude Opus 5.5
import { describe, expect, it } from "vitest";
import {
  CRDT_SYNC_SERVICE,
  expandRoom,
  LiveError,
  liveServiceFrom,
  MAX_TICKET_BYTES,
  requestTicket,
  roomTemplateProblem,
  Y_PROTOCOL_V1,
} from "./live.js";

const CONTAINER = "https://pod.example/doc/";
const ENDPOINT = "https://pod.example/.sync/tickets";
const TEMPLATE = "wss://pod.example/.sync/rooms/{room}";
const ROOM = `wss://pod.example/.sync/rooms/${encodeURIComponent(CONTAINER)}`;

function respond(body: unknown, init: ResponseInit = {}): typeof fetch {
  return async () =>
    typeof body === "string" || body === null
      ? new Response(body, init)
      : Response.json(body, init);
}

async function ticket(
  fetch: typeof globalThis.fetch,
  service: { endpoint: string; roomTemplate?: string } = {
    endpoint: ENDPOINT,
    roomTemplate: TEMPLATE,
  },
  container = CONTAINER,
) {
  return requestTicket({ fetch, service, container, now: () => 1_000_000_000_000 });
}

async function failure(promise: Promise<unknown>): Promise<LiveError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(LiveError);
    return error as LiveError;
  }
  throw new Error("expected a LiveError");
}

describe("liveServiceFrom", () => {
  it("finds a y-protocol-v1 CrdtSyncService and its room template", () => {
    const base = { type: [CRDT_SYNC_SERVICE], endpoint: ENDPOINT, conformsTo: [Y_PROTOCOL_V1] };
    expect(
      liveServiceFrom({
        services: [
          { type: ["x"], endpoint: "https://other/", extra: {} },
          { ...base, conformsTo: ["other"], extra: {} },
          { ...base, extra: { "https://jeswr.org/ns/solid-sd#roomTemplate": [TEMPLATE] } },
        ],
      }),
    ).toEqual({ endpoint: ENDPOINT, roomTemplate: TEMPLATE });
    expect(liveServiceFrom({ services: [{ ...base, extra: { roomTemplate: TEMPLATE } }] })).toEqual(
      { endpoint: ENDPOINT, roomTemplate: TEMPLATE },
    );
    expect(liveServiceFrom({ services: [{ ...base, extra: {} }] })).toEqual({ endpoint: ENDPOINT });
    expect(
      liveServiceFrom({ services: [{ type: [CRDT_SYNC_SERVICE], endpoint: ENDPOINT, extra: {} }] }),
    ).toBeUndefined();
  });

  it("expands {room} with the encoded container", () => {
    expect(expandRoom(TEMPLATE, CONTAINER)).toBe(ROOM);
    expect(() => expandRoom("wss://x/", CONTAINER)).toThrow(LiveError);
  });
});

describe("requestTicket", () => {
  it("POSTs the room and returns the advertised room URL", async () => {
    let seen: RequestInit | undefined;
    const url = await ticket(async (_input, init) => {
      seen = init;
      return Response.json({ url: `${ROOM}?ticket=abc`, expires: 2_000_000_000 });
    });
    expect(url).toBe(`${ROOM}?ticket=abc`);
    expect(seen?.method).toBe("POST");
    expect(seen?.redirect).toBe("manual");
    expect(JSON.parse(String(seen?.body))).toEqual({ room: CONTAINER });
  });

  it("builds the URL from roomTemplate when only a ticket is returned", async () => {
    expect(await ticket(respond({ ticket: "t 1" }))).toBe(`${ROOM}?ticket=t+1`);
    expect(await failure(ticket(respond({ ticket: "t" }), { endpoint: ENDPOINT }))).toMatchObject({
      retry: false,
    });
  });

  it("accepts a same-host URL without a template, and ws: only on loopback", async () => {
    expect(
      await ticket(respond({ url: "wss://pod.example/any?ticket=1" }), { endpoint: ENDPOINT }),
    ).toBe("wss://pod.example/any?ticket=1");
    expect(
      await requestTicket({
        fetch: respond({ url: "ws://localhost:9/r?ticket=1" }),
        service: { endpoint: "http://localhost:9/t" },
        container: "http://localhost:9/doc/",
        now: () => 0,
      }),
    ).toBe("ws://localhost:9/r?ticket=1");
    await failure(ticket(respond({ url: "ws://pod.example/r" }), { endpoint: ENDPOINT }));
  });

  it("fails closed on foreign endpoints, rooms and socket URLs", async () => {
    const ok = respond({ url: `${ROOM}?ticket=1` });
    expect((await failure(ticket(ok, { endpoint: "https://evil.example/t" }))).retry).toBe(false);
    await failure(ticket(ok, { endpoint: "http://pod.example/t" }));
    await failure(ticket(ok, { endpoint: "not a url" }));
    await failure(ticket(ok, { endpoint: ENDPOINT }, "relative/"));
    await failure(ticket(respond({ url: "wss://evil.example/.sync/rooms/x?ticket=1" })));
    await failure(ticket(respond({ url: "wss://pod.example/.sync/rooms/other?ticket=1" })));
    await failure(ticket(respond({ url: "wss://evil.example/x" }), { endpoint: ENDPOINT }));
    await failure(ticket(respond({ url: `wss://u:p@pod.example/x` }), { endpoint: ENDPOINT }));
    await failure(ticket(respond({ url: `${ROOM}#frag` })));
    await failure(ticket(respond({ url: "https://pod.example/x" }), { endpoint: ENDPOINT }));
    await failure(ticket(respond({ url: "::" })));
    await failure(ticket(ok, { endpoint: ENDPOINT, roomTemplate: "no-variable" }));
    // sst-am9b: an unusable template fails before any credentialed request.
    let calls = 0;
    const counted: typeof fetch = async (...args) => {
      calls++;
      return ok(...args);
    };
    expect(
      (
        await failure(
          ticket(counted, { endpoint: ENDPOINT, roomTemplate: "ws://pod.example/{room}" }),
        )
      ).message,
    ).toMatch(/must use wss:/);
    expect(calls).toBe(0);
    // r4 M1: a room on another host, or with a query, fails before the credentialed request.
    for (const roomTemplate of [
      "wss://evil.example/.sync/rooms/{room}",
      "wss://pod.example/.sync/rooms/{room}?x=1",
    ]) {
      await failure(ticket(counted, { endpoint: ENDPOINT, roomTemplate }));
    }
    expect(calls).toBe(0);
  });

  it("validates room templates (sst-am9b)", () => {
    expect(roomTemplateProblem(TEMPLATE, ENDPOINT)).toBeUndefined();
    expect(
      roomTemplateProblem("ws://localhost:9/r/{room}", "http://localhost:9/t"),
    ).toBeUndefined();
    expect(roomTemplateProblem("ws://127.0.0.1/r/{room}", "http://127.0.0.1/t")).toBeUndefined();
    expect(roomTemplateProblem("wss://pod.example/r/", ENDPOINT)).toMatch(/no \{room\}/);
    expect(roomTemplateProblem("/r/{room}", ENDPOINT)).toMatch(/not an absolute URL/);
    expect(roomTemplateProblem("wss://pod.example/r/{room}", "not a url")).toMatch(
      /not an absolute URL/,
    );
    expect(roomTemplateProblem("https://pod.example/r/{room}", ENDPOINT)).toMatch(/wss:/);
    expect(roomTemplateProblem("ws://localhost/r/{room}", ENDPOINT)).toMatch(/wss:/);
    expect(roomTemplateProblem("ws://pod.example/r/{room}", "http://pod.example/t")).toMatch(
      /wss:/,
    );
    expect(roomTemplateProblem("wss://u@pod.example/r/{room}", ENDPOINT)).toMatch(/credentials/);
    expect(roomTemplateProblem("wss://u:p@pod.example/r/{room}", ENDPOINT)).toMatch(/credentials/);
    expect(roomTemplateProblem("wss://pod.example/r/{room}#f", ENDPOINT)).toMatch(/credentials/);
    // r4 M1: the same host and query checks storage-capabilities applies.
    expect(roomTemplateProblem("wss://evil.example/r/{room}", ENDPOINT)).toMatch(
      /not on the sync service host/,
    );
    expect(roomTemplateProblem("wss://pod.example.evil/r/{room}", ENDPOINT)).toMatch(/host/);
    expect(roomTemplateProblem("ws://localhost/r/{room}", "http://127.0.0.1/t")).toMatch(/host/);
    expect(roomTemplateProblem("wss://pod.example/r?room={room}", ENDPOINT)).toMatch(/query/);
    expect(roomTemplateProblem("wss://pod.example/r/{room}?", ENDPOINT)).toBeUndefined();
    expect(roomTemplateProblem("wss://pod.example:8443/r/{room}", ENDPOINT)).toBeUndefined();
  });

  it("classifies HTTP failures", async () => {
    expect(await failure(ticket(respond(null, { status: 401 })))).toMatchObject({
      denied: true,
      retry: false,
    });
    expect((await failure(ticket(respond("no", { status: 403 })))).denied).toBe(true);
    expect((await failure(ticket(respond(null, { status: 404 })))).retry).toBe(false);
    expect((await failure(ticket(respond(null, { status: 429 })))).retry).toBe(true);
    expect((await failure(ticket(respond(null, { status: 503 })))).retry).toBe(true);
    expect((await failure(ticket(respond(null, { status: 302 })))).retry).toBe(false);
    const thrown = await failure(
      ticket(async () => {
        throw new TypeError("offline");
      }),
    );
    expect(thrown).toMatchObject({ retry: true });
    expect(thrown.cause).toBeInstanceOf(TypeError);
  });

  it("rejects malformed, oversized and expired tickets", async () => {
    await failure(ticket(respond("not json", { status: 200 })));
    await failure(ticket(respond([1, 2])));
    await failure(ticket(respond("null", { status: 200 })));
    await failure(ticket(respond({})));
    await failure(ticket(respond("", { status: 200 })));
    await failure(ticket(respond(`"${"x".repeat(MAX_TICKET_BYTES)}"`, { status: 200 })));
    expect((await failure(ticket(respond({ url: `${ROOM}?t`, expires: 10 })))).retry).toBe(true);
    await failure(ticket(respond({ url: `${ROOM}?t`, expires: "1970-01-01T00:00:00Z" })));
    // Unparseable or absent expiry is not an error.
    expect(await ticket(respond({ url: `${ROOM}?t`, expires: "soon" }))).toBe(`${ROOM}?t`);
    expect(await ticket(respond({ url: `${ROOM}?t`, expires: 4_000_000_000 }))).toBe(`${ROOM}?t`);
    expect(await ticket(respond({ url: `${ROOM}?t`, expires: true }))).toBe(`${ROOM}?t`);
  });

  it("passes the abort signal", async () => {
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    await requestTicket({
      fetch: async (_input, init) => {
        seen = init?.signal ?? undefined;
        return Response.json({ url: `${ROOM}?t` });
      },
      service: { endpoint: ENDPOINT, roomTemplate: TEMPLATE },
      container: CONTAINER,
      now: () => 0,
      signal: controller.signal,
    });
    expect(seen).toBe(controller.signal);
    const error = new LiveError("x", { retry: false });
    expect(error.cause).toBeUndefined();
  });
});
