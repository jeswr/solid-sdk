// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
import { createRequire } from "node:module";
import { useRef, useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { emojiChoiceKey, MAX_RECENT_EMOJI } from "../src/apps/chat/state/emoji-choice";
import { act, click, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  usePathname: () => "/chat",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

// After the page above: Radix looks for one when it is imported.
import {
  DirectionProvider,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@jeswr/suite-ui";
import {
  EmojiButton,
  EmojiPicker,
  EmojiPopover,
  ReactionBar,
} from "../src/apps/chat/components/emoji";
import { ChatProvider, type ChatSession } from "../src/apps/chat/state/chat-context";
import { createDemoPod } from "../src/lib/demo-pod/pod";

const axe = createRequire(new URL("../../../packages/suite-ui/package.json", import.meta.url))(
  "axe-core",
) as { run: (node: Element, options: object) => Promise<{ violations: unknown[] }> };
const ROOT = "https://alice.example/";
const ME = `${ROOT}profile#me`;
let session: ChatSession;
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
});
afterEach(() => vi.restoreAllMocks());
const inChat = (children: Parameters<typeof mount>[0]) => h(ChatProvider, { session, children });
const search = () =>
  document.querySelector<HTMLInputElement>('[aria-label="Search emoji"]') as HTMLInputElement;
const cells = () => [...document.querySelectorAll<HTMLElement>('[role="gridcell"]')];
const marked = () =>
  document
    .getElementById(search().getAttribute("aria-activedescendant") ?? "none")
    ?.getAttribute("aria-label");
const sections = () =>
  [...document.querySelectorAll('[role="rowgroup"]')].map((node) =>
    node.getAttribute("aria-label"),
  );
async function type(value: string, field = search()) {
  await act(() => {
    Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set?.call(
      field,
      value,
    );
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}
const saved = () => JSON.parse(localStorage.getItem(emojiChoiceKey(ME)) as string);
async function open(onPick = vi.fn()) {
  const view = await mount(inChat(h(EmojiPicker, { onPick })));
  await vi.waitFor(() => expect(search()).not.toBeNull());
  await vi.waitFor(() => expect(sections()).toContain("Flags"));
  return { ...view, onPick };
}

it("lists every emoji by category and has nothing wrong for a screen reader", async () => {
  const { host } = await open();
  expect(sections()).toEqual([
    "Smileys",
    "People",
    "Nature",
    "Food",
    "Travel",
    "Activities",
    "Objects",
    "Symbols",
    "Flags",
  ]);
  expect(cells().length).toBeGreaterThan(1200);
  expect(document.activeElement).toBe(search());
  // One section is enough to check, and a thousand cells are slow to.
  await type("grinning");
  const { violations } = await axe.run(host, {
    rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
  });
  expect(violations).toEqual([]);
});

it("finds emoji by word as they are typed, and Enter chooses the closest", async () => {
  const { onPick, host } = await open();
  await type("thumbs");
  expect(cells()[0]?.getAttribute("aria-label")).toBe("thumbs up");
  expect(marked()).toBe("thumbs up");
  expect(host.querySelector('[role="status"]')?.textContent).toMatch(/^\d+ emoji found$/);
  await key(search(), "Enter");
  expect(onPick).toHaveBeenCalledExactlyOnceWith("👍");
  await type("xyzzy");
  expect(host.querySelector('[role="status"]')?.textContent).toBe(
    "No emoji found. Try another word.",
  );
  await key(search(), "Enter");
  expect(onPick).toHaveBeenCalledTimes(1);
});

it("moves through emoji and categories in right-to-left order", async () => {
  await mount(inChat(h(DirectionProvider, { dir: "rtl" }, h(EmojiPicker, { onPick: vi.fn() }))));
  await vi.waitFor(() => expect(sections()).toContain("Flags"));
  const names = cells().map((cell) => cell.getAttribute("aria-label"));
  await key(search(), "ArrowDown");
  await key(search(), "ArrowLeft");
  expect(marked()).toBe(names[1]);
  await key(search(), "ArrowRight");
  expect(marked()).toBe(names[0]);
  const [first, second] = document.querySelectorAll<HTMLButtonElement>('[role="toolbar"] button');
  if (!first || !second) throw new Error("Missing categories");
  await act(() => first.focus());
  await key(first, "ArrowLeft");
  expect(document.activeElement).toBe(second);
  await key(second, "ArrowRight");
  expect(document.activeElement).toBe(first);
});

it("moves between quick reactions in right-to-left order", async () => {
  const menu = h(DropdownMenu, {
    open: true,
    children: h(DropdownMenuContent, {
      children: h(ReactionBar, { onPick: vi.fn(), onMore: vi.fn() }),
    }),
  });
  await mount(inChat(h(DirectionProvider, { dir: "rtl" }, menu)));
  const [first, second] = document.querySelectorAll<HTMLElement>('[role="menuitem"]');
  if (!first || !second) throw new Error("Missing reactions");
  await act(() => first.focus());
  await key(first, "ArrowLeft");
  expect(document.activeElement).toBe(second);
  await key(second, "ArrowRight");
  expect(document.activeElement).toBe(first);
});

it("moves through the grid by row and column, across categories and short last rows", async () => {
  await open();
  const names = cells().map((cell) => cell.getAttribute("aria-label"));
  expect(marked()).toBeUndefined();
  await key(search(), "ArrowUp");
  await key(search(), "ArrowLeft");
  expect(marked()).toBeUndefined();
  await key(search(), "ArrowDown");
  expect(marked()).toBe(names[0]);
  await key(search(), "ArrowRight");
  await key(search(), "ArrowRight");
  await key(search(), "ArrowDown");
  expect(marked()).toBe(names[8 + 2]);
  await key(search(), "ArrowLeft");
  await key(search(), "ArrowUp");
  expect(marked()).toBe(names[1]);
  // Up from the first row is back in the words.
  await key(search(), "ArrowUp");
  expect(marked()).toBeUndefined();
  // Right from the last emoji of a category is the first of the next, and Left returns.
  const smileys = document.querySelectorAll('[data-section="0"] [role="gridcell"]').length;
  const [, people] = [...document.querySelectorAll<HTMLElement>('[role="toolbar"] button')];
  await click(people as HTMLElement);
  expect(marked()).toBe(names[smileys]);
  await key(search(), "ArrowLeft");
  expect(marked()).toBe(names[smileys - 1]);
  // Down from the last row keeps the column.
  await key(search(), "ArrowDown");
  expect(marked()).toBe(names[smileys + ((smileys - 1) % 8)]);
  await key(search(), "ArrowUp");
  expect(marked()).toBe(names[smileys - 1]);
  // Down where the last row is too short lands on its last emoji.
  if (smileys % 8) {
    await key(search(), "ArrowUp");
    for (let left = (smileys - 1) % 8; left < 7; left++) await key(search(), "ArrowRight");
    await key(search(), "ArrowDown");
    expect(marked()).toBe(names[smileys - 1]);
  }
  // The very first has nothing before it.
  await click(document.querySelector('[role="toolbar"] button') as Element);
  await key(search(), "ArrowLeft");
  expect(marked()).toBe(names[0]);
});

it("leaves the sideways arrows to the words typed until Down is pressed", async () => {
  await open();
  await type("cat");
  const first = marked();
  await key(search(), "ArrowRight");
  expect(marked()).toBe(first);
  await key(search(), "ArrowDown");
  const below = marked();
  await key(search(), "ArrowRight");
  expect(marked()).not.toBe(below);
  // Typing again starts from the closest match.
  await type("cat f");
  expect(marked()).toBe(cells()[0]?.getAttribute("aria-label"));
});

it("chooses with a click, and offers what was used last first the next time", async () => {
  const first = await open();
  await type("rocket");
  await click(cells()[0] as Element);
  expect(first.onPick).toHaveBeenCalledWith("🚀");
  await click(document.querySelector('[role="grid"]') as Element);
  expect(first.onPick).toHaveBeenCalledTimes(1);
  await type("");
  // Nothing moves under the pointer while the picker is open.
  expect(sections()[0]).toBe("Smileys");
  await first.unmount();
  await open();
  expect(sections()[0]).toBe("Recently used");
  expect(cells()[0]?.getAttribute("aria-label")).toBe("rocket");
});

it("shows and chooses people and hands in the skin tone picked, and remembers it", async () => {
  const { onPick } = await open();
  const tone = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')];
  expect(tone.map((input) => input.getAttribute("aria-label"))).toEqual([
    "Default",
    "Light",
    "Medium-light",
    "Medium",
    "Medium-dark",
    "Dark",
  ]);
  await click(tone[5] as Element);
  await type("thumbs up");
  expect(cells()[0]?.textContent).toBe("👍🏿");
  await key(search(), "Enter");
  expect(onPick).toHaveBeenCalledWith("👍🏿");
  // The list of what was used holds no tone, so changing it later changes them all.
  expect(saved()).toEqual({ recent: ["👍"], tone: 5 });
  await type("rocket");
  await key(search(), "Enter");
  expect(onPick).toHaveBeenLastCalledWith("🚀");
});

it("ignores what it cannot read, and keeps only so many", async () => {
  localStorage.setItem(emojiChoiceKey(ME), "{nonsense");
  const broken = await open();
  expect(sections()[0]).toBe("Smileys");
  await broken.unmount();
  localStorage.setItem(
    emojiChoiceKey(ME),
    JSON.stringify({
      recent: ["<b>", 5, "🚀", ...Array.from({ length: 50 }, () => "🎉")],
      tone: 9,
    }),
  );
  await open();
  expect(cells()[0]?.getAttribute("aria-label")).toBe("rocket");
  await type("cat");
  await key(search(), "Enter");
  expect(saved().tone).toBe(0);
  expect(saved().recent.length).toBeLessThanOrEqual(MAX_RECENT_EMOJI);
});

it("still works, for this visit, where the browser keeps nothing", async () => {
  vi.spyOn(Object.getPrototypeOf(localStorage), "setItem").mockImplementation(() => {
    throw new Error("denied");
  });
  vi.spyOn(Object.getPrototypeOf(localStorage), "getItem").mockImplementation(() => {
    throw new Error("denied");
  });
  const { onPick, unmount } = await open();
  await type("rocket");
  await key(search(), "Enter");
  expect(onPick).toHaveBeenCalledWith("🚀");
  await unmount();
  await open();
  expect(cells()[0]?.getAttribute("aria-label")).toBe("rocket");
});

it("opens from the composer's button; Escape closes it and returns to the button", async () => {
  const onPick = vi.fn();
  const onClosed = vi.fn();
  const view = await mount(inChat(h(EmojiButton, { disabled: false, onPick, onClosed })));
  const button = view.host.querySelector("button") as HTMLButtonElement;
  await click(button);
  await vi.waitFor(() => expect(document.activeElement).toBe(search()));
  expect(button.getAttribute("aria-expanded")).toBe("true");
  await key(search(), "Escape");
  await vi.waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(button));
  expect(onClosed).not.toHaveBeenCalled();
  await click(button);
  await vi.waitFor(() => expect(search()).not.toBeNull());
  await type("rocket");
  await key(search(), "Enter");
  expect(onPick).toHaveBeenCalledWith("🚀");
  await vi.waitFor(() => expect(onClosed).toHaveBeenCalledTimes(1));
  expect(document.querySelector('[role="dialog"]')).toBeNull();
});

it("opens as a sheet on a phone, without its keyboard", async () => {
  const original = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (query) => ({ ...original(query), matches: true }) as MediaQueryList,
  );
  const onPick = vi.fn();
  const view = await mount(inChat(h(EmojiButton, { disabled: false, onPick, onClosed: () => {} })));
  await click(view.host.querySelector("button") as Element);
  await vi.waitFor(() => expect(cells().length).toBeGreaterThan(0));
  const sheet = document.querySelector(".chat-emoji-sheet") as HTMLElement;
  expect(sheet.querySelector("h2")?.textContent).toBe("Insert emoji");
  expect(document.activeElement).not.toBe(search());
  await click(cells()[0] as Element);
  expect(onPick).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(document.querySelector(".chat-emoji-sheet")).toBeNull());
});

