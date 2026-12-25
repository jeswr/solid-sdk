// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { ContactsModel } from "../src/apps/contacts/lib/model/book";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
  pathname: "/chat",
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks,
  useSearchParams: () => mocks.params,
}));
vi.mock(
  "@/components/interim-shell/suite-frame",
  async () => import("../src/components/interim-shell/suite-frame"),
);
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));

import { ChatApp, ChatLanding } from "../src/apps/chat/components/chat-app";
import { ChatPage } from "../src/apps/chat/components/chat-page";
import { sortConversations } from "../src/apps/chat/components/conversation-list";
import { linkedPerson, NewRoomPage } from "../src/apps/chat/components/new-room";
import { RoomView } from "../src/apps/chat/components/room";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const CAROL = `${ROOT}people/carol#me`;
let pod: ReturnType<typeof createDemoPod>;
let client: ChatClient;
beforeEach(async () => {
  pod = createDemoPod({ root: ROOT });
  client = new ChatClient(pod.fetch, ROOT, ME);
  mocks.params = new URLSearchParams();
  mocks.pathname = "/chat";
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
  for (const [name, id] of [
    ["Bob Fennick", BOB],
    ["Carol Wilder", CAROL],
  ] as const)
    await pod.fetch(id.split("#")[0] as string, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `<${id}> <http://xmlns.com/foaf/0.1/name> "${name}".`,
    });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  mocks.replace.mockClear();
  mocks.push.mockClear();
  localStorage.clear();
});
const narrow = () => {
  const original = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...original(query),
    matches: query === "(max-width: 1023px)",
  }));
};
const list = (host: Element) => {
  const rows = [...host.querySelectorAll('nav[aria-label="Conversations"] .chat-room-link')];
  return rows.map((row) => ({
    label: row.querySelector(".chat-room-label")?.textContent,
    preview: row.querySelector(".chat-room-preview")?.textContent,
    initials: row.querySelector(".chat-avatar")?.textContent,
    square: row.querySelector(".chat-avatar")?.hasAttribute("data-room"),
    unread: row.hasAttribute("data-unread"),
    time: row.querySelector("time")?.getAttribute("datetime"),
  }));
};
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

it("lists conversations by latest message, with initials, a readable preview, time and unread", async () => {
  // At midday: just after midnight, "20 minutes ago" is before the day the rooms were made.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setUTCHours(12, 0, 0, 0) });
  const bob = new ChatClient(pod.fetch, ROOT, BOB);
  const garden = await client.createRoom({ name: "Garden club", members: [BOB] });
  const direct = await client.createDirect(CAROL);
  const empty = await client.createRoom({ name: "Empty", members: [] });
  await client.send(garden.url, "Hi", { at: minutesAgo(30) });
  await bob.send(garden.url, `Plans: @[Sowing dates](${ROOT}tasks/a.ttl#it "chip:task") *today*`, {
    at: minutesAgo(20),
  });
  const last = await client.send(direct.url, "See you\nthere", { at: minutesAgo(10) });
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: empty.url }) }));
  await vi.waitFor(() => expect(list(view.host)[2]?.preview).toContain("Bob: "));
  expect(list(view.host)).toEqual([
    // A room nobody has written in sorts by when it was made: just now.
    expect.objectContaining({ label: "Empty", initials: "E", unread: false, time: undefined }),
    {
      label: "Carol Wilder",
      preview: "You: See you there",
      initials: "CW",
      square: false,
      unread: false,
      time: last.published,
    },
    expect.objectContaining({
      label: "Garden club",
      preview: "Bob: Plans: Sowing dates today",
      initials: "GC",
      square: true,
      unread: true,
    }),
  ]);
});

