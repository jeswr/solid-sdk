// AUTHORED-BY Claude Opus 5.6
// @vitest-environment jsdom
import type { Subscription, SubscriptionState } from "@jeswr/pod-notifications";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { patientImageFetch, withoutPictures } from "../src/apps/notes/lib/images";
import {
  LISTEN_WITHIN,
  listenToNote,
  noteVersion,
  noticesFetch,
} from "../src/apps/notes/lib/live-note";
import type { StoredNote } from "../src/apps/notes/lib/model/store";
import { lookAtNote } from "../src/apps/notes/state/use-live-note";

const url = "https://bob.example/notes/a.ttl";
const HOME = "https://alice.example/";
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("asks for a note's version without its text", async () => {
  const http = vi.fn(
    async () =>
      new Response(null, { headers: { etag: '"2"', "wac-allow": 'user="read",public=""' } }),
  );
  expect(await noteVersion(url, http)).toEqual({ status: 200, etag: '"2"', write: false });
  expect(http).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ method: "HEAD" }));
  http.mockResolvedValueOnce(new Response(null, { status: 404 }));
  expect(await noteVersion(url, http)).toEqual({ status: 404, etag: null, write: undefined });
});

it("asks only the server that holds the note for its notices, never the reader's own storage", async () => {
  const http = vi.fn(async () => new Response());
  const guarded = noticesFetch(url, HOME, http);
  await guarded("https://bob.example/.well-known/solid");
  await guarded(new Request("https://bob.example/.notifications/"));
  expect(http).toHaveBeenCalledTimes(2);
  expect(http).toHaveBeenLastCalledWith(expect.anything(), { redirect: "error" });
  await expect(guarded("https://elsewhere.example/")).rejects.toThrow("the server that holds");
  await expect(guarded(`${HOME}inbox/`)).rejects.toThrow("the server that holds");
  // Both people keep their pod on one server.
  const near = noticesFetch(
    "https://pods.example/bob/notes/a.ttl",
    "https://pods.example/me/",
    http,
  );
  await expect(near("https://pods.example/me/inbox/")).rejects.toThrow("your own storage");
  await near("https://pods.example/.notifications/");
  const own = noticesFetch("https://pods.example/me/notes/a.ttl", "https://pods.example/me/", http);
  await own("https://pods.example/me/");
  expect(http).toHaveBeenCalledTimes(4);
});

/** A pod that says where its description is, and a subscription the test drives. */
function listening() {
  const http = vi.fn(async (input: unknown) =>
    String(input).endsWith("/.well-known/solid")
      ? new Response(`<https://bob.example/> a <http://www.w3.org/ns/pim/space#Storage>.`, {
          headers: { "content-type": "text/turtle" },
        })
      : new Response(null, {
          headers: {
            link: [
              ...(input === "https://bob.example/"
                ? ['<http://www.w3.org/ns/pim/space#Storage>; rel="type"']
                : []),
              '<https://bob.example/.well-known/solid>; rel="http://www.w3.org/ns/solid/terms#storageDescription"',
            ].join(", "),
          },
        }),
  );
  const handlers = new Map<string, (value: never) => void>();
  const subscription = {
    on: (event: string, handler: (value: never) => void) => handlers.set(event, handler),
    close: vi.fn(async () => {}),
  } as unknown as Subscription;
  const subscribe = vi.fn(async () => subscription);
  const stop = new AbortController();
  const changed = vi.fn();
  const live = vi.fn();
  const start = () =>
    listenToNote({
      url,
      http: http as typeof fetch,
      signal: stop.signal,
      changed,
      live,
      notifications: (() => ({ subscribe })) as never,
    });
  const state = (value: SubscriptionState) => handlers.get("state")?.(value as never);
  const change = () => handlers.get("change")?.({} as never);
  return { start, stop, changed, live, state, change, subscribe, subscription };
}

it("listens to the open note alone, and looks at once when the line is up", async () => {
  const at = listening();
  await at.start();
  expect(at.subscribe).toHaveBeenCalledExactlyOnceWith([url], expect.anything());
  at.state("live");
  expect(at.live).toHaveBeenLastCalledWith(true);
  expect(at.changed).toHaveBeenCalledOnce();
  at.change();
  expect(at.changed).toHaveBeenCalledTimes(2);
  at.state("degraded");
  expect(at.live).toHaveBeenLastCalledWith(false);
  await vi.advanceTimersByTimeAsync(LISTEN_WITHIN);
  expect(at.subscription.close).not.toHaveBeenCalled();
  at.stop.abort();
  at.state("closed");
  expect(at.live).toHaveBeenCalledTimes(2);
});

it("stops asking a server that never lets this account listen", async () => {
  const at = listening();
  await at.start();
  at.state("degraded");
  await vi.advanceTimersByTimeAsync(LISTEN_WITHIN);
  expect(at.subscription.close).toHaveBeenCalledOnce();
});

const note = (changes: Partial<StoredNote> = {}): StoredNote => ({
  url,
  title: "A",
  body: "<p>A</p>",
  labels: [],
  revisions: [],
  format: "text/html",
  location: "active",
  etag: '"1"',
  readOnly: false,
  ...changes,
});
function looking(
  answer: { status?: number; etag?: string; allow?: string },
  waiting?: { status: "saving" | "conflict"; etag: string },
) {
  const headers: Record<string, string> = {};
  if (answer.etag) headers.etag = answer.etag;
  if (answer.allow) headers["wac-allow"] = `user="${answer.allow}",public=""`;
  const parts = {
    http: async () => new Response(null, { status: answer.status ?? 200, headers }),
    store: { read: vi.fn(async (): Promise<StoredNote | undefined> => note({ etag: '"2"' })) },
    pending: {
      get: vi.fn(() =>
        waiting
          ? { note: note({ etag: waiting.etag }), draft: note(), status: waiting.status }
          : undefined,
      ),
    },
    flush: vi.fn(async () => {}),
    found: vi.fn(),
    gone: vi.fn(),
  };
  return {
    ...parts,
    look: (at = note(), signal?: AbortSignal) => lookAtNote({ note: at, signal, ...parts }),
  };
}

