// AUTHORED-BY Claude Opus 5.6
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ReactionBar } from "../src/apps/chat/components/emoji";
import { Timeline } from "../src/apps/chat/components/timeline";
import type { Message } from "../src/apps/chat/lib/client";
import { ChatProvider } from "../src/apps/chat/state/chat-context";
import { HOLD_MS, SWIPE, useTouchMessage } from "../src/apps/chat/state/touch-message";
import { createDemoPod } from "../src/lib/demo-pod/pod";
import { act, h, key, mount } from "./drive-ui-dom";

vi.mock("@/lib/refs", async () => import("../src/lib/refs"));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@jeswr/suite-ui", async (original) => ({
  ...(await original<typeof import("@jeswr/suite-ui")>()),
  // The row of reactions without the menu around it.
  DropdownMenuItem: ({
    onSelect,
    children,
    ...rest
  }: {
    onSelect: () => void;
    children: React.ReactNode;
  }) => h("button", { type: "button", role: "menuitem", onClick: onSelect, ...rest }, children),
}));

const held = vi.fn();
const swiped = vi.fn();
function Bubble({ hold = true, swipe = true }: { hold?: boolean; swipe?: boolean }) {
  const article = useRef<HTMLElement>(null);
  const touch = useTouchMessage(article, {
    onHold: hold ? held : undefined,
    onSwipe: swipe ? swiped : undefined,
  });
  return h(
    "article",
    { ref: article, ...touch },
    h("p", null, "Hello"),
    h("a", { href: "#" }, "A link"),
  );
}
const touch = (node: Element, type: string, ...points: [number, number][]) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { touches: points.map(([clientX, clientY]) => ({ clientX, clientY })) });
  node.dispatchEvent(event);
  return event;
};
const open = async (props = {}) => {
  const view = await mount(h(Bubble, props));
  vi.useFakeTimers();
  return {
    article: view.host.querySelector("article") as HTMLElement,
    text: view.host.querySelector("p") as HTMLElement,
    link: view.host.querySelector("a") as HTMLElement,
  };
};
afterEach(() => {
  vi.useRealTimers();
  held.mockClear();
  swiped.mockClear();
});

it("opens the menu while the finger is still down, and letting go is then not a tap", async () => {
  const { text } = await open();
  touch(text, "touchstart", [50, 50]);
  vi.advanceTimersByTime(HOLD_MS - 1);
  expect(held).not.toHaveBeenCalled();
  expect(touch(text, "contextmenu").defaultPrevented).toBe(true);
  vi.advanceTimersByTime(1);
  expect(held).toHaveBeenCalledOnce();
  touch(text, "touchmove", [150, 50]);
  expect(touch(text, "touchend").defaultPrevented).toBe(true);
  expect(swiped).not.toHaveBeenCalled();
  // A right click with a mouse keeps its menu.
  expect(touch(text, "contextmenu").defaultPrevented).toBe(false);
});
it("leaves a tap, a scroll, a second finger and a link alone", async () => {
  const { text, link, article } = await open();
  touch(text, "touchstart", [50, 50]);
  touch(text, "touchmove", [53, 54]);
  expect(touch(text, "touchend").defaultPrevented).toBe(false);
  vi.advanceTimersByTime(HOLD_MS);
  touch(text, "touchstart", [50, 50]);
  touch(text, "touchmove", [60, 90]);
  touch(text, "touchmove", [200, 90]);
  vi.advanceTimersByTime(HOLD_MS);
  expect(article.dataset.pulled).toBeUndefined();
  touch(text, "touchend");
  touch(text, "touchstart", [50, 50], [90, 90]);
  vi.advanceTimersByTime(HOLD_MS);
  touch(link, "touchstart", [50, 50]);
  vi.advanceTimersByTime(HOLD_MS);
  touch(link, "touchend");
  touch(text, "touchstart", [50, 50]);
  touch(text, "touchcancel");
  vi.advanceTimersByTime(HOLD_MS);
  expect(held).not.toHaveBeenCalled();
  expect(swiped).not.toHaveBeenCalled();
});
it("replies once the message has been pulled far enough, and not before", async () => {
  const { text, article } = await open();
  touch(text, "touchstart", [50, 50]);
  touch(text, "touchmove", [80, 52]);
  expect(article.dataset.pulled).toBe("near");
  expect(article.style.getPropertyValue("--chat-pull")).toBe("30px");
  touch(text, "touchend");
  expect(article.dataset.pulled).toBeUndefined();
  expect(swiped).not.toHaveBeenCalled();
  touch(text, "touchstart", [50, 50]);
  touch(text, "touchmove", [50 + SWIPE, 50]);
  expect(article.dataset.pulled).toBe("far");
  // It stops following, however far the finger goes.
  touch(text, "touchmove", [400, 50]);
  expect(article.style.getPropertyValue("--chat-pull")).toBe("80px");
  touch(text, "touchend");
  expect(swiped).toHaveBeenCalledOnce();
  expect(article.style.getPropertyValue("--chat-pull")).toBe("");
  expect(held).not.toHaveBeenCalled();
});
it("does nothing for a message with no menu and nowhere to reply", async () => {
  const { text, article } = await open({ hold: false, swipe: false });
  touch(text, "touchstart", [50, 50]);
  vi.advanceTimersByTime(HOLD_MS);
  touch(text, "touchmove", [150, 50]);
  expect(article.dataset.pulled).toBeUndefined();
  touch(text, "touchend");
  expect(held).not.toHaveBeenCalled();
});

