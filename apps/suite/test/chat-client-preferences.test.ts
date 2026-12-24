// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { RdfFetchError } from "@jeswr/fetch-rdf";
import { expect, it, vi } from "vitest";
import { classifyChatError, PreferencesStore } from "../src/apps/chat/lib/client";
import {
  ChatIoError,
  changeRoomSetting,
  parseChatSettings,
  putRoomSettings,
  type RoomSetting,
  roomSettings,
} from "../src/apps/chat/lib/model";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.demo.pod/";
const ROOM = `${ROOT}chat/rooms/one/`;
it("uses create/update preconditions and rejects stale preference writes", async () => {
  const pod = createDemoPod({ root: ROOT });
  const store = new PreferencesStore(pod.fetch, ROOT);
  expect(await store.read()).toEqual({ data: [], etag: null });
  await store.write([{ roomId: ROOM, lastRead: null }], null);
  const first = await store.read();
  await expect(store.write([], null)).rejects.toMatchObject({ status: 412 });
  await store.write([{ roomId: ROOM, lastRead: 10 }], first.etag);
  await expect(store.write([], first.etag)).rejects.toBeInstanceOf(ChatIoError);
  await expect(store.write([], 'W/"weak"')).rejects.toMatchObject({ code: "missing-etag" });
});
it("merges a winning concurrent marker and retries one preference conflict only", async () => {
  const pod = createDemoPod({ root: ROOT });
  const primary = new PreferencesStore(pod.fetch, ROOT);
  let raced = false;
  const fetch: typeof globalThis.fetch = async (input, init) => {
    if (init?.method === "PUT" && !raced) {
      raced = true;
      await primary.markRead(ROOM, new Date(50));
    }
    return pod.fetch(input, init);
  };
  const store = new PreferencesStore(fetch, ROOT);
  expect(await store.markRead(ROOM, new Date(10))).toEqual([{ roomId: ROOM, lastRead: 50 }]);
  const fail = vi.fn<typeof globalThis.fetch>(async (input, init) =>
    init?.method === "PUT" ? new Response(null, { status: 412 }) : pod.fetch(input, init),
  );
  await expect(new PreferencesStore(fail, ROOT).markRead(ROOM, new Date(60))).rejects.toMatchObject(
    { status: 412 },
  );
  expect(fail.mock.calls.filter(([, init]) => init?.method === "PUT")).toHaveLength(2);
});
it("validates JSON and validators and propagates read and nonconflict write failures", async () => {
  const response = (body: string, etag?: string) =>
    new Response(body, {
      headers: { "content-type": "application/json", ...(etag ? { etag } : {}) },
    });
  for (const body of [
    "{}",
    '{"chat.lastRead":[{"roomId":"javascript:alert(1)","lastRead":null}]}',
    '{"chat.lastRead":[{"roomId":"https://example.org/","lastRead":"bad"}]}',
    "bad JSON",
  ]) {
    await expect(
      new PreferencesStore(async () => response(body, '"one"'), ROOT).read(),
    ).rejects.toThrow();
  }
  await expect(
    new PreferencesStore(async () => response('{"chat.lastRead":[]}'), ROOT).read(),
  ).rejects.toMatchObject({ code: "missing-etag" });
  await expect(
    new PreferencesStore(async () => new Response(null, { status: 403 }), ROOT).read(),
  ).rejects.toMatchObject({ status: 403 });
  const fetch: typeof globalThis.fetch = async (_input, init) =>
    new Response(null, { status: init?.method === "PUT" ? 503 : 404 });
  await expect(new PreferencesStore(fetch, ROOT).markRead(ROOM, new Date(1))).rejects.toMatchObject(
    { status: 503 },
  );
  await expect(
    new PreferencesStore(fetch, ROOT).write([{ roomId: "bad", lastRead: null }], null),
  ).rejects.toThrow();
});

it("classifies transport errors once for the shared async surfaces without exposing raw messages", () => {
  for (const [status, category] of [
    [401, "reauth"],
    [403, "forbidden"],
    [404, "not-found"],
    [410, "not-found"],
    [412, "conflict"],
    [507, "quota"],
    [413, "too-large"],
    [429, "unreachable"],
    [503, "unreachable"],
    [400, "unknown"],
  ] as const)
    expect(classifyChatError({ status })).toBe(category);
  expect(classifyChatError(new TypeError("network"))).toBe("unreachable");
  expect(classifyChatError(new RdfFetchError("network", { cause: new TypeError("offline") }))).toBe(
    "unreachable",
  );
  expect(classifyChatError(new RdfFetchError("invalid RDF", { cause: new SyntaxError() }))).toBe(
    "unknown",
  );
  for (const error of [null, undefined, "unknown", {}, new SyntaxError("JSON"), { status: "503" }])
    expect(classifyChatError(error)).toBe("unknown");
});

