// AUTHORED-BY Claude Opus 5.6
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatClient } from "../src/apps/chat/lib/client";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import { COMPOSER_EMOJI, EmojiButton } from "../src/apps/chat/components/emoji";
import { RoomView } from "../src/apps/chat/components/room";

// Where the keyboard is, and what is said, after something is done with a message.
const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
async function open(thread = false) {
  const pod = createDemoPod({ root: ROOT });
  const client = new ChatClient(pod.fetch, ROOT, ME);
  const room = await client.createRoom({ name: "Garden", members: [] });
  const first = await client.send(room.url, "Lunch on Friday?");
  const reply = await client.send(room.url, "Yes please", { inReplyTo: first.id });
  const session: ChatSession = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  const tree = (open?: string) =>
    h(ChatProvider, { session, children: h(RoomView, { url: room.url, thread: open }) });
  const view = await mount(tree(thread ? first.id : undefined));
  await settle();
  return { ...view, client, room, first, reply, close: () => view.render(tree()) };
}
async function settle() {
  for (let index = 0; index < 5; index++)
    await act(() => new Promise<void>((resolve) => setTimeout(resolve, 5)));
}
const query = <T extends HTMLElement>(host: ParentNode, selector: string) =>
  host.querySelector(selector) as T;
const row = (host: ParentNode, id: string) =>
  [...host.querySelectorAll<HTMLElement>("article")].find(
    (node) => node.dataset.messageId?.split("#")[1] === id.split("#")[1],
  ) as HTMLElement;
async function choose(message: HTMLElement, name: string) {
  const actions = query(message, '[aria-label="Message actions"]');
  await act(() => actions.focus());
  await key(actions, "ArrowDown");
  const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    ({ textContent }) => textContent === name,
  ) as HTMLElement;
  await act(() => item.focus());
  await key(item, "Enter");
  await settle();
}
const button = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="alertdialog"] button')].find(
    ({ textContent }) => textContent === name,
  ) as HTMLElement;
const said = (host: ParentNode) =>
  [...host.querySelectorAll('[role="status"]')].map(({ textContent }) => textContent).join("");
async function type(field: HTMLTextAreaElement, text: string) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set?.call(
      field,
      text,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

it("Edit goes to the message box, and saving stays there and says so", async () => {
  const { host, first, client, room } = await open();
  await choose(row(host, first.id), "Edit");
  const field = query<HTMLTextAreaElement>(host, ".chat-room textarea");
  expect(field.value).toBe("Lunch on Friday?");
  expect(document.activeElement).toBe(field);
  await type(field, "Lunch on Saturday?");
  // Turned off while it saves, the field would lose the focus.
  let disabled = false;
  const watch = new MutationObserver(() => {
    disabled ||= field.disabled;
  });
  watch.observe(field, { attributes: true });
  await key(field, "Enter");
  await settle();
  watch.disconnect();
  expect(disabled).toBe(false);
  expect((await client.messages(room.url)).messages[0]?.content).toBe("Lunch on Saturday?");
  expect(document.activeElement).toBe(field);
  expect(said(host)).toContain("Message edited");
  // Cancelling with the button keeps the place too, and says nothing was saved.
  await choose(row(host, first.id), "Edit");
  await click(query(host, '[aria-label="Cancel edit"]'));
  expect(document.activeElement).toBe(field);
  expect(said(host)).not.toContain("Message edited");
});

it("deleting a message stays on it and says so; changing one's mind goes back to its button", async () => {
  const { host, first } = await open();
  await choose(row(host, first.id), "Delete");
  await click(button("Cancel"));
  await settle();
  expect(document.activeElement).toBe(query(row(host, first.id), '[aria-label="Message actions"]'));
  expect(said(host)).not.toContain("Message deleted");
  await choose(row(host, first.id), "Delete");
  await click(button("Delete message"));
  await settle();
  expect(document.activeElement).toBe(row(host, first.id));
  expect(row(host, first.id).textContent).toContain("Message deleted");
  expect(said(host)).toContain("Message deleted");
});

it("something done in a thread stays in the thread", async () => {
  const { host, first, reply } = await open(true);
  const pane = query(host, ".chat-thread");
  // The first message is in the room beside it as well.
  await choose(row(pane, first.id), "Delete");
  await click(button("Cancel"));
  await settle();
  expect(pane.contains(document.activeElement)).toBe(true);
  await choose(row(pane, reply.id), "Delete");
  await click(button("Delete message"));
  await settle();
  expect(document.activeElement).toBe(row(pane, reply.id));
  // It used to leave its thread and turn up in the room.
  expect(row(pane, reply.id).textContent).toContain("Message deleted");
  expect(row(query(host, ".chat-room"), reply.id)).toBeUndefined();
});

it("closing a thread goes back to the message it started from", async () => {
  const { host, first, close } = await open(true);
  expect(document.activeElement).toBe(query(host, ".chat-thread textarea"));
  await close();
  await settle();
  expect(document.activeElement).toBe(query(row(host, first.id), ".chat-thread-summary"));
});

it("the arrow keys move through the emoji as they are laid out", async () => {
  const { host } = await mount(
    h(EmojiButton, { disabled: false, onPick: () => {}, onClosed: () => {} }),
  );
  // Eight to a row.
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    const items = [...document.querySelectorAll('[role="menuitem"]')];
    return Math.floor(items.indexOf(this) / 8) * 40;
  });
  const trigger = query(host, "button");
  await act(() => trigger.focus());
  await key(trigger, "ArrowDown");
  await settle();
  const press = async (name: string) => {
    await key(document.activeElement as Element, name);
    return document.activeElement?.textContent;
  };
  expect(document.activeElement?.textContent).toBe(COMPOSER_EMOJI[0]);
  expect(await press("ArrowRight")).toBe(COMPOSER_EMOJI[1]);
  expect(await press("ArrowDown")).toBe(COMPOSER_EMOJI[9]);
  expect(await press("ArrowLeft")).toBe(COMPOSER_EMOJI[8]);
  expect(await press("ArrowUp")).toBe(COMPOSER_EMOJI[0]);
  // Nothing further that way.
  expect(await press("ArrowUp")).toBe(COMPOSER_EMOJI[0]);
  expect(await press("ArrowLeft")).toBe(COMPOSER_EMOJI[0]);
});

it("down from the reactions in a message's menu goes on to its other choices", async () => {
  const { host, first } = await open();
  const actions = query(row(host, first.id), '[aria-label="Message actions"]');
  await act(() => actions.focus());
  await key(actions, "ArrowDown");
  await settle();
  expect(document.activeElement?.getAttribute("aria-label")).toBe("React with 👍");
  await key(document.activeElement as Element, "ArrowRight");
  expect(document.activeElement?.getAttribute("aria-label")).toBe("React with ❤️");
  await key(document.activeElement as Element, "ArrowDown");
  expect(document.activeElement?.textContent).toBe("Edit");
});
