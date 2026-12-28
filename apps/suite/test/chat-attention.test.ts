// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import { changeRoomSetting, type RoomSetting } from "../src/apps/chat/lib/model";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  pathname: "/chat",
  narrow: false,
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(),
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
import { RoomView } from "../src/apps/chat/components/room";
import { encodeRef } from "../src/lib/refs";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
let pod: ReturnType<typeof createDemoPod>;
let mine: ChatClient;
let bobs: ChatClient;
let garden: Room;
let books: Room;
const alerts = vi.fn();
const permission = vi.fn<() => Promise<NotificationPermission>>();
let allowed: NotificationPermission;
beforeEach(async () => {
  localStorage.clear();
  mocks.replace.mockClear();
  mocks.pathname = "/chat";
  document.title = "Chat · Solid Suite";
  pod = createDemoPod({ root: ROOT });
  mine = new ChatClient(pod.fetch, ROOT, ME);
  bobs = new ChatClient(pod.fetch, ROOT, BOB);
  garden = await mine.createRoom({ name: "Garden club", members: [BOB] });
  books = await mine.createRoom({ name: "Book club", members: [BOB] });
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
  allowed = "default";
  permission.mockReset().mockImplementation(async () => {
    allowed = "granted";
    return allowed;
  });
  alerts.mockReset();
  vi.stubGlobal("HTMLFormElement", window.HTMLFormElement);
  vi.stubGlobal(
    "Notification",
    class {
      static get permission() {
        return allowed;
      }
      static requestPermission = permission;
      constructor(title: string, options: NotificationOptions) {
        alerts(title, options.body);
      }
    },
  );
});
afterEach(() => vi.restoreAllMocks());
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 90)));
const watching = (value: boolean) => {
  vi.spyOn(document, "hasFocus").mockReturnValue(value);
};
const open = async (room?: string) => {
  const view = await mount(
    h(ChatApp, null, room ? h(RoomView, { key: room, url: room }) : h(ChatLanding)),
  );
  await settle();
  return view;
};
const said = async (room: Room, text: string, at = new Date()) => {
  await act(() => bobs.send(room.url, text, { at }));
  await settle();
};
const set = (room: Room, setting: RoomSetting) =>
  act(() =>
    mine.preferences.changeSettings((now) => changeRoomSetting(now, room.url, setting, true)),
  );
/** The switch for alerts, which is in Chat's own settings. */
const alertsSwitch = async (host: Element) => {
  await click(host.querySelector(".chat-settings-entry") as HTMLElement);
  const label = [...document.querySelectorAll('[role="dialog"] label')].find(
    (node) => node.textContent === "Desktop alerts",
  );
  return document.getElementById(label?.getAttribute("for") ?? "") as HTMLButtonElement;
};
const names = (host: Element, within = "section") =>
  [...host.querySelectorAll(`nav[aria-label="Conversations"] ${within} .chat-room-label`)].map(
    (node) => node.textContent,
  );
const choose = async (host: Element, label: string) => {
  await key(host.querySelector('[aria-label="Conversation options"]') as HTMLElement, "Enter");
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (node) => node.textContent === label,
  );
  await click(item as HTMLElement);
  await settle();
};

it("counts unread messages in the page's title, leaving out muted and archived conversations", async () => {
  watching(false);
  await bobs.send(garden.url, "Beans are up", { at: new Date(Date.now() - 2000) });
  await bobs.send(books.url, "Chapter three", { at: new Date(Date.now() - 1000) });
  const view = await open();
  expect(document.title).toBe("(2) Chat · Solid Suite");
  // Another page of Chat names itself: the count stays in front of it.
  await act(async () => {
    document.title = "Garden club · Chat";
  });
  expect(document.title).toBe("(2) Garden club · Chat");
  // Between two pages the browser has no title: a count alone would stay in front of the next.
  await act(async () => {
    document.title = "";
  });
  expect(document.title).toBe("");
  await act(async () => {
    document.title = "Garden club · Chat";
  });
  expect(document.title).toBe("(2) Garden club · Chat");
  await set(garden, "muted");
  await settle();
  expect(document.title).toBe("(1) Garden club · Chat");
  await set(books, "archived");
  await settle();
  expect(document.title).toBe("Garden club · Chat");
  await said(garden, "And peas");
  expect(document.title).toBe("Garden club · Chat");
  await view.unmount();
  expect(document.title).toBe("Garden club · Chat");
});

