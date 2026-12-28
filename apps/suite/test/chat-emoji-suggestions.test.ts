// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, click, h, key, mount } from "./drive-ui-dom";

const mocks = vi.hoisted(() => ({ session: undefined as ChatSession | undefined }));
vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("@/lib/session/pod-session", () => ({
  usePodSessionState: () => ({ status: "ready", session: mocks.session }),
}));

import { createRef, useRef, useState } from "react";
import { MentionField } from "../src/apps/chat/components/mention-field";
import { emojiChoice, emojiChoiceKey } from "../src/apps/chat/state/emoji-choice";

const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
const outer = vi.fn();
beforeEach(() => {
  localStorage.clear();
  outer.mockClear();
  // Not in this DOM.
  window.Element.prototype.scrollIntoView = vi.fn();
  const pod = createDemoPod({ root: ROOT });
  mocks.session = {
    mode: "demo",
    webId: ME,
    storageUrl: ROOT,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
});
afterEach(() => vi.restoreAllMocks());

const field = createRef<HTMLTextAreaElement>();
function Field({ readOnly = false }: { readOnly?: boolean }) {
  const [draft, setDraft] = useState("");
  const caret = useRef<number | null>(null);
  return h(MentionField, {
    draft,
    onDraft: setDraft,
    caret,
    room: undefined,
    field,
    readOnly,
    onKeyDown: (event) => outer(event.key),
  });
}
const open = async (props = {}) => {
  const view = await mount(
    h(ChatProvider, { session: mocks.session as ChatSession, children: h(Field, props) }),
  );
  const node = field.current as HTMLTextAreaElement;
  const write = async (text: string, at = text.length) => {
    await act(() => {
      node.focus();
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(node), "value")?.set?.call(node, text);
      node.setSelectionRange(at, at);
      node.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // The short names appear first. Wait for the full emoji search to load before checking it.
    await act(async () => vi.dynamicImportSettled());
  };
  const options = () => [...view.host.querySelectorAll<HTMLElement>('[role="option"]')];
  const names = () => options().map((option) => option.textContent);
  const marked = () => {
    const id = node.getAttribute("aria-activedescendant");
    const option = options().find((each) => each.getAttribute("aria-selected") === "true");
    expect(option?.id).toBe(id ?? undefined);
    return option?.textContent;
  };
  return { ...view, node, write, options, names, marked };
};

it("suggests by name while it is typed, points at the marked one, and Enter writes it", async () => {
  const view = await open();
  await view.write("So glad :smil");
  expect(view.names().slice(0, 2)).toEqual(["😄:smile:", "😃:smiley:"]);
  expect(view.names()).toHaveLength(8);
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("8 emoji suggested");
  expect(view.node.getAttribute("aria-controls")).toBe(
    view.host.querySelector('[role="listbox"]')?.id,
  );
  expect(view.marked()).toBe("😄:smile:");
  await key(view.node, "ArrowDown");
  expect(view.marked()).toBe("😃:smiley:");
  await key(view.node, "ArrowUp");
  await key(view.node, "ArrowUp");
  // Round to the last.
  expect(view.marked()).toBe(view.names().at(-1));
  await key(view.node, "ArrowDown");
  await key(view.node, "ArrowDown");
  await key(view.node, "Enter");
  expect(view.node.value).toBe("So glad 😃 ");
  expect(view.node.selectionStart).toBe(view.node.value.length);
  expect(view.options()).toEqual([]);
  expect(view.node.hasAttribute("aria-activedescendant")).toBe(false);
  // None of it reached the field: Enter would have sent the message.
  expect(outer).not.toHaveBeenCalled();
  await key(view.node, "Enter");
  expect(outer).toHaveBeenCalledWith("Enter");
});

it("offers both shorter names before :smiley: when the prefix is :smi", async () => {
  const view = await open();
  await view.write("See you at 10:30 :smi");
  expect(view.marked()).toBe("😄:smile:");
  await key(view.node, "ArrowDown");
  expect(view.marked()).toBe("😏:smirk:");
  await key(view.node, "ArrowDown");
  expect(view.marked()).toBe("😃:smiley:");
  await key(view.node, "Enter");
  expect(view.node.value).toBe("See you at 10:30 😃 ");
  expect(outer).not.toHaveBeenCalled();
});

it("finds emoji by other words too, and Tab writes one in the middle of a line", async () => {
  const view = await open();
  await view.write("A :pizz for two", 7);
  expect(view.marked()).toBe("🍕:pizza:");
  await key(view.node, "Tab");
  expect(view.node.value).toBe("A 🍕 for two");
  expect(view.node.selectionStart).toBe("A 🍕".length);
  await view.write(":tractor");
  expect(view.names()).toEqual(["🚜tractor"]);
  expect(view.host.querySelector('[role="status"]')?.textContent).toBe("1 emoji suggested");
});

it("Escape leaves the words alone until another name is typed", async () => {
  const view = await open();
  await view.write(":smi");
  await key(view.node, "Escape");
  expect(view.options()).toEqual([]);
  expect(view.node.value).toBe(":smi");
  expect(outer).not.toHaveBeenCalled();
  await view.write(":smil");
  expect(view.options()).toEqual([]);
  await view.write(":smil no");
  await view.write(":smil no :he");
  expect(view.options().length).toBeGreaterThan(0);
});

it("goes when nothing fits, the caret moves or the field is left", async () => {
  const view = await open();
  await view.write(":smi");
  await view.write(":smizzle");
  expect(view.options()).toEqual([]);
  expect(view.node.hasAttribute("aria-activedescendant")).toBe(false);
  await key(view.node, "Enter");
  expect(outer).toHaveBeenCalledWith("Enter");
  await view.write(":smi");
  await view.write(":smi ");
  expect(view.options()).toEqual([]);
  expect(view.node.hasAttribute("aria-activedescendant")).toBe(false);
  await view.write(":smi");
  await act(() => {
    view.node.setSelectionRange(0, 0);
    view.node.dispatchEvent(new Event("keyup", { bubbles: true }));
    view.node.dispatchEvent(new KeyboardEvent("keyup", { key: "Home", bubbles: true }));
  });
  expect(view.options()).toEqual([]);
  await view.write(":smi");
  await act(() => view.node.blur());
  expect(view.options()).toEqual([]);
});

it("keeps the field's own shortcuts", async () => {
  const view = await open();
  await view.write(":smi");
  await key(view.node, "Enter", true);
  await key(view.node, "ArrowDown", true);
  await key(view.node, "Enter", false, true);
  await key(view.node, "a");
  expect(outer.mock.calls).toEqual([["Enter"], ["ArrowDown"], ["Enter"], ["a"]]);
  expect(view.node.value).toBe(":smi");
});

it.each([
  ["+1", "👍", "👍🏽"],
  ["-1", "👎", "👎🏽"],
  ["writing_hand", "✍️", "✍🏽"],
  ["pizza", "🍕", "🍕"],
])("uses the emoji itself to apply the selected skin tone to :%s", async (name, base, chosen) => {
  localStorage.setItem(emojiChoiceKey(ME), JSON.stringify({ recent: [], tone: 3 }));
  const view = await open();
  await view.write(`Yes :${name}`);
  expect(view.marked()).toBe(`${chosen}:${name}:`);
  await key(view.node, "Enter");
  expect(view.node.value).toBe(`Yes ${chosen} `);
  expect(emojiChoice(ME).recent).toEqual([base]);
  expect(outer).not.toHaveBeenCalled();
});

it("writes a pressed one in the person's skin tone, without taking the focus", async () => {
  localStorage.setItem(emojiChoiceKey(ME), JSON.stringify({ recent: [], tone: 3 }));
  const view = await open();
  await view.write(":clap");
  const [first] = view.options();
  const press = new MouseEvent("mousedown", { bubbles: true, cancelable: true });
  await act(() => void first?.dispatchEvent(press));
  expect(press.defaultPrevented).toBe(true);
  expect(first?.textContent).toBe("👏🏽:clap:");
  await click(first as HTMLElement);
  expect(view.node.value).toBe("👏🏽 ");
  // Remembered as the picker does, without the tone.
  expect(emojiChoice(ME).recent).toEqual(["👏"]);
});