it("moves along the quick reactions with left and right, up to either end", async () => {
  const outside = vi.fn();
  const view = await mount(
    h("div", { onKeyDown: outside }, h(ReactionBar, { onPick: vi.fn(), onMore: vi.fn() })),
  );
  const items = [...view.host.querySelectorAll<HTMLElement>("[role=menuitem]")];
  expect(items).toHaveLength(9);
  await act(() => items[0]?.focus());
  await key(items[0] as Element, "ArrowRight");
  expect(document.activeElement).toBe(items[1]);
  await key(items[1] as Element, "ArrowLeft");
  expect(document.activeElement).toBe(items[0]);
  expect(outside).not.toHaveBeenCalled();
  // At the end the key goes to the menu, which may close a submenu with it.
  await key(items[0] as Element, "ArrowLeft");
  expect(document.activeElement).toBe(items[0]);
  expect(outside).toHaveBeenCalledOnce();
});

it("asks for earlier messages until the window is full, a few times at most", async () => {
  vi.useRealTimers();
  const Root = "https://alice.example/";
  const pod = createDemoPod({ root: Root });
  const session = {
    mode: "demo" as const,
    webId: `${Root}profile#me`,
    storageUrl: Root,
    displayName: "Alice",
    fetch: pod.fetch,
    subscribe: pod.subscribe,
    reset: async () => {},
  };
  let tall = 100;
  const sizes = {
    clientHeight: { configurable: true, get: () => 600 },
    scrollHeight: { configurable: true, get: () => tall },
  };
  const before = Object.fromEntries(
    Object.keys(sizes).map((name) => [
      name,
      Object.getOwnPropertyDescriptor(Element.prototype, name) as PropertyDescriptor,
    ]),
  );
  Object.defineProperties(HTMLElement.prototype, sizes);
  try {
    const loadOlder = vi.fn();
    const noop = () => {};
    const props = {
      url: `${Root}chat/rooms/test/`,
      messages: [] as Message[],
      outgoing: [],
      hasOlder: true,
      onEdit: noop,
      onDelete: noop,
      onTask: noop,
      retry: noop,
      discard: noop,
      canRewrite: true,
      historyRequest: { current: false },
      onRendered: noop,
      lastRead: undefined,
    };
    // Each page makes a new list and function, as the hook that reads them does.
    const page = (loading: boolean) =>
      h(ChatProvider, {
        session,
        children: h(Timeline, { ...props, messages: [], loading, loadOlder: () => loadOlder() }),
      });
    const view = await mount(page(false));
    for (let i = 0; i < 6; i++) {
      await view.render(page(true));
      await view.render(page(false));
    }
    expect(loadOlder).toHaveBeenCalledTimes(4);
    loadOlder.mockClear();
    tall = 900;
    const full = await mount(page(false));
    expect(full.host.querySelector("[role=log]")).not.toBeNull();
    expect(loadOlder).not.toHaveBeenCalled();
  } finally {
    for (const name of Object.keys(sizes)) delete (HTMLElement.prototype as never)[name];
    Object.defineProperties(Element.prototype, before);
  }
});
