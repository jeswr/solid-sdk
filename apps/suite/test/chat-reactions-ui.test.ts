// AUTHORED-BY Claude Opus 5.6
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@jeswr/suite-ui";
import {
  AddReaction,
  AllReactions,
  ReactionChips,
  ReactionMenuItems,
  useReactions,
} from "../src/apps/chat/components/reactions";
import { ChatClient, type Message } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example/#me";
const SAM = "https://sam.example/#me";
const ROOM = `${ROOT}chat/rooms/garden/`;
const NAMES: Record<string, string> = { [BOB]: "Bob", [SAM]: "Sam" };
let session: ChatSession;
let react: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  const pod = createDemoPod({ root: ROOT });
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
  const known = new Set<string>();
  vi.spyOn(ChatClient.prototype, "profile").mockImplementation(async (webId) => {
    known.add(webId);
    return NAMES[webId] ?? "";
  });
  vi.spyOn(ChatClient.prototype, "knownName").mockImplementation((webId) =>
    known.has(webId) ? NAMES[webId] : undefined,
  );
  react = vi.spyOn(ChatClient.prototype, "react").mockResolvedValue();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
type Summary = Message["reactions"][number];
const THUMBS: Summary = { emoji: "👍", count: 3, reactedByMe: true, people: [ME, BOB, SAM] };
function Example({ list, readOnly = false, bare = false }: Record<string, unknown>) {
  const article = useRef<HTMLElement>(null);
  const reactions = useReactions(
    ROOM,
    { id: `${ROOM}2026/12/01.ttl#a`, reactions: list as Summary[] },
    { readOnly: readOnly as boolean, fallback: article },
  );
  return h(
    "article",
    { ref: article, tabIndex: -1 },
    h(ReactionChips, { reactions }),
    !readOnly && !bare && h(AddReaction, { reactions }),
    bare ? h(AllReactions, { reactions }) : null,
    h(DropdownMenu, {
      children: [
        h(DropdownMenuTrigger, { key: "t", "aria-label": "Message actions" }),
        h(DropdownMenuContent, {
          key: "c",
          onCloseAutoFocus: (event: Event) => void reactions.menuClosed(event),
          children: h(ReactionMenuItems, { reactions }),
        }),
      ],
    }),
  );
}
const tree = (list: Summary[], more = {}) =>
  h(ChatProvider, { session, children: h(Example, { list, ...more }) });
const named = (host: ParentNode, name: string) =>
  [...host.querySelectorAll<HTMLElement>("button,[role=menuitem]")].find(
    (node) => (node.getAttribute("aria-label") ?? node.textContent) === name,
  ) as HTMLElement;
const dialog = () => document.querySelector<HTMLElement>('[role="dialog"]');
async function pointer(target: Element, type: string, pointerType = "touch") {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  await act(() => {
    target.dispatchEvent(event);
  });
  return event;
}
const chip = (host: ParentNode) => host.querySelector(".chat-reaction") as HTMLElement;

it("says who reacted when a chip has the focus, asking for names only then", async () => {
  const { host } = await mount(tree([THUMBS]));
  expect(ChatClient.prototype.profile).not.toHaveBeenCalled();
  expect(chip(host).getAttribute("aria-label")).toBe("👍 3 reactions, including you");
  await key(document.body, "Tab");
  await act(() => chip(host).focus());
  await vi.waitFor(() =>
    expect(document.querySelector(".chat-reaction-who")?.textContent).toContain(
      "You, Bob and Sam reacted with 👍",
    ),
  );
  expect(ChatClient.prototype.profile).not.toHaveBeenCalledWith(ME);
});

it("counts the people it cannot name in a sentence", async () => {
  const people = Array.from({ length: 12 }, (_, index) => `https://p${index}.example/#me`);
  const view = await mount(tree([{ emoji: "🎉", count: 12, reactedByMe: false, people }]));
  await key(document.body, "Tab");
  await act(() => chip(view.host).focus());
  const said = () => document.querySelector(".chat-reaction-who")?.textContent;
  await vi.waitFor(() => expect(said()).toContain("and 2 others reacted with 🎉"));
  await view.unmount();
  // An older copy of a message has the count alone.
  const old = await mount(tree([{ emoji: "🎉", count: 1, reactedByMe: false }]));
  await key(document.body, "Tab");
  await act(() => chip(old.host).focus());
  await vi.waitFor(() => expect(said()).toContain("1 person reacted with 🎉"));
});

