// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY GPT-6.3 Astra
import { createOutbox } from "@jeswr/suite-sdk/offline";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import {
  ChatProvider,
  type ChatSession,
  useChat,
  useMessages,
  useRoom,
  useRooms,
  useSend,
} from "../src/apps/chat/state/chat-context";
import { ChatLocalState, pollDraftKey } from "../src/apps/chat/state/local-state";
import { chatOutboxNamespace } from "../src/apps/chat/state/outbox";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, deferred, h, mount } from "./drive-ui-dom";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});
function session(pod: ReturnType<typeof createDemoPod>, subscribe = true): ChatSession {
  return {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    ...(subscribe ? { subscribe: pod.subscribe } : {}),
  };
}
it("serialises poll draft edits and clears by revision, even with identical words and times", async () => {
  const key = pollDraftKey(`${ROOT}chat/rooms/tea/`);
  const a = new ChatLocalState(ME);
  const b = new ChatLocalState(ME);
  const text = "Same question";
  vi.useFakeTimers({ toFake: ["Date"] });
  const held = deferred<void>();
  let queue = held.promise;
  const request = vi.fn((_key: string, work: () => void) => {
    queue = queue.then(work);
    return queue;
  });
  const previous = Object.getOwnPropertyDescriptor(navigator, "locks");
  Object.defineProperty(navigator, "locks", { configurable: true, value: { request } });
  try {
    a.setDraft(key, text);
    expect(a.draft(key)).toBe(text);
    expect(new ChatLocalState(ME).draft(key)).toBe("");
    held.resolve();
    const sending = await a.savePollDraft(key, text, true);
    b.setDraft(key, text);
    await a.clearSentPoll(key, sending);
    expect(new ChatLocalState(ME).draft(key)).toBe(text);
    expect(request).toHaveBeenCalledTimes(4);
    expect(new Set(request.mock.calls.map(([name]) => name)).size).toBe(1);
    const newer = await b.savePollDraft(key, "Newer");
    b.setDraft(key, "Still writing");
    await b.clearSentPoll(key, newer);
    expect(b.draft(key)).toBe("Still writing");
    expect(new ChatLocalState(ME).draft(key)).toBe("Still writing");
  } finally {
    if (previous) Object.defineProperty(navigator, "locks", previous);
    else Reflect.deleteProperty(navigator, "locks");
  }
});
it.each([
  "available",
  "missing",
  "denied",
  "inaccessible",
])("preserves a newer poll already in storage when a different tab starts its send (locks %s)", async (locks) => {
  const previous = Object.getOwnPropertyDescriptor(navigator, "locks");
  if (locks !== "available")
    Object.defineProperty(navigator, "locks", {
      configurable: true,
      get() {
        if (locks === "inaccessible") throw new DOMException("Blocked", "SecurityError");
        if (locks === "missing") return undefined;
        return {
          request: async () => {
            throw new Error("Denied");
          },
        };
      },
    });
  try {
    const key = pollDraftKey(`${ROOT}chat/rooms/tea/`);
    const a = new ChatLocalState(ME);
    const b = new ChatLocalState(ME);
    // Start with an unversioned draft from an earlier release.
    a.write("draft", key, "Lunch?");
    expect(a.draft(key)).toBe("Lunch?");
    const dinner = await b.savePollDraft(key, "Dinner?");
    const sending = await a.savePollDraft(key, "Lunch? with retry details", true);
    expect(new ChatLocalState(ME).draft(key)).toBe("Dinner?");
    await a.clearSentPoll(key, sending);
    expect(a.draft(key)).toBe("Dinner?");
    expect(new ChatLocalState(ME).draft(key)).toBe("Dinner?");
    await b.clearSentPoll(key, dinner);
    expect(new ChatLocalState(ME).draft(key)).toBe("");
  } finally {
    if (previous) Object.defineProperty(navigator, "locks", previous);
    else Reflect.deleteProperty(navigator, "locks");
  }
});

