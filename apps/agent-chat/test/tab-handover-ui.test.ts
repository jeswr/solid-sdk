// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { Session } from "../src/engine/session.js";
import type { EngineState } from "../src/engine/types.js";
import { App } from "../src/ui/App.js";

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
    navigate("Activity");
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