it("reacts with a quick emoji, or with any other through More emoji", async () => {
  const onPick = vi.fn();
  function Example() {
    const trigger = useRef<HTMLButtonElement>(null);
    const [all, setAll] = useState(false);
    const more = useRef(false);
    return [
      h(DropdownMenu, {
        key: "menu",
        children: [
          h(DropdownMenuTrigger, { key: "trigger", ref: trigger, children: "React" }),
          h(DropdownMenuContent, {
            key: "content",
            onCloseAutoFocus: (event: Event) => {
              if (!more.current) return;
              more.current = false;
              event.preventDefault();
              setAll(true);
            },
            children: h(ReactionBar, {
              onPick,
              onMore: () => {
                more.current = true;
              },
            }),
          }),
        ],
      }),
      h(EmojiPopover, {
        key: "all",
        open: all,
        onOpenChange: setAll,
        anchor: trigger,
        title: "Add reaction",
        onPick,
      }),
    ];
  }
  const view = await mount(inChat(h(Example)));
  const trigger = view.host.querySelector("button") as HTMLButtonElement;
  const item = (label: string) =>
    [...document.querySelectorAll('[role="menuitem"]')].find(
      (node) => node.getAttribute("aria-label") === label,
    ) as Element;
  await key(trigger, "Enter");
  await vi.waitFor(() => expect(item("More emoji")).toBeDefined());
  expect(document.querySelectorAll('[role="menuitem"]')).toHaveLength(9);
  await click(item("React with 🎉"));
  expect(onPick).toHaveBeenCalledWith("🎉");
  await vi.waitFor(() => expect(document.querySelector('[role="menu"]')).toBeNull());
  await key(trigger, "Enter");
  await vi.waitFor(() => expect(item("More emoji")).toBeDefined());
  await click(item("More emoji"));
  await vi.waitFor(() => expect(document.activeElement).toBe(search()));
  await type("rocket");
  await key(search(), "Enter");
  expect(onPick).toHaveBeenLastCalledWith("🚀");
  await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
});
