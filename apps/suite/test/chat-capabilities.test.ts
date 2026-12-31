// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY GPT-6.3 Astra (OpenAI Codex)
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession, canNotify } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, mount } from "./drive-ui-dom";

// Capability gating: invitations without notifyAgents, and controls that need a connection.
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("../src/apps/chat/components/chat-app", () => ({
  useProfile: () => ({ displayName: "Bob", loading: false }),
  PersonName: ({ webId }: { webId: string }) => webId,
  RoomName: ({ room }: { room: { name: string } }) => room.name,
  ChatFailure: () => h("p", { role: "alert" }, "Can't open this room"),
  ChatEmpty: () => h("p", null, "No conversations yet"),
  useNarrow: () => false,
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { AddPeopleDialog } from "../src/apps/chat/components/add-people";
import { Composer } from "../src/apps/chat/components/composer";
import { NewRoomPage } from "../src/apps/chat/components/new-room";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = "https://bob.example.org/profile/card#me";
function demo(pod: ReturnType<typeof createDemoPod>): ChatSession {
  return {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    reset: async () => {},
  };
}
let online = true;
beforeEach(() => {
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.stubGlobal("location", new URL("https://suite.example/"));
});
afterEach(() => {
  online = true;
});
async function fill(field: HTMLInputElement, value: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
async function pickBob() {
  await fill(document.querySelector('[role="combobox"]') as HTMLInputElement, BOB);
  await click(document.querySelector(".su-picker-input button") as HTMLElement);
}
const lastToast = async () => {
  const { toast } = await import("@jeswr/suite-ui");
  const notice = toast.getHistory().at(-1);
  if (!notice || !("title" in notice)) return "";
  const title = typeof notice.title === "function" ? notice.title() : notice.title;
  return renderToStaticMarkup(h("div", null, title));
};

it("notifies people only outside in-browser demo pods", () => {
  expect(canNotify({ mode: "demo" })).toBe(false);
  expect(canNotify({ mode: "solid" })).toBe(true);
  expect(canNotify({ mode: "extension" })).toBe(true);
});

it("sends no invitation without notifyAgents, and the invite step says to share the link", async () => {
  const pod = createDemoPod({ root: ROOT });
  const fetch = vi.fn(pod.fetch);
  const client = new ChatClient(fetch, ROOT, ME, fetch, "Alice", false);
  const room = await client.createRoom({ name: "Quiet", members: [BOB] });
  expect(room.invitations).toEqual([]);
  expect(fetch.mock.calls.some(([url]) => String(url).startsWith("https://bob."))).toBe(false);
  await mount(h(ChatProvider, { session: demo(pod), children: h(NewRoomPage) }));
  await click(document.querySelector(".chat-as-room") as HTMLElement);
  await fill(
    document.querySelector('input[placeholder="e.g. Book club"]') as HTMLInputElement,
    "Invited room",
  );
  await pickBob();
  const before = await lastToast();
  await click(document.querySelector('[role="dialog"] button[type="submit"]') as HTMLElement);
  await vi.waitFor(
    () =>
      expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
        "This is a demo pod, so nothing has been sent to",
      ),
    { timeout: 5000 },
  );
  // No "Couldn't notify" notice: nobody was meant to be notified.
  expect(await lastToast()).toBe(before);
});

it("offers a SolidOS room and a direct link even when the private index is unavailable", async () => {
  const pod = createDemoPod({ root: ROOT });
  await mount(h(ChatProvider, { session: demo(pod), children: h(NewRoomPage) }));
  const toggle = document.querySelector<HTMLButtonElement>('[role="dialog"] button[aria-pressed]');
  expect(toggle?.textContent).toBe("Use SolidOS chat");
  expect(toggle?.getAttribute("aria-pressed")).toBe("false");
  await click(toggle as HTMLElement);
  expect(toggle?.getAttribute("aria-pressed")).toBe("true");
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain("unsigned");
  await fill(
    document.querySelector('input[placeholder="e.g. Book club"]') as HTMLInputElement,
    "Orchard",
  );
  await pickBob();
  await click(document.querySelector('[role="dialog"] button[type="submit"]') as HTMLElement);
  await vi.waitFor(() =>
    expect(document.querySelector<HTMLInputElement>('[role="dialog"] input[readonly]')?.value).toBe(
      `${ROOT}chat/rooms/orchard/index.ttl#this`,
    ),
  );
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
    `Send this link to ${BOB} to open in SolidOS.`,
  );
  expect(await lastToast()).toContain("private SolidOS list");
});

it("after adding people without notifyAgents, offers the invite link to share", async () => {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME, pod.fetch, "Alice", false);
  const room = await client.createRoom({ name: "Team", members: [] });
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
  const onClose = vi.fn();
  await mount(
    h(ChatProvider, { session: demo(pod), children: h(AddPeopleDialog, { room, onClose }) }),
  );
  await pickBob();
  await click(
    [...document.querySelectorAll('[role="dialog"] button[type="submit"]')].at(-1) as Element,
  );
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(await lastToast()).toContain("Share the invite link with the people you added.");
  const { toast } = await import("@jeswr/suite-ui");
  const notice = toast.getHistory().at(-1) as { action?: { onClick: (e: unknown) => void } };
  await act(() => notice.action?.onClick({}));
  expect(writeText).toHaveBeenCalledWith(expect.stringContaining("/chat/r/"));
});

it("disables Attach while offline, since an upload is not queued", async () => {
  const pod = createDemoPod({ root: ROOT });
  online = false;
  const props = {
    url: `${ROOT}chat/rooms/a/`,
    send: vi.fn(),
    editing: undefined,
    onEdit: vi.fn(),
    lastOwn: undefined,
    attach: vi.fn(),
  };
  const view = await mount(h(ChatProvider, { session: demo(pod), children: h(Composer, props) }));
  const button = () =>
    view.host.querySelector('button[aria-label="Attach files"]') as HTMLButtonElement;
  expect(navigator.onLine).toBe(false);
  expect(button().getAttribute("aria-disabled")).toBe("true");
  expect(
    view.host.querySelector('[aria-label="You\'re offline. This needs a connection."]'),
  ).not.toBeNull();
  await act(() => {
    online = true;
    window.dispatchEvent(new Event("online"));
  });
  expect(button().getAttribute("aria-disabled")).toBeNull();
});