const OTHER = `${ROOT}chat/rooms/two/`;
const setting = (roomId: string, on: Partial<Record<RoomSetting, boolean>>) => ({
  roomId,
  pinned: false,
  muted: false,
  archived: false,
  unread: false,
  ...on,
});
it("keeps settings and read positions beside each other in one file", async () => {
  const pod = createDemoPod({ root: ROOT });
  const store = new PreferencesStore(pod.fetch, ROOT);
  expect(store.snapshot()).toBeUndefined();
  const heard = vi.fn();
  const stop = store.subscribe(heard);
  await store.changeSettings((now) => changeRoomSetting(now, ROOM, "muted", true));
  await store.markRead(ROOM, new Date(10));
  await store.changeSettings((now) => ({ ...now, alerts: true }));
  const saved = {
    read: [{ roomId: ROOM, lastRead: 10 }],
    settings: { alerts: true, rooms: [setting(ROOM, { muted: true })] },
  };
  expect(store.snapshot()).toEqual(saved);
  // Another device reads the same, and is told only when something changed.
  const device = new PreferencesStore(pod.fetch, ROOT);
  expect((await device.read()).data).toEqual(saved.read);
  expect(device.snapshot()).toEqual(saved);
  heard.mockClear();
  await store.read();
  expect(heard).not.toHaveBeenCalled();
  await device.markRead(ROOM, new Date(20));
  await store.read();
  expect(heard).toHaveBeenCalledTimes(1);
  stop();
  await store.markRead(ROOM, new Date(30));
  expect(heard).toHaveBeenCalledTimes(1);
  expect(store.snapshot()?.settings).toEqual(saved.settings);
});
it("does not let an earlier read undo what was just saved", async () => {
  const pod = createDemoPod({ root: ROOT });
  let hold: Promise<void> | undefined;
  const store = new PreferencesStore(async (input, init) => {
    const held = hold;
    const response = await pod.fetch(input, init);
    await held;
    return response;
  }, ROOT);
  await store.markRead(ROOM, new Date(10));
  let release = () => {};
  hold = new Promise((resolve) => {
    release = resolve;
  });
  const early = store.read();
  hold = undefined;
  await store.changeSettings((now) => changeRoomSetting(now, ROOM, "pinned", true));
  release();
  await early;
  expect(store.snapshot()?.settings.rooms).toEqual([setting(ROOM, { pinned: true })]);
});
it("reads what it can of saved settings, and never writes over a file it can't read", async () => {
  expect(parseChatSettings(undefined)).toEqual({ alerts: false, rooms: [] });
  expect(parseChatSettings({ alerts: "yes", rooms: "none" })).toEqual({ alerts: false, rooms: [] });
  expect(
    parseChatSettings({
      alerts: true,
      rooms: [{ roomId: ROOM, muted: true, pinned: 1 }, { roomId: "javascript:x" }, null],
    }),
  ).toEqual({ alerts: true, rooms: [setting(ROOM, { muted: true })] });
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () => new Response("{}", { headers: { etag: '"one"' } }),
  );
  await expect(new PreferencesStore(fetch, ROOT).changeSettings((now) => now)).rejects.toThrow();
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("holds a conversation either pinned or archived, and forgets one with neither", () => {
  let now = changeRoomSetting({ alerts: false, rooms: [] }, OTHER, "pinned", true);
  now = changeRoomSetting(now, ROOM, "muted", true);
  expect(now.rooms.map(({ roomId }) => roomId)).toEqual([ROOM, OTHER]);
  now = changeRoomSetting(now, OTHER, "archived", true);
  expect(roomSettings(now, OTHER)).toEqual(setting(OTHER, { archived: true }));
  now = changeRoomSetting(now, OTHER, "pinned", true);
  expect(roomSettings(now, OTHER)).toEqual(setting(OTHER, { pinned: true }));
  now = changeRoomSetting(now, OTHER, "pinned", false);
  expect(now.rooms.map(({ roomId }) => roomId)).toEqual([ROOM]);
  expect(roomSettings(undefined, OTHER)).toEqual(setting(OTHER, {}));
});
it("keeps a conversation marked as unread until it is read, and can undo reading it", async () => {
  const pod = createDemoPod({ root: ROOT });
  const store = new PreferencesStore(pod.fetch, ROOT);
  await store.markRead(ROOM, new Date(10));
  await store.changeSettings((now) => changeRoomSetting(now, ROOM, "unread", true));
  await store.changeSettings((now) => changeRoomSetting(now, OTHER, "unread", true));
  await store.changeSettings((now) => changeRoomSetting(now, ROOM, "muted", true));
  // Another device sees the mark, and reading there clears it in the same write.
  const device = new PreferencesStore(pod.fetch, ROOT);
  await device.read();
  expect(roomSettings(device.snapshot()?.settings, ROOM).unread).toBe(true);
  await device.markRead(ROOM, new Date(20));
  expect(device.snapshot()?.settings.rooms).toEqual([
    setting(ROOM, { muted: true }),
    setting(OTHER, { unread: true }),
  ]);
  await device.unmarkRead(ROOM, new Date(20), 10, true);
  expect(device.snapshot()).toEqual({
    read: [{ roomId: ROOM, lastRead: 10 }],
    settings: {
      alerts: false,
      rooms: [setting(ROOM, { muted: true, unread: true }), setting(OTHER, { unread: true })],
    },
  });
  // Read further since then: undoing the earlier one changes nothing, and marks nothing.
  await device.markRead(ROOM, new Date(30));
  await device.markRead(ROOM, new Date(40));
  await device.unmarkRead(ROOM, new Date(30), 10, false);
  expect(device.snapshot()?.read).toEqual([{ roomId: ROOM, lastRead: 40 }]);
  expect(roomSettings(device.snapshot()?.settings, ROOM).unread).toBe(false);
});
it("puts one conversation's settings back exactly, and drops an entry with nothing set", () => {
  const before = roomSettings(
    changeRoomSetting({ alerts: true, rooms: [] }, ROOM, "pinned", true),
    ROOM,
  );
  const archived = changeRoomSetting({ alerts: true, rooms: [before] }, ROOM, "archived", true);
  expect(putRoomSettings(archived, before)).toEqual({ alerts: true, rooms: [before] });
  expect(putRoomSettings(archived, setting(ROOM, {}))).toEqual({ alerts: true, rooms: [] });
});
