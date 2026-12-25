// AUTHORED-BY Claude Opus 5.6
// What a row of the conversation list says, what can be done with it, and what the list leaves out.
import { act as reactAct } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import {
  ChatModelError,
  changeRoomSetting,
  type RoomSetting,
  roomSettings,
} from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { ChatLocalState } from "../src/apps/chat/state/local-state";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { encodeRef } from "../src/lib/refs";
import { act, click, deferred, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as unknown,
  pathname: "/chat",
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(),
  useParams: () => ({}),
}));
vi.mock("@/lib/session/pod-session", () => ({
  PodSessionProvider: ({ children }: { children: React.ReactNode }) => children,
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
const { ChatProvider } = await import("../src/apps/chat/state/chat-context");
const { ConversationsNav, FILTERS_FROM } = await import(
  "../src/apps/chat/components/conversation-list"
);
const { toast } = await import("@jeswr/suite-ui");

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
let pod: ReturnType<typeof createDemoPod>;
let mine: ChatClient;
let bobs: ChatClient;
beforeEach(() => {
  // At midday: just after midnight, "a minute ago" is before the day the rooms were made.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setUTCHours(12, 0, 0, 0) });
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  localStorage.clear();
  mocks.pathname = "/chat";
  pod = createDemoPod({ root: ROOT });
  mine = new ChatClient(pod.fetch, ROOT, ME);
  bobs = new ChatClient(pod.fetch, ROOT, BOB);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    publicFetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    subscribe: pod.subscribe,
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
const room = async (name: string, minutes: number, text = `In ${name}`, from = mine) => {
  const made = await mine.createRoom({ name, members: [BOB] });
  await from.send(made.url, text, { at: minutesAgo(minutes) });
  return made;
};
const open = async () => {
  const view = await mount(
    h(ChatProvider, {
      session: mocks.session as ChatSession,
      children: h(ConversationsNav),
    } as never),
  );
  return view.host;
};
const row = (host: ParentNode, name: string) =>
  [...host.querySelectorAll<HTMLElement>(".chat-list-row")].find(
    (node) => node.querySelector(".chat-room-label")?.textContent === name,
  ) as HTMLElement;
const preview = (host: ParentNode, name: string) =>
  row(host, name)?.querySelector(".chat-room-preview")?.textContent;
const names = (host: Element) =>
  [...host.querySelectorAll(".chat-room-label")].map((node) => node.textContent);
const items = () =>
  [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')].map((node) =>
    node.textContent?.trim(),
  );
const choose = async (label: string) => {
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (node) => node.textContent?.trim() === label,
  );
  if (!item) throw new Error(`No ${label} in ${items()}`);
  await click(item);
};
const more = (host: ParentNode, name: string) =>
  row(host, name).querySelector(`[aria-label="Options for ${name}"]`) as HTMLElement;
const pick = async (host: ParentNode, name: string, label: string) => {
  await key(more(host, name), "Enter");
  await choose(label);
};
const said = () => {
  const { title, action } = toast.getHistory().at(-1) as unknown as {
    title: { props: { children: string } };
    action?: { onClick(event: Event): void };
  };
  return { title: title.props.children, action };
};
const undo = () => act(async () => said().action?.onClick(new Event("click")));
const saved = async (url: string) => {
  await mine.preferences.read();
  return roomSettings(mine.preferences.snapshot()?.settings, url);
};
const set = (url: string, setting: RoomSetting, on = true) =>
  mine.preferences.changeSettings((now) => changeRoomSetting(now, url, setting, on));
const ready = (host: Element, name: string) =>
  vi.waitFor(() => expect(preview(host, name)).toBeTruthy());

const ALL = [
  "Mark as unread",
  "Pin to the top",
  "Mute",
  "Archive",
  "Search in this conversation",
  "Copy invite link",
  "Leave room",
];
it("offers the same actions from the row's button, a right click and the menu key", async () => {
  await room("Garden", 5);
  const host = await open();
  await ready(host, "Garden");
  await key(more(host, "Garden"), "Enter");
  expect(items()).toEqual(ALL);
  await key(document.querySelector('[role="menu"]') as Element, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(more(host, "Garden")));

  const link = row(host, "Garden").querySelector("a") as HTMLElement;
  await act(async () => {
    link.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  });
  expect(items()).toEqual(ALL);
  // Letting go after a long press is not a tap on the conversation under it.
  const tap = new MouseEvent("click", { bubbles: true, cancelable: true });
  await act(async () => {
    link.dispatchEvent(tap);
  });
  expect(tap.defaultPrevented).toBe(true);
  await key(document.querySelector('[role="menu"]') as Element, "Escape");
  await vi.waitFor(() => expect(items()).toEqual([]));

  await act(async () => link.focus());
  await key(link, "ContextMenu");
  await vi.waitFor(() => expect(items()).toEqual(ALL));
});

it("marks a conversation as unread until it is opened, with Undo", async () => {
  const garden = await room("Garden", 5);
  const host = await open();
  await ready(host, "Garden");
  const dot = () => row(host, "Garden").querySelector('[aria-label="Marked as unread"]');
  await pick(host, "Garden", "Mark as unread");
  await vi.waitFor(() => expect(dot()).not.toBeNull());
  expect(said().title).toBe("Marked as unread");
  expect((await saved(garden.url)).unread).toBe(true);
  await undo();
  await vi.waitFor(() => expect(dot()).toBeNull());

  await pick(host, "Garden", "Mark as unread");
  await vi.waitFor(() => expect(dot()).not.toBeNull());
  await click(row(host, "Garden").querySelector("a") as Element);
  await vi.waitFor(() => expect(dot()).toBeNull());
  expect((await saved(garden.url)).unread).toBe(false);
});

it("marks new messages as read without opening them, and brings them back with Undo", async () => {
  await room("Garden", 5, "Beans are up", bobs);
  const host = await open();
  const count = () => row(host, "Garden")?.querySelector(".chat-list-count");
  await vi.waitFor(() => expect(count()?.textContent).toContain("1"));
  await pick(host, "Garden", "Mark as read");
  await vi.waitFor(() => expect(count()).toBeNull());
  expect(said().title).toBe("Marked as read");
  await undo();
  await vi.waitFor(() => expect(count()?.textContent).toContain("1"));
});

it("undoes archiving a pinned conversation back to pinned", async () => {
  const garden = await room("Garden", 5);
  await set(garden.url, "pinned");
  const host = await open();
  await ready(host, "Garden");
  await vi.waitFor(() =>
    expect(row(host, "Garden").querySelector('[aria-label="Pinned"]')).not.toBeNull(),
  );
  await pick(host, "Garden", "Archive");
  await vi.waitFor(() => expect(host.textContent).toContain("Archived (1)"));
  expect(await saved(garden.url)).toMatchObject({ archived: true, pinned: false });
  await undo();
  await vi.waitFor(() => expect(host.textContent).not.toContain("Archived (1)"));
  expect(await saved(garden.url)).toMatchObject({ archived: false, pinned: true });
});

it("leaves a room from its row, and joins it again with Undo", async () => {
  await room("Garden", 5);
  const host = await open();
  await ready(host, "Garden");
  await pick(host, "Garden", "Leave room");
  await vi.waitFor(() => expect(row(host, "Garden")).toBeUndefined());
  expect(said().title).toBe("You left this room");
  await undo();
  await vi.waitFor(() => expect(row(host, "Garden")).toBeDefined());
});

it("says when a change could not be saved, and leaves the row as it was", async () => {
  await room("Garden", 5, "Beans are up", bobs);
  const host = await open();
  await vi.waitFor(() =>
    expect(row(host, "Garden")?.querySelector(".chat-list-count")).toBeTruthy(),
  );
  const failing = vi
    .spyOn(ChatClient.prototype, "leave")
    .mockRejectedValue(new TypeError("Failed to fetch"));
  await pick(host, "Garden", "Leave room");
  await vi.waitFor(() => expect(said().title).toBe("Couldn't leave this room"));
  expect(failing).toHaveBeenCalledTimes(1);
  expect(row(host, "Garden")).toBeDefined();
});

it("shows a draft in place of the last message and sorts by when it was written", async () => {
  const garden = await room("Garden", 60);
  await room("Books", 30);
  const host = await open();
  await ready(host, "Garden");
  expect(names(host)).toEqual(["Books", "Garden"]);
  const local = new ChatLocalState(ME);
  local.setDraft(garden.url, "Shall we *water*");
  const again = await open();
  await vi.waitFor(() => expect(preview(again, "Garden")).toBe("Draft: Shall we water"));
  await vi.waitFor(() => expect(names(again)).toEqual(["Garden", "Books"]));
  // The conversation on screen shows its draft itself.
  mocks.pathname = `/chat/r/${encodeRef(garden.url)}`;
  const inside = await open();
  await vi.waitFor(() => expect(preview(inside, "Garden")).toBe("You: In Garden"));
  expect(names(inside)).toEqual(["Books", "Garden"]);
});

it("names photos, voice messages and files by what they are", async () => {
  const file = (made: Room, name: string) => `${made.url}12345678-${encodeURIComponent(name)}`;
  for (const [name, attached, words] of [
    ["Beach", "sea.jpg", "Photo"],
    ["Calls", "Voice message 2026-12-24 09.30.webm", "Voice message"],
    ["Papers", "minutes.pdf", "minutes.pdf"],
  ] as const) {
    const made = await mine.createRoom({ name, members: [BOB] });
    await mine.send(made.url, file(made, attached), { at: minutesAgo(5) });
    const host = await open();
    await vi.waitFor(() => expect(preview(host, name)).toBe(`You: ${words}`));
    expect(row(host, name).querySelector(".chat-list-kind")).not.toBeNull();
  }
});

it("says when a message is on its way, and when it could not be sent", async () => {
  const garden = await room("Garden", 5);
  const { useChat } = await import("../src/apps/chat/state/chat-context");
  let send: ((url: string, text: string) => void) | undefined;
  const Sender = () => {
    send = useChat().send;
    return null;
  };
  const answer = deferred<never>();
  // It may be refused before the queue gets round to sending.
  answer.promise.catch(() => {});
  vi.spyOn(ChatClient.prototype, "send").mockReturnValue(answer.promise);
  const { host } = await mount(
    h(ChatProvider, {
      session: mocks.session as ChatSession,
      children: [h(ConversationsNav, { key: "list" }), h(Sender, { key: "send" })],
    } as never),
  );
  await ready(host, "Garden");
  // The harness's own `act` waits for storage, which the queue holds while a message is sent.
  await reactAct(async () => {
    void send?.(garden.url, "On my way");
  });
  await vi.waitFor(() => expect(preview(host, "Garden")).toBe("Sending. You: On my way"));
  await reactAct(async () => answer.reject(new ChatModelError("invalid-input")));
  await vi.waitFor(() => expect(preview(host, "Garden")).toBe("Not sent: On my way"));
});

it("offers filters only once there are several conversations, and keeps to them", async () => {
  await mine.createDirect(BOB);
  for (let index = 1; index < FILTERS_FROM - 1; index++) await room(`Room ${index}`, index + 5);
  const few = await open();
  await ready(few, "Room 1");
  expect(few.querySelector(".chat-filters")).toBeNull();

  const unreadRoom = await room("News", 1, "Something new", bobs);
  const host = await open();
  await ready(host, "News");
  const filter = (label: string) =>
    [...host.querySelectorAll<HTMLElement>(".chat-filters button")].find(
      (node) => node.textContent === label,
    ) as HTMLElement;
  expect(filter("All").getAttribute("aria-pressed")).toBe("true");
  await click(filter("Direct"));
  expect(filter("Direct").getAttribute("aria-pressed")).toBe("true");
  expect(names(host)).toHaveLength(1);
  await click(filter("Rooms"));
  expect(names(host)).toHaveLength(FILTERS_FROM - 1);
  await click(filter("Unread"));
  expect(names(host)).toEqual(["News"]);
  await pick(host, "News", "Mark as read");
  await vi.waitFor(() => expect(host.textContent).toContain("No unread conversations."));
  // One marked by hand is unread too.
  await click(filter("All"));
  await pick(host, "News", "Mark as unread");
  await click(filter("Unread"));
  await vi.waitFor(() => expect(names(host)).toEqual(["News"]));
  expect((await saved(unreadRoom.url)).unread).toBe(true);
});

it("counts a muted conversation quietly", async () => {
  const garden = await room("Garden", 5, "Beans are up", bobs);
  await set(garden.url, "muted");
  const host = await open();
  await vi.waitFor(() =>
    expect(row(host, "Garden")?.querySelector(".chat-list-count.chat-list-quiet")).toBeTruthy(),
  );
  expect(row(host, "Garden").querySelector("[data-unread]")).toBeNull();
});

it("keeps Chat's settings behind one entry, with alerts only where they can arrive", async () => {
  vi.stubGlobal("Notification", { permission: "default" });
  await room("Garden", 5);
  const host = await open();
  await ready(host, "Garden");
  expect(host.querySelector('[role="switch"]')).toBeNull();
  const entry = [...host.querySelectorAll("button")].find(
    (node) => node.textContent === "Chat settings",
  ) as HTMLElement;
  await click(entry);
  const dialog = () => document.querySelector('[role="dialog"]') as HTMLElement;
  await vi.waitFor(() => expect(dialog().textContent).toContain("Desktop alerts"));
  expect(dialog().textContent).toContain("Read receipts");
  expect(dialog().textContent).toContain("You haven't blocked anyone");
  await key(dialog(), "Escape");
  await vi.waitFor(() => expect(dialog()).toBeNull());

  const original = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...original(query),
    matches: query.includes("coarse"),
  }));
  await click(entry);
  await vi.waitFor(() => expect(dialog().textContent).toContain("Read receipts"));
  expect(dialog().textContent).not.toContain("Desktop alerts");
});
