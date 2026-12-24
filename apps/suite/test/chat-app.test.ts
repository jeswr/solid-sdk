// AUTHORED-BY Codex GPT-6.1-Sol
// AUTHORED-BY Codex GPT-6
import { createRequire } from "node:module";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { ShortcutsProvider } from "../src/shell/shortcuts/provider";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: mocks.replace, push: mocks.push }),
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
import { ChatSearchPage } from "../src/apps/chat/components/search";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const requireUi = createRequire(
  new URL("../../../packages/suite-ui/package.json", import.meta.url),
);
const axe = requireUi("axe-core") as {
  run: (node: Element, options: object) => Promise<{ violations: unknown[] }>;
};
async function accessible(node: Element) {
  expect(
    (
      await axe.run(node, {
        rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
      })
    ).violations,
  ).toEqual([]);
}
function setup(live = true) {
  const pod = createDemoPod({ root: ROOT });
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    ...(live ? { subscribe: pod.subscribe } : {}),
  };
  return new ChatClient(pod.fetch, ROOT, ME);
}
// jsdom has no layout; model visible search fields while retaining hidden ancestors.
beforeEach(() => {
  vi.spyOn(HTMLInputElement.prototype, "getClientRects").mockImplementation(function (
    this: HTMLInputElement,
  ) {
    return (this.closest("[hidden]") ? [] : [new DOMRect(0, 0, 200, 32)]) as unknown as DOMRectList;
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  mocks.push.mockClear();
  localStorage.clear();
});
it("wires the actual session, frame, empty sidebar and empty main with valid heading order", async () => {
  setup();
  const view = await mount(h(ChatApp, { children: h(ChatLanding) }));
  const main = view.host.querySelector("main") as HTMLElement;
  const sidebar = view.host.querySelector('[aria-label="Conversations"]') as HTMLElement;
  expect(main.textContent).toContain("No conversations yet");
  expect(sidebar.querySelector('a[href="/chat/new"]')?.textContent).toBe("New conversation");
  expect(sidebar.querySelector("h2")?.textContent).toBe("Conversations");
  expect(sidebar.textContent).toContain("Your rooms and direct messages show here.");
  expect(sidebar.textContent).not.toContain("No conversations yet");
  await accessible(main);
  await accessible(sidebar);
});
it("renders the polling capability fallback once and keeps unread/read hooks in the actual frame", async () => {
  const client = setup(false);
  const room = await client.createRoom({ name: "Polling room", members: [] });
  await client.send(room.url, "Hello");
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: room.url }) }));
  expect(view.host.querySelectorAll(".chat-room-header .chat-hint")).toHaveLength(1);
  expect(view.host.querySelector(".chat-room-header .chat-hint")?.textContent).toBe(
    "Updates every 30 s",
  );
  expect(view.host.querySelector("main h1")?.textContent).toBe("Polling room");
  expect(view.host.querySelector('[data-slot="badge"]')).toBeNull();
  expect(view.host.textContent).not.toContain("Load earlier messages");
  await accessible(view.host.querySelector("main") as HTMLElement);
});
it("searches messages from the header's box, the only one, which slash reaches", async () => {
  setup();
  const view = await mount(h(ChatApp, { children: h(ChatLanding) }));
  const fields = () => [...view.host.querySelectorAll<HTMLInputElement>('input[type="search"]')];
  expect(fields().map((field) => field.getAttribute("aria-label"))).toEqual(["Search messages"]);
  const [field] = fields() as [HTMLInputElement];
  const main = view.host.querySelector("main") as HTMLElement;
  await act(() => main.focus());
  await key(main, "/");
  expect(document.activeElement).toBe(field);
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      "garden & books",
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  // Submit after the controlled edit is committed.
  await act(() =>
    field.closest("form")?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })),
  );
  expect(mocks.push).toHaveBeenLastCalledWith("/chat/search?q=garden%20%26%20books");
});
it("renders real client results accessibly, with no search box of their own", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Garden club", members: [] });
  await client.send(room.url, "Garden plans");
  const view = await mount(
    h(ChatApp, { children: h(ChatSearchPage, { query: "from:alice garden" }) }),
  );
  const main = view.host.querySelector("main") as HTMLElement;
  expect(main.querySelector("mark")?.textContent).toBe("Garden");
  expect(view.host.querySelectorAll('input[type="search"]')).toHaveLength(1);
  expect(main.querySelector("input")).toBeNull();
  await accessible(main);
});
it("shows the conversation list as the page on narrow screens", async () => {
  setup();
  const matchMedia = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
    ...matchMedia(query),
    matches: true,
  }));
  const view = await mount(h(ChatApp, { children: h(ChatLanding) }));
  const main = view.host.querySelector("main") as HTMLElement;
  expect(main.querySelector("h1")?.textContent).toBe("Chat");
  // The styles show one of the two: the round button on a phone, the wide one on a tablet.
  const [wide, round] = main.querySelectorAll('a[href="/chat/new"]');
  expect(wide?.textContent).toBe("New conversation");
  expect(wide?.classList.contains("chat-new-room-page")).toBe(true);
  expect(round?.classList.contains("create-button-phone")).toBe(true);
  expect(round?.getAttribute("aria-label")).toBe("New conversation");
  expect(main.textContent).toContain("No conversations yet");
  expect(main.querySelector("input")).toBeNull();
  // Where only the wide one is there, the drawer's own button stays as it is.
  wide?.remove();
  await accessible(main);
});

it("keeps standalone details shortcuts with a bare ShortcutsProvider", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Provider room", members: [] });
  const view = await mount(
    h(ShortcutsProvider, null, h(ChatApp, { children: h(RoomView, { url: room.url }) })),
  );
  const main = view.host.querySelector("main") as HTMLElement;
  await act(() => main.focus());
  await key(main, "]");
  expect(view.host.querySelector(".chat-details")).not.toBeNull();
  await key(main, "]");
  expect(view.host.querySelector(".chat-details")).toBeNull();
  await key(main, "/");
  expect(document.activeElement).toBe(view.host.querySelector("[data-global-search]"));
});

it("keeps the standalone window details shortcut and close control", async () => {
  const client = setup();
  const room = await client.createRoom({ name: "Preview room", members: [] });
  const view = await mount(h(ChatApp, { children: h(RoomView, { url: room.url }) }));
  const main = view.host.querySelector("main") as HTMLElement;
  await key(main, "]");
  expect(view.host.querySelector(".chat-details")).not.toBeNull();
  await click(view.host.querySelector('[aria-label="Close details"]') as Element);
  expect(view.host.querySelector(".chat-details")).toBeNull();
  await key(main, "]");
  expect(view.host.querySelector(".chat-details")).not.toBeNull();
});

// AUTHORED-BY Claude Fable 5.2 (the test below)
it("dismisses toasts when Chat mounts for another pod account, and keeps them for the same one", async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const dismiss = vi.spyOn(toast, "dismiss").mockReturnValue("");
  setup();
  const first = await mount(h(ChatApp, { children: h(ChatLanding) }));
  await first.unmount();
  dismiss.mockClear();
  const same = await mount(h(ChatApp, { children: h(ChatLanding) }));
  expect(dismiss).not.toHaveBeenCalled();
  await same.unmount();
  setup();
  mocks.session = { ...(mocks.session as ChatSession), webId: `${ROOT}other#me` };
  const other = await mount(h(ChatApp, { children: h(ChatLanding) }));
  expect(dismiss).toHaveBeenCalledTimes(1);
  expect(dismiss).toHaveBeenCalledWith();
  await other.unmount();
});
