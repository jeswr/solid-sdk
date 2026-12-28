// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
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
let client: ChatClient;
let garden: Room;
let books: Room;
let down: number | "network" | undefined;
beforeEach(async () => {
  // At midday: just after midnight, "a minute ago" is before the day the rooms were made.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date().setUTCHours(12, 0, 0, 0) });
  down = undefined;
  mocks.replace.mockClear();
  localStorage.clear();
  pod = createDemoPod({ root: ROOT });
  client = new ChatClient(pod.fetch, ROOT, ME);
  garden = await client.createRoom({ name: "Garden club", members: [BOB] });
  books = await client.createRoom({ name: "Book club", members: [BOB] });
  await client.send(garden.url, "Beans are up", { at: new Date(Date.now() - 60_000) });
  await client.send(books.url, "Chapter three", { at: new Date(Date.now() - 60_000) });
  mocks.session = {
    mode: "demo",
    fetch: async (input, init) => {
      if (down === "network") throw new TypeError("Failed to fetch");
      if (down) return new Response(null, { status: down });
      return pod.fetch(input, init);
    },
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
});
const online = (value: boolean) => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(value);
  return act(() => void window.dispatchEvent(new Event(value ? "online" : "offline")));
};
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const app = (room?: string) =>
  h(ChatApp, null, room ? h(RoomView, { key: room, url: room }) : h(ChatLanding));
const refresh = async () => {
  await act(() => pod.fetch(`${ROOT}chat/poke.txt`, { method: "PUT", body: "x" }));
  await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
};
const names = (host: Element) =>
  [...host.querySelectorAll('nav[aria-label="Conversations"] .chat-room-label')].map(
    (node) => node.textContent,
  );
const field = (host: Element) => host.querySelector("textarea") as HTMLTextAreaElement;
async function write(host: Element, text: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field(host),
      text,
    );
    field(host).dispatchEvent(new Event("input", { bubbles: true }));
  });
  await key(field(host), "Enter");
}

it("keeps the list, the messages and a working message field when the connection drops", async () => {
  const view = await mount(app(garden.url));
  expect(names(view.host).sort()).toEqual(["Book club", "Garden club"]);
  await online(false);
  down = "network";
  await refresh();
  expect(names(view.host).sort()).toEqual(["Book club", "Garden club"]);
  expect(view.host.textContent).not.toContain("Unavailable room");
  // Said once, above the messages: nothing to try again without a connection.
  expect(view.host.textContent).not.toContain("Couldn't check for new messages");
  expect(view.host.querySelector('[role="alert"]')).toBeNull();
  expect(view.host.querySelector(".chat-away")?.textContent).toBe(
    "Offline. Messages you write are kept and sent later.",
  );
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain("Beans are up");
  await write(view.host, "Water them");
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain("Water them");
  down = undefined;
  await online(true);
  for (let tick = 0; tick < 100 && view.host.textContent?.includes("Sending…"); tick++)
    await act(() => new Promise((resolve) => setTimeout(resolve, 10)));
  expect((await client.messages(garden.url)).messages.map(({ content }) => content)).toEqual([
    "Beans are up",
    "Water them",
  ]);
  await refresh();
  expect(view.host.querySelector(".chat-away")).toBeNull();
});

it("opens a conversation seen in this visit without a connection, and says so in one not seen", async () => {
  const view = await mount(app(garden.url));
  await online(false);
  down = "network";
  // Never opened: its name is known, its messages are not.
  await view.render(app(books.url));
  expect(names(view.host).sort()).toEqual(["Book club", "Garden club"]);
  expect(view.host.querySelector(".chat-room-heading")?.textContent).toContain("Book club");
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain(
    "Messages show here once Chat can reach this conversation again.",
  );
  await write(view.host, "Written offline");
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain("Written offline");
  await view.render(app(garden.url));
  expect(names(view.host).sort()).toEqual(["Book club", "Garden club"]);
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain("Beans are up");
  expect(field(view.host).disabled).toBe(false);
  // Chat's own address leads to a conversation, not to an error.
  await view.render(app());
  expect(window.location.pathname).toMatch(
    new RegExp(`^/chat/r/(${encodeRef(garden.url)}|${encodeRef(books.url)})$`),
  );
});

it("offers another try while the storage doesn't answer, and forgets a room that says no", async () => {
  const view = await mount(app(garden.url));
  down = 503;
  await refresh();
  expect(view.host.querySelector(".chat-away")?.textContent).toContain("Can't reach your storage");
  down = undefined;
  await click([...view.host.querySelectorAll(".chat-away button")][0] as Element);
  expect(view.host.querySelector(".chat-away")).toBeNull();
  down = 403;
  await refresh();
  expect(view.host.querySelector(".chat-away")).toBeNull();
  expect(view.host.querySelector('[role="alert"]')).not.toBeNull();
  expect(view.host.querySelector('[role="log"]')).toBeNull();
});

it("keeps a known room in the list only while its pod can't be reached", async () => {
  let status: number | undefined;
  const reader = new ChatClient(
    async (input, init) =>
      status && String(input).startsWith(garden.url)
        ? new Response(null, { status })
        : pod.fetch(input, init),
    ROOT,
    ME,
  );
  const garden_ = async () =>
    (await reader.joinedRooms()).find(({ url }) => url === garden.url) as object;
  status = 503;
  expect(await garden_()).toHaveProperty("error");
  status = undefined;
  expect(await garden_()).toMatchObject({ name: "Garden club" });
  status = 503;
  expect(await garden_()).toMatchObject({ name: "Garden club" });
  status = 403;
  expect(await garden_()).toHaveProperty("error");
  status = 503;
  expect(await garden_()).toHaveProperty("error");
});

it("says how far a room was read once every few seconds, and when it is left", async () => {
  vi.spyOn(document, "hasFocus").mockReturnValue(true);
  vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
  const mark = vi.spyOn(client.preferences.constructor.prototype, "markRead");
  const view = await mount(app(garden.url));
  expect(mark).toHaveBeenCalledTimes(1);
  const bob = new ChatClient(pod.fetch, ROOT, BOB);
  await act(() => bob.send(garden.url, "One more"));
  await refresh();
  expect(view.host.querySelector('[role="log"]')?.textContent).toContain("One more");
  expect(mark).toHaveBeenCalledTimes(1);
  await view.unmount();
  expect(mark).toHaveBeenCalledTimes(2);
});