it("opens the list of who chose what by holding a finger on a chip, without reacting", async () => {
  const { host } = await mount(
    tree([{ emoji: "🎉", count: 1, reactedByMe: false, people: [BOB] }, THUMBS]),
  );
  vi.useFakeTimers();
  await pointer(chip(host), "pointerdown");
  await act(() => vi.advanceTimersByTime(499));
  expect(dialog()).toBeNull();
  await act(() => vi.advanceTimersByTime(1));
  vi.useRealTimers();
  expect(dialog()?.querySelector("h2")?.textContent).toBe("Who reacted");
  await pointer(chip(host), "pointerup");
  await click(chip(host));
  expect(react).not.toHaveBeenCalled();
  await vi.waitFor(() =>
    expect(
      [...(dialog()?.querySelectorAll("section") ?? [])].map((one) => one.textContent),
    ).toEqual([expect.stringMatching(/^👍 3.*You.*Bob.*Sam/), expect.stringMatching(/^🎉 1.*Bob/)]),
  );
  // One's own can be taken away from here.
  await click(named(dialog() as HTMLElement, "Remove"));
  expect(react).toHaveBeenCalledExactlyOnceWith(ROOM, expect.any(String), "👍");
  await vi.waitFor(() => expect(dialog()).toBeNull());
});

it("reacts on a short tap or a click, and a finger that moves away does nothing", async () => {
  const { host } = await mount(tree([THUMBS]));
  vi.useFakeTimers();
  await pointer(chip(host), "pointerdown");
  await pointer(chip(host), "pointercancel");
  await pointer(chip(host), "pointerdown", "mouse");
  await act(() => vi.advanceTimersByTime(2000));
  vi.useRealTimers();
  expect(dialog()).toBeNull();
  await click(chip(host));
  expect(react).toHaveBeenCalledTimes(1);
});

it("opens the list with a right click and from the message's menu, and returns the focus", async () => {
  const { host } = await mount(tree([THUMBS]));
  await act(() => chip(host).focus());
  const event = await pointer(chip(host), "contextmenu", "mouse");
  expect(event.defaultPrevented).toBe(true);
  await key(dialog() as HTMLElement, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(chip(host)));
  await key(named(host, "Message actions"), "Enter");
  await click(named(document, "Who reacted"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  await key(dialog() as HTMLElement, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(named(host, "Add reaction")));
});

it("opens every emoji from the button and from the menu, and reacts with the one chosen", async () => {
  const { host } = await mount(tree([THUMBS]));
  const search = () =>
    document.querySelector<HTMLInputElement>('[aria-label="Search emoji"]') as HTMLInputElement;
  await key(named(host, "Add reaction"), "Enter");
  await click(named(document, "More emoji"));
  await vi.waitFor(() => expect(document.activeElement).toBe(search()));
  await key(search(), "ArrowDown");
  await key(search(), "Enter");
  expect(react).toHaveBeenCalledExactlyOnceWith(ROOM, expect.any(String), "😀");
  await vi.waitFor(() => expect(document.activeElement).toBe(named(host, "Add reaction")));
  await key(named(host, "Message actions"), "Enter");
  const submenu = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((node) =>
    node.textContent?.startsWith("Add reaction"),
  ) as HTMLElement;
  await act(() => submenu.focus());
  await key(submenu, "ArrowRight");
  await click(named(document, "More emoji"));
  await vi.waitFor(() => expect(document.activeElement).toBe(search()));
});

it("returns to the message itself where it has no button for reactions", async () => {
  const { host } = await mount(tree([THUMBS], { bare: true }));
  await key(named(host, "Message actions"), "Enter");
  await click(named(document, "Who reacted"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  await key(dialog() as HTMLElement, "Escape");
  await vi.waitFor(() => expect(document.activeElement).toBe(host.querySelector("article")));
});

it("shows who reacted in a chat it only reads, and offers no way to react", async () => {
  const { host } = await mount(tree([THUMBS], { readOnly: true }));
  await click(chip(host));
  expect(react).not.toHaveBeenCalled();
  await key(named(host, "Message actions"), "Enter");
  expect([...document.querySelectorAll('[role="menuitem"]')].map((n) => n.textContent)).toEqual([
    "Who reacted",
  ]);
  await click(named(document, "Who reacted"));
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
  expect(named(dialog() as HTMLElement, "Remove")).toBeUndefined();
});

it("closes the list when the last reaction goes, and does not open it again by itself", async () => {
  const view = await mount(tree([THUMBS]));
  await pointer(chip(view.host), "contextmenu", "mouse");
  expect(dialog()).not.toBeNull();
  await view.render(tree([]));
  await vi.waitFor(() => expect(dialog()).toBeNull());
  await view.render(tree([THUMBS]));
  expect(dialog()).toBeNull();
});