it("looks a quiet room up once and shows what was said last", async () => {
  const room = await client.createRoom({ name: "Quiet", members: [] });
  const created = new Date(Date.now() - 60 * 86_400_000);
  await client.send(room.url, "Months ago", { at: new Date(created.getTime() + 86_400_000) });
  vi.spyOn(ChatClient.prototype, "joinedRooms").mockResolvedValue([
    { ...room, created: created.toISOString() },
  ]);
  const latest = vi.spyOn(ChatClient.prototype, "latestMessage");
  narrow();
  const view = await mount(h(ChatApp, { children: h(ChatLanding) }));
  await vi.waitFor(() =>
    expect(view.host.querySelector("main .chat-room-preview")?.textContent).toBe("You: Months ago"),
  );
  expect(latest).toHaveBeenCalledWith(room.url);
  // The narrow layout never opens a room by itself.
  expect(mocks.replace).not.toHaveBeenCalled();
});

it("sorts by the latest message, then the creation time, then the address", () => {
  const room = (url: string, created?: string) => ({
    url,
    name: url,
    members: [],
    creator: ME,
    created,
    isDirect: false,
  });
  const rooms = [room("c"), room("b"), room("a", "2026-01-02T00:00:00Z"), room("d")];
  const latest = { author: ME, content: "x", published: "2026-02-01T00:00:00Z" };
  expect(
    sortConversations(rooms, (item) => (item.url === "d" ? latest : undefined)).map(
      ({ url }) => url,
    ),
  ).toEqual(["d", "a", "b", "c"]);
});

it("accepts only a person one can write to from a link", () => {
  expect(linkedPerson(BOB, ME)).toBe(BOB);
  expect(linkedPerson(ME, ME)).toBeUndefined();
  expect(linkedPerson(null, ME)).toBeUndefined();
  expect(linkedPerson("javascript:alert(1)", ME)).toBeUndefined();
  expect(linkedPerson(`https://a.example/${"x".repeat(2100)}`, ME)).toBeUndefined();
});

it("opens the existing direct message with the person a link names", async () => {
  const direct = await client.createDirect(BOB);
  window.history.replaceState(null, "", "/chat/new");
  mocks.params = new URLSearchParams({ with: BOB });
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(window.location.pathname).toBe(`/chat/r/${encodeRef(direct.url)}`));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("offers to start a direct message with a person not written to yet", async () => {
  const group = await client.createRoom({ name: "Both", members: [BOB] });
  mocks.params = new URLSearchParams({ with: BOB });
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  await vi.waitFor(() =>
    expect(dialog()?.querySelector('[aria-label="Selected people"]')?.textContent).toContain(
      "Bob Fennick",
    ),
  );
  expect(dialog().querySelector('button[type="submit"]')?.textContent).toBe("Start direct message");
  // A room that happens to include them is not the direct message.
  expect(mocks.replace).not.toHaveBeenCalledWith(`/chat/r/${encodeRef(group.url)}`);
  await click(dialog().querySelector('button[type="submit"]') as Element);
  await vi.waitFor(() => expect(dialog().textContent).toContain("Send them the link"));
  await vi.waitFor(() =>
    expect(dialog().textContent).toContain("nothing has been sent to Bob Fennick."),
  );
});

it("returns to the conversation list when the narrow form is closed", async () => {
  await client.createRoom({ name: "Garden", members: [] });
  narrow();
  window.history.replaceState(null, "", "/chat/new");
  const view = await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() =>
    expect(view.host.querySelector("main .chat-room-label")?.textContent).toBe("Garden"),
  );
  const cancel = [...document.querySelectorAll('[role="dialog"] button')].find(
    (node) => node.textContent === "Cancel",
  );
  await click(cancel as Element);
  expect(window.location.pathname).toBe("/chat");
});