it("reads a note again only when its version or the right to change it is another", async () => {
  const same = looking({ etag: '"1"', allow: "read write" });
  expect(await same.look()).toBe(false);
  expect(same.store.read).not.toHaveBeenCalled();
  const moved = looking({ etag: '"2"' });
  expect(await moved.look()).toBe(true);
  expect(moved.found).toHaveBeenCalledExactlyOnceWith(note({ etag: '"2"' }));
  // A server that names no version is read to see.
  const silent = looking({});
  silent.store.read.mockResolvedValueOnce(note());
  expect(await silent.look()).toBe(false);
  expect(silent.found).not.toHaveBeenCalled();
  silent.store.read.mockResolvedValueOnce(undefined);
  expect(await silent.look()).toBe(true);
  const narrowed = looking({ etag: '"1"', allow: "read" });
  narrowed.store.read.mockResolvedValueOnce(note({ readOnly: true }));
  await narrowed.look();
  expect(narrowed.found).toHaveBeenCalledOnce();
});

// No version on both sides used to count as the same version, so a change never showed.
it("shows a change on a server that names no version", async () => {
  const silent = looking({});
  const changed = note({ etag: null, body: "<p>Other words</p>" });
  silent.store.read.mockResolvedValueOnce(changed);
  expect(await silent.look(note({ etag: null }))).toBe(true);
  expect(silent.found).toHaveBeenCalledExactlyOnceWith(changed);
  silent.store.read.mockResolvedValueOnce(note({ etag: null }));
  expect(await silent.look(note({ etag: null }))).toBe(false);
  expect(silent.found).toHaveBeenCalledOnce();
});

it("changes nothing when its answer comes after the look was given up", async () => {
  const at = looking({ etag: '"2"' });
  const stop = new AbortController();
  at.store.read.mockImplementationOnce(async () => {
    stop.abort();
    return note({ etag: '"2"' });
  });
  await at.look(note(), stop.signal);
  expect(at.found).not.toHaveBeenCalled();
  await at.look(note(), stop.signal);
  expect(at.gone).toHaveBeenCalledOnce();
});

it("saves waiting words when the pod has moved on, which brings the other words in", async () => {
  const behind = looking({ etag: '"2"' }, { status: "saving", etag: '"1"' });
  expect(await behind.look()).toBe(true);
  expect(behind.flush).toHaveBeenCalledOnce();
  expect(behind.found).not.toHaveBeenCalled();
  for (const waiting of [
    { status: "saving", etag: '"2"' },
    { status: "conflict", etag: '"1"' },
  ] as const) {
    const settled = looking({ etag: '"2"' }, waiting);
    expect(await settled.look()).toBe(true);
    expect(settled.flush).not.toHaveBeenCalled();
  }
  const narrowed = looking({ etag: '"1"', allow: "read" }, { status: "saving", etag: '"1"' });
  await narrowed.look();
  expect(narrowed.found).toHaveBeenCalledExactlyOnceWith(note({ readOnly: true }));
});

it.each([
  [403, "denied"],
  [404, "missing"],
  [410, "missing"],
  [500, undefined],
])("tells an answer of %s as %s", async (status, why) => {
  const at = looking({ status, etag: '"1"' });
  await at.look();
  expect(at.gone).toHaveBeenCalledExactlyOnceWith(why);
});

it("leaves the other person's pictures out of a note of one's own", () => {
  expect(withoutPictures("<p>Words</p>")).toEqual({ html: "<p>Words</p>", pictures: 0 });
  expect(withoutPictures('<p>Words</p><img src="https://bob.example/a.png">')).toEqual({
    html: "<p>Words</p>",
    pictures: 1,
  });
});

it("asks again for a picture that is shared a moment after the text that shows it", async () => {
  const http = vi.fn(async (_input: unknown, _init?: RequestInit) => new Response("x"));
  const read = patientImageFetch(http as typeof fetch);
  const picture = "https://bob.example/notes/media/a.png";
  const refused = () => new Response(null, { status: 403 });
  expect((await read(picture)).status).toBe(200);
  expect(http).toHaveBeenCalledOnce();
  http.mockResolvedValueOnce(refused());
  const later = read(picture);
  await vi.advanceTimersByTimeAsync(1500);
  expect((await later).status).toBe(200);
  // One that stays refused is given up on.
  http.mockClear();
  http.mockImplementation(async () => refused());
  const never = read(picture);
  await vi.advanceTimersByTimeAsync(60_000);
  expect((await never).status).toBe(403);
  expect(http).toHaveBeenCalledTimes(4);
  // And one that nobody looks at any more isn't asked for again.
  http.mockClear();
  const stop = new AbortController();
  const left = read(picture, { signal: stop.signal });
  const ended = expect(left).rejects.toThrow();
  await vi.advanceTimersByTimeAsync(100);
  stop.abort();
  await vi.advanceTimersByTimeAsync(60_000);
  await ended;
  expect(http).toHaveBeenCalledOnce();
});
