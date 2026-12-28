// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
const routing = vi.hoisted(() => ({ params: new URLSearchParams() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => routing.params,
}));

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  Toaster,
  toast,
} from "@jeswr/suite-ui";
import {
  StarMark,
  StarMenuItem,
  StarredRoute,
  starredHref,
} from "../src/apps/chat/components/starred";
import { ChatClient, type Message } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession, useChat } from "../src/apps/chat/state/chat-context";
import { StarredStore, starredOf } from "../src/apps/chat/state/starred";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { PrivateContainerError } from "../src/lib/private-container";
import { encodeRef } from "../src/lib/refs";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
let pod: ReturnType<typeof createDemoPod>;
let session: ChatSession;
let client: ChatClient;
let room: string;
let said: Message;
beforeEach(async () => {
  pod = createDemoPod({ root: ROOT });
  session = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  localStorage.clear();
  routing.params = new URLSearchParams();
  client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false, undefined, "demo");
  room = (await client.createRoom({ name: "Garden", members: [BOB] })).url;
  said = await client.send(room, "The *beans* are up");
});
afterEach(() => vi.restoreAllMocks());
let chat: ChatClient;
/** The client Chat itself uses, which has the list the page shows. */
function Client() {
  chat = useChat().client;
  return null;
}
const inChat = (...children: Parameters<typeof mount>[0][]) =>
  mount(h(ChatProvider, { session, children: [h(Client, { key: "client" }), ...children] }));
const menu = (message: Message) => [
  h(StarMark, { key: "mark", id: message.id }),
  h(DropdownMenu, {
    key: "menu",
    children: [
      h(DropdownMenuTrigger, { key: "t", "aria-label": "Message actions" }),
      h(DropdownMenuContent, { key: "c", children: h(StarMenuItem, { room, message }) }),
    ],
  }),
];
const choose = async (host: Element, name: string) => {
  await key(host.querySelector('[aria-label="Message actions"]') as Element, "Enter");
  const item = document.querySelector('[role="menuitem"]') as HTMLElement;
  expect(item.textContent).toBe(name);
  await click(item);
};
const mark = (host: Element) => host.querySelector('[aria-label="Starred"]');
const star = (message: Message, preview = "The beans are up") =>
  client.saveStar({
    star: {
      id: message.id,
      room,
      author: message.author,
      published: message.published,
      inReplyTo: message.inReplyTo,
      preview,
    },
  });
const rows = (host: Element) => [...host.querySelectorAll<HTMLElement>(".chat-starred > li")];

it("stars a message from its menu, marks it, and takes the star away again", async () => {
  const { host } = await inChat(...menu(said));
  expect(mark(host)).toBeNull();
  await choose(host, "Star message");
  expect(mark(host)).not.toBeNull();
  await vi.waitFor(async () =>
    expect(await client.starredMessages()).toMatchObject([
      { id: said.id, room, author: ME, preview: "The beans are up" },
    ]),
  );
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  await choose(host, "Remove star");
  expect(mark(host)).toBeNull();
  await vi.waitFor(async () => expect(await client.starredMessages()).toEqual([]));
});

it("offers Undo for both", async () => {
  const { host } = await inChat(...menu(said), h(Toaster, { key: "toasts" }));
  const undo = async (after: string) => {
    const button = await vi.waitFor(() => {
      const found = [...document.querySelectorAll("[data-sonner-toast]")]
        .find((node) => node.textContent?.includes(after))
        ?.querySelector("[data-button]");
      expect(found).toBeTruthy();
      return found as Element;
    });
    await click(button);
  };
  await choose(host, "Star message");
  await undo("Message starred");
  await vi.waitFor(() => expect(mark(host)).toBeNull());
  await vi.waitFor(async () => expect(await client.starredMessages()).toEqual([]));
  await star(said);
  await act(() => starredOf(chat).read());
  await choose(host, "Remove star");
  await undo("Star removed");
  await vi.waitFor(() => expect(mark(host)).not.toBeNull());
});

it("takes the star back, and says why, when it could not be saved", async () => {
  const error = vi.spyOn(toast, "error");
  const save = vi.spyOn(ChatClient.prototype, "saveStar");
  save.mockRejectedValueOnce(new PrivateContainerError("starred messages"));
  const { host } = await inChat(...menu(said));
  await choose(host, "Star message");
  await vi.waitFor(() => expect(mark(host)).toBeNull());
  expect(error).toHaveBeenLastCalledWith("Couldn't star the message", {
    description: "Your pod couldn't confirm a private place for the list, so nothing was saved.",
  });
  save.mockRejectedValueOnce(new Error("offline"));
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  await choose(host, "Star message");
  await vi.waitFor(() =>
    expect(error).toHaveBeenLastCalledWith("Couldn't save that. Try again.", undefined),
  );
  expect(mark(host)).toBeNull();
});