it("loads rooms, pages backwards while retaining the current snapshot, and merges live edits", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "History", members: [] });
  const now = new Date();
  await client.send(room.url, "Recent", { at: now });
  const old = new Date(now.getTime() - 9 * 86400000);
  await client.send(room.url, "History", { at: old });
  let state!: ReturnType<typeof useMessages>;
  let joined!: ReturnType<typeof useRooms>;
  let chat!: ReturnType<typeof useChat>;
  function Probe() {
    state = useMessages(room.url);
    joined = useRooms();
    chat = useChat();
    return h("p", null, state.data?.messages.map((m) => m.content).join(","));
  }
  const view = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  expect(joined.status).toBe("ready");
  expect(view.host.textContent).toBe("Recent");
  await act(() => state.loadOlder());
  expect(view.host.textContent).toBe("History,Recent");
  await act(async () => {
    const incoming = await client.send(room.url, "Live");
    await client.edit(room.url, incoming.id, "Live edited");
    chat.invalidate();
  });
  expect(view.host.textContent).toBe("History,Recent,Live edited");
});
it("passes the weeks nobody wrote in, so the first press shows earlier messages", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Quiet", members: [] });
  const ago = (days: number) => ({ at: new Date(Date.now() - days * 86400000) });
  await client.send(room.url, "Recent", ago(10));
  await client.send(room.url, "Middle", ago(40));
  await client.send(room.url, "First", ago(80));
  let state!: ReturnType<typeof useMessages>;
  function Probe() {
    state = useMessages(room.url);
    return h("p", null, state.data?.messages.map((m) => m.content).join(","));
  }
  const view = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  await vi.waitFor(() => expect(view.host.textContent).toBe("Recent"));
  const settled = async (text: string) =>
    vi.waitFor(async () => {
      await act(() => {});
      expect(view.host.textContent).toBe(text);
    });
  await act(() => state.loadOlder());
  await settled("Middle,Recent");
  await act(() => state.loadOlder());
  await settled("First,Middle,Recent");
  // Nothing is left: the button goes, rather than doing nothing when pressed.
  await act(() => state.loadOlder());
  await vi.waitFor(async () => {
    await act(() => {});
    expect([state.status, state.data?.next]).toEqual(["ready", null]);
  });
  await view.unmount();
});
it("uses the filtered change channel and polls every 30 seconds when subscribe is missing", async () => {
  const pod = createDemoPod({ root: ROOT });
  let listener: (url: string) => void = () => {};
  const unsubscribe = vi.fn();
  const withChannel = {
    ...session(pod),
    subscribe: (changed: (url: string) => void) => {
      listener = changed;
      return unsubscribe;
    },
  };
  const list = vi.spyOn(ChatClient.prototype, "joinedRooms");
  function Probe() {
    const rooms = useRooms();
    return h("p", null, rooms.status);
  }
  const view = await mount(h(ChatProvider, { session: withChannel, children: h(Probe) }));
  // Keep IndexedDB's setImmediate task source live while advancing Chat's timers.
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
  });
  const calls = list.mock.calls.length;
  await act(async () => {
    listener(`${ROOT}drive/file.txt`);
    await vi.advanceTimersByTimeAsync(30);
  });
  expect(list).toHaveBeenCalledTimes(calls);
  await act(async () => {
    listener(`${ROOT}chat/rooms.ttl`);
    await vi.advanceTimersByTimeAsync(30);
  });
  expect(list).toHaveBeenCalledTimes(calls + 1);
  await view.unmount();
  expect(unsubscribe).toHaveBeenCalledOnce();
  const poll = await mount(h(ChatProvider, { session: session(pod, false), children: h(Probe) }));
  const before = list.mock.calls.length;
  await act(() => vi.advanceTimersByTimeAsync(29_999));
  expect(list).toHaveBeenCalledTimes(before);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(list).toHaveBeenCalledTimes(before + 1);
  await poll.unmount();
});
it("queues offline hook sends and flushes them on online", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Offline", members: [] });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let sender!: ReturnType<typeof useSend>;
  function Probe() {
    sender = useSend(room.url);
    return h("p", null, sender.data.map((m) => m.status ?? "sent").join(","));
  }
  const view = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  await act(() => sender.send("Queued"));
  expect(view.host.textContent).toBe("sending");
  const pending = sender.data[0];
  await view.unmount();
  const reopened = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  expect(sender.data[0]).toEqual(pending);
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(true);
  await act(() => window.dispatchEvent(new Event("online")));
  await vi.waitFor(async () => {
    await act(() => {});
    expect(reopened.host.textContent).toBe("sent");
  });
  expect((await client.messages(room.url)).messages[0]?.content).toBe("Queued");
});

it("queues Chat's pending sends in Chat's own outbox, never the shell's", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Isolated", members: [] });
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let sender!: ReturnType<typeof useSend>;
  function Probe() {
    sender = useSend(room.url);
    return null;
  }
  const view = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  await act(() => sender.send("Not a Drive write"));
  const shell = createOutbox({ webId: ME });
  const chat = createOutbox({ webId: ME, namespace: chatOutboxNamespace(ROOT) });
  try {
    await Promise.all([shell.ready, chat.ready]);
    expect(shell.pending()).toEqual([]);
    expect(chat.pending().map((item) => item.label)).toEqual(["Send chat message"]);
  } finally {
    shell.close();
    chat.close();
    await view.unmount();
  }
});

