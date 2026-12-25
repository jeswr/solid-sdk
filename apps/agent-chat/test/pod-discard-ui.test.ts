// @vitest-environment jsdom
// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
// AUTHORED-BY Claude Opus 5.5 (review finding M5 on #845)
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { POD_ROLLBACK } from "../src/engine/pod-counter.js";
import type { Session } from "../src/engine/session.js";
import type { EngineState } from "../src/engine/types.js";
import { App } from "../src/ui/App.js";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function render(podSessionDiscardable: boolean) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("MODE", "real");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const state = {
    activeChat: "chat",
    chats: [{ id: "chat", title: "Chat", messages: [] }],
    activity: [],
    rules: [],
    stopped: true,
    counterStatus: "local-behind",
    podSessionDiscardable,
  } as unknown as EngineState;
  const discardPodSession = vi.fn(async () => undefined);
  const session = {
    engine: {
      getState: () => state,
      subscribe: () => () => {},
      updateTab: vi.fn(),
      sessionTrace: async () => undefined,
      ready: Promise.resolve(),
      discardPodSession,
    },
  } as unknown as Session;
  return { container, root, session, discardPodSession };
}

it("offers an explicit, confirmed start-over only to a browser with no saved session", async () => {
  const fresh = render(true);
  try {
    await act(async () => fresh.root.render(createElement(App, { session: fresh.session })));
    expect(fresh.container.textContent).toContain(POD_ROLLBACK);
    expect(fresh.container.textContent).toContain("test money");
    const button = [...fresh.container.querySelectorAll("button")].find((element) =>
      element.textContent?.includes("Start over, discarding the old session"),
    );
    if (!button) throw new Error("Expected the discard button");
    expect(button.disabled).toBe(true);
    act(() => button.click());
    expect(fresh.discardPodSession).not.toHaveBeenCalled();
    const confirm = fresh.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!confirm) throw new Error("Expected the confirmation");
    act(() => confirm.click());
    expect(button.disabled).toBe(false);
    act(() => button.click());
    expect(fresh.discardPodSession).toHaveBeenCalledOnce();
    expect(button.disabled).toBe(true);
  } finally {
    act(() => fresh.root.unmount());
    fresh.container.remove();
  }

  const rolledBack = render(false);
  try {
    await act(async () =>
      rolledBack.root.render(createElement(App, { session: rolledBack.session })),
    );
    expect(rolledBack.container.textContent).toContain(POD_ROLLBACK);
    expect(rolledBack.container.textContent).not.toContain("Start over");
    expect(rolledBack.container.querySelector('input[type="checkbox"]')).toBeNull();
  } finally {
    act(() => rolledBack.root.unmount());
    rolledBack.container.remove();
  }
});

it("does not carry confirmation into a different session", async () => {
  const first = render(true);
  const second = render(true);
  try {
    await act(async () => first.root.render(createElement(App, { session: first.session })));
    const confirmed = first.container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!confirmed) throw new Error("Expected the confirmation");
    act(() => confirmed.click());
    expect(confirmed.checked).toBe(true);
    await act(async () => first.root.render(createElement(App, { session: second.session })));
    expect(first.container.querySelector<HTMLInputElement>('input[type="checkbox"]')?.checked).toBe(
      false,
    );
    act(() => first.container.querySelector("button")?.click());
    expect(second.discardPodSession).not.toHaveBeenCalled();
  } finally {
    for (const view of [first, second]) {
      act(() => view.root.unmount());
      view.container.remove();
    }
  }
});