it("offers contacts with an account, by name and without asking for their profiles", async () => {
  const contacts = new ContactsModel(pod.fetch, ROOT);
  await contacts.createAddressBook({ title: "Contacts" });
  const book = await contacts.loadAddressBook();
  await contacts.createContact(book, { name: "Dana Outside", webId: "https://dana.example/#me" });
  await contacts.createContact(book, { name: "Paper Only", emails: ["paper@example.org"] });
  await contacts.createContact(book, { name: "Quill Only" });
  await contacts.createContact(book, {
    name: "Bo Elsewhere",
    webId: "https://bo.example/dance/card#me",
  });
  const profile = vi.spyOn(ChatClient.prototype, "profile");
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  const input = document.querySelector('[role="combobox"]') as HTMLInputElement;
  const type = (text: string) =>
    act(() => {
      input.focus();
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
        input,
        text,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  await type("dan");
  await vi.waitFor(() =>
    expect(document.querySelector('[role="option"]')?.textContent).toContain("Dana Outside"),
  );
  // "dan" is in Bo's address, which is not what someone typing a name means.
  expect(document.querySelectorAll('[role="option"]')).toHaveLength(1);
  expect(profile.mock.calls.flat()).not.toContain("https://dana.example/#me");
  // Someone without an account is found too, with why they can't be chosen and what to do.
  const option = () => document.querySelector('[role="option"]') as HTMLElement;
  await type("paper");
  expect(option().textContent).toContain("No Solid account yet");
  await click(option());
  const instead = () => document.querySelector(".su-instead") as HTMLElement;
  expect(instead().textContent).toContain("Paper Only has no Solid account yet");
  expect(instead().querySelector("a")?.textContent).toBe("Email Paper Only");
  expect(instead().querySelector("a")?.getAttribute("href")).toBe(
    "/mail/compose?to=paper%40example.org",
  );
  expect(document.querySelector('[aria-label="Selected people"]')).toBeNull();
  await type("quill");
  await click(option());
  expect(instead().querySelector("a")).toBeNull();
  expect(instead().textContent).toContain("no email address for them either");
});

/** The button named by the text it shows a screen reader, leaving out what is hidden from one. */
const personButton = (root: Element, selector: string, person: string) =>
  [...root.querySelectorAll(selector)].find((button) => {
    const read = button.cloneNode(true) as Element;
    for (const hidden of read.querySelectorAll('[aria-hidden="true"]')) hidden.remove();
    return !button.hasAttribute("aria-hidden") && read.textContent === person;
  });

it("offers Message and Contacts on a person, from their name in a room", async () => {
  const room = await client.createRoom({ name: "Garden", members: [BOB, CAROL] });
  await new ChatClient(pod.fetch, ROOT, BOB).send(room.url, "Hello");
  await new ChatClient(pod.fetch, ROOT, CAROL).send(room.url, "Hi", { at: new Date() });
  await client.send(room.url, "Mine");
  const contacts = new ContactsModel(pod.fetch, ROOT);
  await contacts.createAddressBook({ title: "Contacts" });
  await contacts.createContact(await contacts.loadAddressBook(), {
    name: "Carol Wilder",
    webId: CAROL,
  });
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: room.url }) }));
  const name = (person: string) =>
    personButton(view.host, ".chat-message-name button", person) as HTMLElement;
  await vi.waitFor(() => expect(name("Bob Fennick")).toBeDefined());
  const menu = async (person: string) => {
    await key(name(person), "Enter");
    await vi.waitFor(() =>
      expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("Looking"),
    );
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((item) => [
      item.textContent?.trim(),
      item.getAttribute("href"),
    ]);
    await key(document.querySelector('[role="menu"]') as Element, "Escape");
    return items;
  };
  expect(await menu("Bob Fennick")).toEqual([
    ["Message", `/chat/new?${new URLSearchParams({ with: BOB })}`],
    [
      "Add to contacts",
      `/contacts/new?${new URLSearchParams({ name: "Bob Fennick", webid: BOB })}`,
    ],
    ["Block", null],
  ]);
  expect((await menu("Carol Wilder"))[1]).toEqual([
    "Open in Contacts",
    `/contacts?${new URLSearchParams({ q: "Carol Wilder" })}`,
  ]);
  // The avatar opens the same menu for a pointer, and hands focus to its message afterwards.
  const avatar = name("Bob Fennick").closest("article")?.querySelector(".chat-person") as Element;
  expect(avatar.getAttribute("aria-hidden")).toBe("true");
  await key(avatar, "Enter");
  await key(document.querySelector('[role="menu"]') as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(avatar.closest("article")));
  // One's own name has nothing to offer.
  expect(name("Alice")).toBeUndefined();
});

const chosen = () =>
  [...document.querySelectorAll('[role="dialog"] button[aria-label^="Remove "]')].map((button) =>
    button.getAttribute("aria-label")?.slice("Remove ".length),
  );
