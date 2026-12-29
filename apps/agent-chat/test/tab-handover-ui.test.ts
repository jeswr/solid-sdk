// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { webcrypto } from "node:crypto";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { EngineHost } from "../src/engine/host/host.js";
import { Session } from "../src/engine/session.js";
import type { EngineState } from "../src/engine/types.js";
import { App } from "../src/ui/App.js";
import { Composer } from "../src/ui/chat.js";
import { sessionStorage } from "./helpers/session-storage.js";

it("lets the input method commit text before Enter submits the message", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const send = vi.fn<Session["send"]>(async (_input, accepted) => accepted?.());
  try {
    act(() => {
      root.render(
        createElement(Composer, {
          session: { send } as unknown as Session,
          state: { core: "scripted" } as EngineState,
          starting: false,
        }),
      );
    });
    const input = container.querySelector("textarea");
    if (!input) throw new Error("Expected composer");
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        "東京",
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const enter = async (init: KeyboardEventInit) => {
      const event = new KeyboardEvent("keydown", {
        key: "Enter",
        bubbles: true,
        cancelable: true,
        ...init,
      });
      await act(async () => {
        input.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };
    for (const init of [{ isComposing: true }, { keyCode: 229 }, { shiftKey: true }]) {
      expect(await enter(init)).toBe(false);
      expect(send).not.toHaveBeenCalled();
      expect(input.value).toBe("東京");
    }
    expect(await enter({})).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith("東京", expect.any(Function));
    expect(input.value).toBe("");
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  }
});

it("keeps a reopened approval sheet closed while the tab is confirming its handover", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const scrollTo = window.HTMLElement.prototype.scrollTo;
  window.HTMLElement.prototype.scrollTo = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  let publish = () => {};
  let state: Partial<EngineState> = {
    activeChat: "chat",
    chats: [{ id: "chat", title: "Saved chat", messages: [] }],
    activity: [],
    rules: [],
    pending: {
      chatId: "chat",
      request: { id: "purchase", title: "May I pay for the socks?", kind: "approval", facts: [] },
    },
  };
  const session = {
    engine: {
      getState: () => state,
      subscribe: (change: () => void) => {
        publish = change;
        return () => {};
      },
      updateTab: vi.fn(),
      sessionTrace: async () => undefined,
      ready: Promise.resolve(),
    },
  } as unknown as Session;
  const navigate = (label: string) => {
    const button = [...container.querySelectorAll<HTMLButtonElement>(".tab")].find((element) =>
      element.textContent?.startsWith(label),
    );
    if (!button) throw new Error(`Missing section ${label}`);
    act(() => button.click());
  };
  const sheet = () => container.querySelector(".sheet-wrap");
  try {
    await act(async () => root.render(createElement(App, { session })));
    expect(sheet()).not.toBeNull();
    const current = () =>
      [...container.querySelectorAll('nav button[aria-current="page"]')].map((b) =>
        b.textContent?.trim(),
      );
    expect(current()).toEqual([
      expect.stringContaining("Saved chat"),
      expect.stringContaining("Chat"),
    ]);
    navigate("Activity");
    expect(current()).toEqual(["Activity", "Activity"]);
    expect(sheet()).toBeNull();
    act(() => {
      state = { ...state, handoverPending: true };
      publish();
    });
    navigate("Chat");
    expect(sheet()).toBeNull();
    act(() => {
      state = { ...state, handoverPending: false };
      publish();
    });
    expect(sheet()).not.toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    vi.unstubAllGlobals();
  }
});

it("keeps a draft submitted after the chat flush acknowledgment", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("crypto", webcrypto);
  const scrollTo = window.HTMLElement.prototype.scrollTo;
  window.HTMLElement.prototype.scrollTo = vi.fn();
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const beforeTabHandover = vi.fn<EngineHost["beforeTabHandover"]>();
  const host = {
    readOnly: false,
    hasMandate: true,
    stopped: false,
    notices: [],
    pending: () => [],
    meters: () => [],
    mandateRules: () => [],
    receipts: () => [],
    subscribe: () => () => {},
    updateTab: vi.fn(),
    close: async () => {},
    recordInstruction: async () => {},
    beforeTabHandover,
  } as unknown as EngineHost;
  const session = new Session({
    storage: sessionStorage(),
    openHost: async () => host,
  });
  const send = vi.spyOn(session, "send");
  const text = "What can I ask Errand to do?";
  const handover = new AbortController();
  try {
    await session.engine.ready;
    await act(async () => root.render(createElement(App, { session })));
    const input = container.querySelector<HTMLTextAreaElement>("#composer");
    const button = container.querySelector<HTMLButtonElement>("button[aria-label='Send']");
    const flush = beforeTabHandover.mock.lastCall?.[0];
    if (!input || !button || !flush) throw new Error("Expected a ready composer and handover hook");

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(
        input,
        text,
      );
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(button.disabled).toBe(false);
    await act(async () => expect(await flush(handover.signal)).toBe(true));
    await act(async () => {
      button.click();
      await send.mock.results.at(-1)?.value;
    });
    expect(input.value).toBe(text);
    expect(session.engine.getState().chats[0]?.messages).toEqual([]);

    act(() => handover.abort());
    await act(async () => {
      button.click();
      await send.mock.results.at(-1)?.value;
    });
    expect(input.value).toBe("");
    expect(session.engine.getState().chats[0]?.messages[0]).toMatchObject({ role: "user", text });
  } finally {
    act(() => root.unmount());
    container.remove();
    handover.abort();
    await session.engine.close();
    window.HTMLElement.prototype.scrollTo = scrollTo;
    vi.unstubAllGlobals();
  }
});