it("rehydrates and flushes pending sends when Chat remounts already online", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Reopen", members: [] });
  const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
  let sender!: ReturnType<typeof useSend>;
  function Probe() {
    sender = useSend(room.url);
    return null;
  }
  const view = await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  await act(() => sender.send("Survives Drive"));
  const pending = sender.data[0];
  await view.unmount();
  online.mockReturnValue(true);
  await mount(h(ChatProvider, { session: session(pod), children: h(Probe) }));
  await vi.waitFor(async () => {
    await act(() => {});
    expect((await client.messages(room.url)).messages[0]).toMatchObject({
      id: expect.stringMatching(new RegExp(`#${pending?.localId}$`)),
      published: pending?.published,
      content: "Survives Drive",
    });
  });
});
it("clears prior-room data on navigation and ignores late abandoned responses", async () => {
  const pod = createDemoPod({ root: ROOT });
  const a = deferred<Room>();
  const b = deferred<Room>();
  const roomA = `${ROOT}chat/rooms/a/`;
  const roomB = `${ROOT}chat/rooms/b/`;
  vi.spyOn(ChatClient.prototype, "room").mockImplementation((url) =>
    url === roomA ? a.promise : b.promise,
  );
  let current!: ReturnType<typeof useRoom>;
  function Probe({ url }: { url: string }) {
    current = useRoom(url);
    return h("p", null, current.data?.name ?? current.status);
  }
  const activeSession = session(pod);
  const view = await mount(
    h(ChatProvider, { session: activeSession, children: h(Probe, { url: roomA }) }),
  );
  await view.render(
    h(ChatProvider, { session: activeSession, children: h(Probe, { url: roomB }) }),
  );
  await act(() =>
    a.resolve({
      url: roomA,
      name: "Abandoned",
      members: [],
      isDirect: false,
      creator: undefined,
      created: undefined,
    }),
  );
  expect(view.host.textContent).toBe("loading");
  await act(() => b.reject(new Error("unavailable")));
  expect(current.status).toBe("error");
  expect(current.data).toBeUndefined();
  const replacement = {
    url: roomB,
    name: "Retried",
    members: [],
    isDirect: false,
    creator: undefined,
    created: undefined,
  };
  vi.spyOn(ChatClient.prototype, "room").mockResolvedValue(replacement);
  await act(() => current.retry());
  expect(view.host.textContent).toBe("Retried");
});

it("keeps the outbox instance across session-object rerenders while a send is in flight", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Stable queue", members: [] });
  const activeSession = session(pod);
  const original = ChatClient.prototype.send;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => {
    release = resolve;
  });
  const sending = vi.spyOn(ChatClient.prototype, "send").mockImplementation(async function (
    this: ChatClient,
    ...args: Parameters<ChatClient["send"]>
  ) {
    await delayed;
    return original.apply(this, args);
  });
  let chat!: ReturnType<typeof useChat>;
  let sender!: ReturnType<typeof useSend>;
  function Probe() {
    chat = useChat();
    sender = useSend(room.url);
    return null;
  }
  const view = await mount(h(ChatProvider, { session: activeSession, children: h(Probe) }));
  // send() now resolves on delivery, which this test holds back until release().
  await act(async () => {
    void sender.send("Only once");
  });
  await vi.waitFor(() => expect(sending).toHaveBeenCalledTimes(1));
  // Let the durable queue finish recording the entry, so the snapshot is its settled state.
  await vi.waitFor(() => expect(chat.outbox[0]?.queueId).toBeDefined());
  const snapshot = chat.outbox;
  await view.render(
    h(ChatProvider, { session: { ...activeSession, displayName: "New name" }, children: h(Probe) }),
  );
  expect(chat.outbox).toBe(snapshot);
  expect(sending).toHaveBeenCalledTimes(1);
  await act(async () => {
    release();
    await delayed;
  });
  expect(
    (await client.messages(room.url)).messages.filter((message) => message.content === "Only once"),
  ).toHaveLength(1);
});
it("keeps in-memory rows and sends through the rebuilt client when the session is rebuilt", async () => {
  const pod = createDemoPod({ root: ROOT });
  const foreign = "https://bob.example/chat/rooms/x/";
  const release = deferred<void>();
  const senders: unknown[] = [];
  vi.spyOn(ChatClient.prototype, "send").mockImplementation(async function (
    this: ChatClient,
    ...[room, text, input]: Parameters<ChatClient["send"]>
  ) {
    senders.push(this);
    await release.promise;
    return {
      id: `${room}2026/01/01.ttl#${input?.id}`,
      content: text,
      author: ME,
      mediaType: "text/plain",
      updated: undefined,
      tombstone: false,
      deleted: false,
      edited: false,
      reactions: [],
    };
  });
  let chat!: ReturnType<typeof useChat>;
  function Probe() {
    chat = useChat();
    return null;
  }
  const active = session(pod);
  const view = await mount(h(ChatProvider, { session: active, children: h(Probe) }));
  await act(async () => {
    void chat.send(foreign, "Unsaved");
  });
  await vi.waitFor(() => expect(senders).toHaveLength(1));
  const first = chat.client;
  expect(chat.outbox).toHaveLength(1);
  const snapshot = chat.outbox;
  // A new session version or display name rebuilds the client, not the queue.
  await view.render(
    h(ChatProvider, {
      session: { ...active, displayName: "Renamed", fetch: pod.fetch.bind(pod) },
      children: h(Probe),
    }),
  );
  expect(chat.client).not.toBe(first);
  expect(chat.outbox).toBe(snapshot);
  await act(async () => {
    release.resolve();
    await release.promise;
  });
  await vi.waitFor(() => expect(chat.outbox[0]?.status).toBeUndefined());
  expect(chat.outbox).toHaveLength(1);
  // A later send goes through the rebuilt client, not the one the queue was made with (D13).
  await act(async () => {
    void chat.send(foreign, "After the rebuild");
  });
  await vi.waitFor(() => expect(senders).toHaveLength(2));
  expect(senders[1]).toBe(chat.client);
  expect(senders[1]).not.toBe(first);
});