it("pins, mutes and archives a conversation for every device", async () => {
  watching(true);
  await mine.send(garden.url, "Beans are up", { at: new Date(Date.now() - 2000) });
  await mine.send(books.url, "Chapter three", { at: new Date(Date.now() - 1000) });
  const view = await open(garden.url);
  expect(names(view.host)).toEqual(["Book club", "Garden club"]);
  await choose(view.host, "Pin to the top");
  expect(names(view.host)).toEqual(["Garden club", "Book club"]);
  expect(view.host.querySelector('[aria-label="Pinned"]')).not.toBeNull();
  await choose(view.host, "Mute");
  expect(view.host.querySelector('[aria-label="Muted"]')).not.toBeNull();
  await choose(view.host, "Archive");
  expect(names(view.host)).toEqual(["Book club"]);
  expect(names(view.host, ".chat-archived")).toEqual(["Garden club"]);
  await view.unmount();
  // Another device opens at a conversation that is not put away.
  localStorage.clear();
  const other = await open();
  expect(names(other.host, ".chat-archived")).toEqual(["Garden club"]);
  expect(window.location.pathname).toBe(`/chat/r/${encodeRef(books.url)}`);
  await other.unmount();
  const back = await open(garden.url);
  await choose(back.host, "Move out of archive");
  await choose(back.host, "Unmute");
  expect(names(back.host)).toEqual(["Book club", "Garden club"]);
  expect(back.host.querySelector(".chat-room-mark")).toBeNull();
});

it("alerts for new messages only once switched on, and only out of sight", async () => {
  watching(false);
  await bobs.send(garden.url, "Before Chat was open", { at: new Date(Date.now() - 1000) });
  const view = await open();
  await said(garden, "Not asked for");
  const toggle = await alertsSwitch(view.host);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  // Opening Chat asks for nothing.
  expect(permission).not.toHaveBeenCalled();
  await click(toggle);
  await settle();
  expect(permission).toHaveBeenCalledTimes(1);
  expect(toggle.getAttribute("aria-checked")).toBe("true");
  expect(alerts).not.toHaveBeenCalled();
  await said(garden, "Beans are **up**");
  expect(alerts.mock.calls).toEqual([["Garden club", "bob (alice.example): Beans are up"]]);
  await act(() => mine.send(garden.url, "My own"));
  await settle();
  expect(alerts).toHaveBeenCalledTimes(1);
  // Reading Chat, muted, or put away: quiet, and not caught up on later.
  watching(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  await said(garden, "Seen as it came");
  watching(false);
  await set(garden, "muted");
  await said(garden, "Quietly");
  await set(books, "archived");
  await said(books, "Put away");
  expect(alerts).toHaveBeenCalledTimes(1);
  await click(toggle);
  await settle();
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  await mine.preferences.read();
  expect(mine.preferences.snapshot()?.settings.alerts).toBe(false);
});

it("never alerts for somebody who is blocked", async () => {
  watching(false);
  allowed = "granted";
  await mine.preferences.changeSettings((now) => ({ ...now, alerts: true }));
  await mine.saveBlocked(BOB, true);
  await open();
  await said(garden, "Hello again");
  expect(alerts).not.toHaveBeenCalled();
});

it("leaves the switch off where the browser refuses", async () => {
  allowed = "denied";
  await mine.preferences.changeSettings((now) => ({ ...now, alerts: true }));
  const view = await open();
  const toggle = await alertsSwitch(view.host);
  expect(toggle.getAttribute("aria-checked")).toBe("false");
  expect(toggle.disabled).toBe(true);
  expect(toggle.closest(".chat-setting")?.textContent).toContain("Your browser blocks");
});

it("listens beside a conversation too where the list is a page of its own", async () => {
  watching(false);
  allowed = "granted";
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) =>
      ({
        matches: query.includes("max-width"),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
      }) as unknown as MediaQueryList,
  );
  mocks.pathname = `/chat/r/${encodeRef(garden.url)}`;
  await mine.preferences.changeSettings((now) => ({ ...now, alerts: true }));
  await open(garden.url);
  await said(books, "Chapter four");
  expect(alerts.mock.calls).toEqual([["Book club", "bob (alice.example): Chapter four"]]);
});
