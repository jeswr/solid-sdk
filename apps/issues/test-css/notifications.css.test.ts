// AUTHORED-BY Claude Opus 5.5
/**
 * Live-server checks for Issues' two notification paths (bead sst-8xm.1, solid-issues #75),
 * against a local in-memory Community Solid Server started by `pnpm run test:css`:
 *
 * 1. the live board: `watchContainer` subscribes through WebSocketChannel2023, and a write
 *    by another session reaches it over the socket well before the 25 s polling fallback;
 * 2. LDN: Bob's session sends an activity with the SDK notifier, and Alice's Issues inbox
 *    reader finds it in her private inbox.
 */
import { randomUUID } from "node:crypto";
import { LiteralFrom, OptionalAs, TermWrapper } from "@rdfjs/wrapper";
import { createNotify } from "@jeswr/pod-access/notify";
import { DataFactory, Store } from "n3";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { readInbox } from "@/lib/inbox";
import { watchContainer } from "@/lib/notifications";
import { putTurtle, type SeededAccount, seedAccounts } from "./css-fixture";

const SCHEMA = "https://schema.org/";

class Note extends TermWrapper {
  set name(value: string) {
    OptionalAs.object(this, `${SCHEMA}name`, value, LiteralFrom.string);
  }
}

function note(url: string, name: string): Store {
  const dataset = new Store();
  new Note(`${url}#it`, dataset, DataFactory).name = name;
  return dataset;
}

let alice: SeededAccount;
let bob: SeededAccount;

beforeAll(async () => {
  ({ alice, bob } = await seedAccounts());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test("a write reaches the open board over WebSocketChannel2023, before the polling fallback", async () => {
  // Issues admits ws:// and http:// loopback push only in development builds, on a page that this
  // computer serves itself.
  vi.stubEnv("NODE_ENV", "development");
  vi.stubGlobal("location", new URL("http://localhost/"));
  const container = `${alice.podRoot}issues-${randomUUID()}/`;
  await putTurtle(alice, `${container}first.ttl`, note(`${container}first.ttl`, "First"));

  const sockets: WebSocket[] = [];
  const frames: string[] = [];
  class RecordingWebSocket extends WebSocket {
    constructor(url: string | URL, protocols?: string | string[]) {
      super(url, protocols);
      sockets.push(this);
      this.addEventListener("message", (event) => frames.push(String(event.data)));
    }
  }
  let invalidations = 0;
  const sync = watchContainer(container, () => invalidations++, {
    ownStorageUrls: [alice.podRoot],
    fetch: alice.fetch,
    WebSocketImpl: RecordingWebSocket as typeof WebSocket,
  });
  try {
    await vi.waitFor(
      () => {
        expect(sockets.some((socket) => socket.readyState === WebSocket.OPEN)).toBe(true);
      },
      { timeout: 20_000, interval: 100 },
    );
    const socket = sockets.find((candidate) => candidate.readyState === WebSocket.OPEN);
    expect(new URL(socket?.url ?? "").origin).toBe(new URL(alice.podRoot).origin.replace("http", "ws"));
    // Let setup's synthetic invalidations settle, then count only what the write causes.
    await new Promise((resolve) => setTimeout(resolve, 500));
    const before = invalidations;
    const framesBefore = frames.length;

    const second = `${container}second.ttl`;
    const written = Date.now();
    await putTurtle(alice, second, note(second, "Second"));
    await vi.waitFor(
      () => {
        expect(invalidations).toBeGreaterThan(before);
      },
      { timeout: 10_000, interval: 50 },
    );
    // Well inside the 25 s poll interval, and carried by a frame on the socket.
    expect(Date.now() - written).toBeLessThan(10_000);
    const received = frames.slice(framesBefore).map((frame) => JSON.parse(frame) as {
      type?: string | string[];
      object?: string | { id?: string };
    });
    expect(
      received.some((event) => {
        const object = typeof event.object === "string" ? event.object : event.object?.id;
        return object === container || object === second;
      }),
    ).toBe(true);
  } finally {
    sync.close();
  }
}, 60_000);

test("an LDN notification sent by one account is read back from the other's private inbox", async () => {
  const summary = `Live suite announcement ${randomUUID()}`;
  const issue = `${bob.podRoot}issues/${randomUUID()}.ttl`;
  const notify = createNotify({ webId: bob.webId, fetch: bob.fetch, devLoopback: true, ownStorageRoots: [] });
  const result = await notify(alice.webId, {
    type: "Announce",
    actor: bob.webId,
    object: issue,
    summary,
  });
  expect(result).toEqual({ delivered: true, inbox: alice.inboxUrl });

  // The inbox is private: Bob may append but not read it back.
  expect((await bob.fetch(alice.inboxUrl)).status).toBe(403);
  expect((await fetch(alice.inboxUrl)).status).toBe(401);

  const page = await readInbox(alice.webId, [alice.podRoot], alice.fetch, 500, true);
  expect(page.inboxUrl).toBe(alice.inboxUrl);
  const item = page.notifications.find((notification) => notification.summary === summary);
  expect(item).toMatchObject({
    actor: bob.webId,
    object: issue,
    types: ["https://www.w3.org/ns/activitystreams#Announce"],
  });
  expect(item?.url.startsWith(alice.inboxUrl)).toBe(true);
}, 60_000);
