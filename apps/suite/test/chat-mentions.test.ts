// AUTHORED-BY Claude Opus 5.6
import { chipText } from "@jeswr/suite-sdk/chips";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient, type Room } from "../src/apps/chat/lib/client";
import type { ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({
  session: undefined as ChatSession | undefined,
  replace: vi.fn(),
  push: vi.fn(),
  suite: vi.fn(),
}));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => mocks,
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));
vi.mock("@/components/chips", async (original) => ({
  ...(await original<object>()),
  useChipSearch: () => mocks.suite,
}));

import { RoomView } from "../src/apps/chat/components/room";
import { ChatProvider } from "../src/apps/chat/state/chat-context";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const BOB = `${ROOT}people/bob#me`;
const ZOE = `${ROOT}people/zoe#me`;
const bob = { iri: BOB, kind: "person", label: "Bob Meadow" } as const;
const task = { iri: `${ROOT}tasks/1#it`, kind: "task", label: "Water the beans" } as const;
const carl = { iri: "https://carl.example/#me", kind: "person", label: "Carl" } as const;
let client: ChatClient;
let room: Room;
beforeEach(async () => {
  localStorage.clear();
  const pod = createDemoPod({ root: ROOT });
  for (const [id, name] of [
    ["bob", "Bob Meadow"],
    ["zoe", "Zoë Marsh"],
  ])
    await pod.fetch(`${ROOT}people/${id}`, {
      method: "PUT",
      headers: { "content-type": "text/turtle" },
      body: `<#me> a <http://xmlns.com/foaf/0.1/Person>; <http://xmlns.com/foaf/0.1/name> "${name}".`,
    });
  client = new ChatClient(pod.fetch, ROOT, ME);
  room = await client.createRoom({ name: "Garden club", members: [BOB, ZOE] });
  mocks.suite.mockReset().mockResolvedValue([task, carl, bob]);
  mocks.session = {
    mode: "demo",
    fetch: pod.fetch,
    storageUrl: ROOT,
    webId: ME,
    displayName: "Alice",
    reset: async () => {},
    subscribe: pod.subscribe,
  };
});
afterEach(() => vi.restoreAllMocks());

const open = async () => {
  const view = await mount(
    h(ChatProvider, {
      session: mocks.session as ChatSession,
      children: h(RoomView, { url: room.url }),
    }),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  const field = view.host.querySelector("textarea") as HTMLTextAreaElement;
  const enter = async (
    node: HTMLInputElement | HTMLTextAreaElement,
    text: string,
    caret: number,
  ) => {
    await act(() => {
      node.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set?.call(node, text);
      node.setSelectionRange(caret, caret);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // The picker waits for a pause in typing.
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  };
  const write = (text: string, caret = text.length) => enter(field, text, caret);
  const look = (text: string) =>
    enter(view.host.querySelector(".suite-chip-picker input") as HTMLInputElement, text, 0);
  const options = () =>
    [...view.host.querySelectorAll<HTMLElement>('[role="option"]')].map(
      (node) => node.querySelector("span")?.textContent,
    );
  const choose = (label: string) =>
    click(
      [...view.host.querySelectorAll<HTMLElement>('[role="option"]')].find((node) =>
        node.textContent?.includes(label),
      ) as HTMLElement,
    );
  return { ...view, field, write, look, options, choose };
};

it("suggests the people in the room before anyone or anything else", async () => {
  const view = await open();
  await view.write("@");
  expect(view.options()).toEqual(["Bob Meadow", "Zoë Marsh"]);
  await view.look("zoe");
  expect(view.options()).toEqual(["Zoë Marsh", "Carl", "Bob Meadow", "Water the beans"]);
  // The rest of the suite can't be searched: the people in the room are still there.
  mocks.suite.mockRejectedValue(new Error("unreachable"));
  await view.look("bo");
  expect(view.options()).toEqual(["Bob Meadow"]);
});

it("writes a mention as a name and sends it as the link it stands for", async () => {
  const view = await open();
  await view.write("Ask @bo about it", 7);
  // The picker belongs to the message field, not to a corner of the page.
  expect(view.host.querySelector(".chat-mention-field .suite-chip-picker")).not.toBeNull();
  await view.choose("Bob Meadow");
  expect(view.field.value).toBe("Ask @Bob Meadow about it");
  expect(document.activeElement).toBe(view.field);
  expect(view.field.selectionStart).toBe("Ask @Bob Meadow".length);
  // Writing on after the name does not ask who is meant again.
  await view.write("Ask @Bob Meadow about it today");
  expect(view.host.querySelector(".suite-chip-picker")).toBeNull();
  await key(view.field, "Enter");
  await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
  const { messages } = await client.messages(room.url);
  expect(messages.at(-1)?.content).toBe(`Ask ${chipText(bob)} about it today`);
});

it("starts a reply to one person with the words it answers", async () => {
  const direct = await client.createDirect(BOB);
  await client.send(direct.url, "Shall we meet at **ten**?");
  await client.send(room.url, "Beans are up");
  const menu = (host: Element) =>
    key(host.querySelector('[aria-label="Message actions"]') as HTMLElement, "Enter");
  const item = () =>
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (node) => node.textContent === "Reply with a quote",
    );
  const group = await open();
  await menu(group.host);
  expect(document.querySelector('[role="menuitem"]')).not.toBeNull();
  expect(item()).toBeUndefined();
  await group.unmount();
  room = direct;
  const view = await open();
  await view.write("Yes");
  await menu(view.host);
  await click(item() as HTMLElement);
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(view.field.value).toBe("> Shall we meet at ten?\n\nYes");
  expect(document.activeElement).toBe(view.field);
  expect(view.field.selectionStart).toBe(view.field.value.length);
});
