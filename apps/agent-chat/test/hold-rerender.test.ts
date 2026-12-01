// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6.2 Sol (Brief 60-37)
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import type { ApprovalView, Engine } from "../src/engine/engine.js";
import { ApprovalSheet } from "../src/ui/approval.js";

it("finishes a one-time purchase keyboard hold across a new view of the same terms", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const respond = vi.fn<Engine["respond"]>(async () => {});
  const engine = { demoMode: false, respond };
  const request: ApprovalView = {
    id: "urn:question:jacket",
    title: "May I buy this jacket?",
    kind: "approval",
    facts: [{ label: "Amount", value: "$85" }],
    limit: { amount: 9700, store: "store:stride", raising: true },
  };
  const render = (view: ApprovalView) => {
    act(() => {
      root.render(createElement(ApprovalSheet, { request: view, engine, onClose: vi.fn() }));
    });
  };
  const hold = () =>
    container.querySelector<HTMLButtonElement>('[aria-label="Just this once (press and hold)"]');

  try {
    render(request);
    const button = hold();
    if (!button) throw new Error("Expected the one-time approval button");
    act(() => {
      button.focus();
      button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    });
    act(() => vi.advanceTimersByTime(600));

    render(structuredClone(request));
    act(() => button.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    expect(hold()).toBe(button);
    expect(document.activeElement).toBe(button);
    expect(button.textContent).toBe("Keep holding…");
    expect(respond).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(respond).toHaveBeenCalledExactlyOnceWith(
      request.id,
      { kind: "approve" },
      expect.any(Function),
    );
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

// AUTHORED-BY Claude Opus 5.5 (Brief 60-37)
// e2e/browser.ts `holdUntil` lets go of Space when the hold control leaves the page, then waits
// for the engine's answer in its own window (sst-ans.62). Pin that the control leaves as soon as
// the hold completes, while the engine's answer is still outstanding.
it("removes the hold control when the hold completes, before the engine answers", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const respond = vi.fn<Engine["respond"]>(() => new Promise<void>(() => {}));
  const request: ApprovalView = {
    id: "urn:question:jacket",
    title: "May I buy this jacket?",
    kind: "approval",
    facts: [{ label: "Amount", value: "$85" }],
    limit: { amount: 9700, store: "store:stride", raising: true },
  };
  try {
    act(() => {
      root.render(
        createElement(ApprovalSheet, {
          request,
          engine: { demoMode: false, respond },
          onClose: vi.fn(),
        }),
      );
    });
    const button = container.querySelector<HTMLButtonElement>(
      '[aria-label="Just this once (press and hold)"]',
    );
    if (!button) throw new Error("Expected the one-time approval button");
    act(() => {
      button.focus();
      button.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    });
    act(() => vi.advanceTimersByTime(1199));
    expect(button.isConnected).toBe(true);
    expect(respond).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(respond).toHaveBeenCalledOnce();
    expect(button.isConnected).toBe(false);
    expect(container.querySelector('[aria-label$="(press and hold)"]')).toBeNull();
    expect(container.querySelector("fieldset")?.disabled).toBe(true);
  } finally {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