it("lists stars as the messages are now: edited, deleted, or out of reach", async () => {
  const other = await client.send(room, "Slugs again", { at: new Date(Date.now() - 1000) });
  await star(said);
  await star(other, "Slugs again");
  await client.saveStar({
    star: {
      id: "https://far.example/chat/rooms/x/2026/01/02.ttl#m",
      room: "https://far.example/chat/rooms/x/",
      author: BOB,
      published: "2026-01-02T09:00:00.000Z",
      inReplyTo: undefined,
      preview: "Kept elsewhere",
    },
  });
  await client.messages(room);
  await client.edit(room, said.id, "The beans are down");
  await client.remove(room, other.id);
  const writes = vi.fn();
  const reach = session.fetch;
  vi.spyOn(session, "fetch").mockImplementation((input, init) => {
    if ((init?.method ?? "GET") !== "GET") writes(String(input));
    expect(String(input)).not.toContain("far.example");
    return reach(input, init);
  });
  const { host } = await inChat(h(StarredRoute, { key: "page" }));
  await vi.waitFor(() => expect(host.textContent).toContain("This message was deleted"));
  await vi.waitFor(() => expect(host.textContent).toContain("The beans are down"));
  const [first, second, third] = rows(host);
  expect(first?.textContent).toMatch(/^You.*in Garden.*The beans are down$/);
  expect(first?.querySelector("a")?.getAttribute("href")).toMatch(/^\/chat\/r\/.*\?message=/);
  expect(second?.textContent).not.toContain("Slugs");
  expect(third?.textContent).toContain("in a conversation at far.example");
  expect(third?.textContent).toContain("Kept elsewhere");
  expect(third?.textContent).toContain("Chat can't read this conversation now.");
  // Reading the list never writes to the pod.
  expect(writes.mock.calls.flat().filter((url) => url.includes("chat-starred"))).toEqual([]);
});

it("takes a star away in the list, moves on to the next row, and says when none is left", async () => {
  const other = await client.send(room, "Slugs again", { at: new Date(Date.now() - 1000) });
  await star(said);
  await star(other, "Slugs again");
  const { host } = await inChat(h(StarredRoute, { key: "page" }));
  await vi.waitFor(() => expect(rows(host)).toHaveLength(2));
  await click(rows(host)[0]?.querySelector("button") as Element);
  expect(rows(host)).toHaveLength(1);
  expect(document.activeElement).toBe(rows(host)[0]?.querySelector("button"));
  await click(rows(host)[0]?.querySelector("button") as Element);
  expect(host.textContent).toContain("No starred messages");
  await vi.waitFor(async () => expect(await client.starredMessages()).toEqual([]));
});

it("leaves out what somebody blocked wrote, also when only the room says it was them", async () => {
  const eve = "https://eve.example/#me";
  await star(said);
  await star({ ...said, id: `${said.id}2`, author: eve }, "From Eve");
  await client.saveBlocked(eve, true);
  const { host } = await inChat(h(StarredRoute, { key: "page" }));
  await vi.waitFor(() => expect(rows(host)).toHaveLength(1));
  expect(host.textContent).not.toContain("From Eve");
});

it("lists one conversation's stars with a way back, and more at a time as asked", async () => {
  expect(starredHref()).toBe("/chat/starred");
  routing.params = new URLSearchParams(starredHref(room).split("?")[1]);
  for (let index = 0; index < 32; index++)
    await star({ ...said, id: `${said.id}-${index}` }, `Number ${index}`);
  await client.saveStar({
    star: {
      id: `${ROOT}chat/rooms/other/2026/01/02.ttl#m`,
      room: `${ROOT}chat/rooms/other/`,
      author: ME,
      published: undefined,
      inReplyTo: undefined,
      preview: "In another room",
    },
  });
  const { host } = await inChat(h(StarredRoute, { key: "page" }));
  await vi.waitFor(() => expect(rows(host)).toHaveLength(30));
  expect(host.querySelector(`a[href="/chat/r/${encodeRef(room)}"]`)?.textContent).toBe(
    "Back to the conversation",
  );
  await click(
    [...host.querySelectorAll("button")].find((b) => b.textContent === "Show more") as Element,
  );
  expect(rows(host)).toHaveLength(32);
  expect(host.textContent).not.toContain("In another room");
});

it("offers to try again when the list can't be read", async () => {
  const load = vi.spyOn(ChatClient.prototype, "starredMessages").mockRejectedValue(new Error("no"));
  const { host } = await inChat(h(StarredRoute, { key: "page" }));
  await vi.waitFor(() => expect(host.querySelector("button")).not.toBeNull());
  load.mockRestore();
  await click(host.querySelector("button") as Element);
  await vi.waitFor(() => expect(host.textContent).toContain("No starred messages"));
});

it("reads the list again on returning to the tab, at most once a minute, and keeps it if that fails", async () => {
  vi.useFakeTimers();
  try {
    const starredMessages = vi.fn(
      async () => [{ id: "a", room, published: "2026-01-01" }] as never,
    );
    const store = new StarredStore({ starredMessages, saveStar: vi.fn() });
    const stop = store.subscribe(() => {});
    await vi.advanceTimersByTimeAsync(0);
    expect(store.snapshot()).toMatchObject({ status: "ready", messages: [{ id: "a" }] });
    window.dispatchEvent(new Event("focus"));
    expect(starredMessages).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    starredMessages.mockRejectedValueOnce(new Error("no"));
    window.dispatchEvent(new Event("focus"));
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(starredMessages).toHaveBeenCalledTimes(2);
    expect(store.snapshot()).toMatchObject({ status: "ready", messages: [{ id: "a" }] });
    stop();
    window.dispatchEvent(new Event("focus"));
    expect(starredMessages).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it("saves changes one after the other, showing each at once", async () => {
  const first = deferred<never>();
  const saveStar = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue([]);
  const store = new StarredStore({ starredMessages: async () => [], saveStar });
  await store.read();
  const one = {
    id: "a",
    room,
    author: ME,
    published: "2026-01-01",
    inReplyTo: undefined,
    preview: "",
  };
  const adding = store.change({ star: one });
  const removing = store.change({ unstar: "a" });
  expect(store.snapshot().messages).toEqual([]);
  await Promise.resolve();
  expect(saveStar).toHaveBeenCalledTimes(1);
  first.resolve([one] as never);
  await adding;
  await removing;
  expect(saveStar.mock.calls).toEqual([[{ star: one }], [{ unstar: "a" }]]);
  expect(store.snapshot().messages).toEqual([]);
  expect(starredOf(client)).toBe(starredOf(client));
  await act(() => {});
});