const linkTo = (...people: string[]) => new URLSearchParams(people.map((id) => ["with", id]));

it("opens the form for a room with everyone a link names, once each and without oneself", async () => {
  mocks.params = linkTo(BOB, ME, CAROL, BOB, "javascript:alert(1)");
  // A direct message with one of them isn't what was asked for.
  await client.createDirect(BOB);
  const view = await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(chosen()).toEqual([BOB, CAROL]));
  expect(mocks.replace).not.toHaveBeenCalled();
  const create = () => document.querySelector('[role="dialog"] button[type="submit"]') as Element;
  expect(create().textContent).toBe("Create room");
  // Another link while the form is up is for other people: it is filled in again.
  mocks.params = linkTo(CAROL);
  await view.render(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(chosen()).toEqual([CAROL]));
  expect(create().textContent).toBe("Start direct message");
  mocks.params = linkTo(CAROL, BOB);
  await view.render(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(chosen()).toEqual([CAROL, BOB]));
  await click(create());
  await vi.waitFor(async () => {
    const rooms = await client.joinedRooms();
    const made = rooms.find((room) => !("error" in room) && !room.isDirect);
    expect(made).toMatchObject({ members: expect.arrayContaining([ME, CAROL, BOB]) });
  });
});

it("still opens the direct message with somebody a link names twice", async () => {
  const direct = await client.createDirect(BOB);
  window.history.replaceState(null, "", "/chat/new");
  mocks.params = linkTo(BOB, BOB, ME);
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(window.location.pathname).toBe(`/chat/r/${encodeRef(direct.url)}`));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("puts at most 50 people from a link in the form", async () => {
  mocks.params = linkTo(...Array.from({ length: 60 }, (_, i) => `${ROOT}people/p${i}#me`));
  await mount(h(ChatApp, { children: h(NewRoomPage) }));
  await vi.waitFor(() => expect(chosen()).toHaveLength(50));
});

it("heads a direct message with the person and a room with its members, each with a way back", async () => {
  const direct = await client.createDirect(BOB);
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: direct.url }) }));
  const header = () => view.host.querySelector(".chat-room-header") as HTMLElement;
  expect(header().querySelector('a[href="/chat"]')?.getAttribute("aria-label")).toBe(
    "Back to conversations",
  );
  await vi.waitFor(() => expect(personButton(header(), "button", "Bob Fennick")).toBeDefined());
  expect(header().querySelector(".chat-members")).toBeNull();
  const options = async () => {
    await key(header().querySelector('[aria-label="Conversation options"]') as Element, "Enter");
    const items = [...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent);
    await key(document.querySelector('[role="menu"]') as Element, "Escape");
    return items;
  };
  const always = [
    "Mark as unread",
    "Pin to the top",
    "Mute",
    "Archive",
    "Search in this conversation",
  ];
  expect(await options()).toEqual([
    ...always,
    "Copy link",
    "Remove from my list",
    "Starred messages",
  ]);
  const room = await client.createRoom({ name: "Garden", members: [BOB] });
  await view.render(h(ChatApp, { children: h(RoomView, { url: room.url }) }));
  await vi.waitFor(() =>
    expect(header().querySelector(".chat-members")?.getAttribute("aria-label")).toBe("2 members"),
  );
  expect(await options()).toEqual([
    ...always,
    "Copy invite link",
    "Leave room",
    "Starred messages",
  ]);
});

it("shows what the address says, whichever of Chat's pages was loaded", async () => {
  await client.createRoom({ name: "Garden", members: [] });
  narrow();
  const page = () => h(ChatApp, null, h(ChatPage, null, "Search results"));
  mocks.pathname = "/chat/search";
  const view = await mount(page());
  expect(view.host.querySelector("main")?.textContent).toContain("Search results");
  mocks.pathname = "/chat/new";
  await view.render(page());
  await vi.waitFor(() =>
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain("New conversation"),
  );
  mocks.pathname = "/chat";
  await view.render(page());
  await vi.waitFor(() =>
    expect(view.host.querySelector("main .chat-room-label")?.textContent).toBe("Garden"),
  );
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});