it("passes the session identity to the queue: a send cut short by a rebuild is resent, not failed (E9)", async () => {
  const pod = createDemoPod({ root: ROOT });
  const foreign = "https://bob.example/chat/rooms/rebuild/";
  const release = deferred<void>();
  const senders: unknown[] = [];
  vi.spyOn(ChatClient.prototype, "send").mockImplementation(async function (
    this: ChatClient,
    ...[room, text, input]: Parameters<ChatClient["send"]>
  ) {
    senders.push(this);
    if (senders.length === 1) {
      await release.promise;
      // The old session's fetch refuses once it was replaced.
      throw new Error("Sign in to continue");
    }
    return {
      id: `${room}2026/01/01.ttl#${input?.id}`,
      content: text,
      author: ME,
      mediaType: "text/plain",
      updated: undefined,
      tombstone: false,
      deleted: false,
      edited: false,
      reactions: [],
    };
  });
  let chat!: ReturnType<typeof useChat>;
  function Probe() {
    chat = useChat();
    return null;
  }
  const active = session(pod);
  const view = await mount(h(ChatProvider, { session: active, children: h(Probe) }));
  await act(async () => {
    void chat.send(foreign, "Across the rebuild");
  });
  await vi.waitFor(() => expect(senders).toHaveLength(1));
  // A same-account rebuild: a new session object while the request is out. The account stays
  // active, so only the session identity tells the queue the failure was not the message's.
  await view.render(
    h(ChatProvider, {
      session: { ...active, fetch: pod.fetch.bind(pod) },
      children: h(Probe),
    }),
  );
  await act(async () => {
    release.resolve();
    await release.promise;
  });
  await vi.waitFor(() => expect(senders).toHaveLength(2));
  expect(senders[1]).toBe(chat.client);
  await vi.waitFor(() => expect(chat.outbox[0]?.status).toBeUndefined());
  expect(chat.outbox.some((entry) => entry.status === "failed")).toBe(false);
  await view.unmount();
});

it("leaves a row pending, not failed, when the session's own fence says it is no longer active (D5)", async () => {
  const pod = createDemoPod({ root: ROOT });
  const own = `${ROOT}chat/rooms/fence/`;
  let live = true;
  const send = vi.spyOn(ChatClient.prototype, "send").mockRejectedValue(new Error("signed out"));
  let chat!: ReturnType<typeof useChat>;
  function Probe() {
    chat = useChat();
    return null;
  }
  const tree = () =>
    h(ChatProvider, { session: { ...session(pod), active: () => live }, children: h(Probe) });
  const view = await mount(tree());
  // While the session is active, a refused send is the message's failure.
  await act(async () => {
    void chat.send(own, "Refused");
  });
  await vi.waitFor(() => expect(chat.outbox[0]?.status).toBe("failed"));
  await act(() => chat.discard(chat.outbox[0]?.id as string));
  // The provider passes the session's fence to the queue: once it reports inactive, the same
  // failure is the sign-out's, and the row waits.
  live = false;
  send.mockClear();
  await act(async () => {
    void chat.send(own, "Cut short");
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(chat.outbox.map((entry) => entry.status)).toEqual(["sending"]);
  await view.unmount();
});
