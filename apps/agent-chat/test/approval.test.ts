// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// AUTHORED-BY Codex GPT-6.2 Sol
import type { ApprovalView, Engine } from "../src/engine/engine.js";
import type { Session } from "../src/engine/session.js";
import type { EngineState } from "../src/engine/types.js";
import { App } from "../src/ui/App.js";
import { ApprovalSheet } from "../src/ui/approval.js";

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function button(name: string): HTMLButtonElement {
  const match = Array.from(container.querySelectorAll("button")).find(
    (b) => (b.getAttribute("aria-label") ?? b.textContent) === name,
  );
  if (!match) throw new Error(`Button not found: ${name}`);
  return match;
}

function hold(name: string) {
  act(() => {
    button(`${name} (press and hold)`).dispatchEvent(
      new KeyboardEvent("keydown", { key: " ", bubbles: true }),
    );
  });
  expect(button(`${name} (press and hold)`).textContent).toBe("Keep holding…");
}

it.each([
  true,
  false,
])("requests takeover on startup using reload or focus (restoring: %s)", async (restoring) => {
  const focus = vi.spyOn(document, "hasFocus").mockReturnValue(!restoring);
  const visibility = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  const scrollTo = window.HTMLElement.prototype.scrollTo;
  window.HTMLElement.prototype.scrollTo = vi.fn();
  let publish: () => void = () => {};
  const ready = new Promise<void>((resolve) => {
    publish = resolve;
  });
  let state: Partial<EngineState> = {
    chats: [{ id: "saved", title: "Saved chat", messages: [] }],
    activeChat: "saved",
    activity: [],
    rules: [],
    readOnly: true,
  };
  const updateTab = vi.fn();
  const session = {
    engine: { getState: () => state, subscribe: vi.fn(), updateTab, ready },
  } as unknown as Session;

  try {
    await act(async () => root.render(createElement(App, { session, restoring })));
    expect(container.querySelector('[role="status"]')?.textContent).toBe(
      restoring ? "Restoring your session" : "Starting the agent",
    );
    expect(button("Stop Errand").disabled).toBe(true);
    expect(updateTab).not.toHaveBeenCalled();
    await act(async () => {
      state = { ...state, stopped: true, readOnly: false };
      publish();
    });
    expect(container.textContent).not.toContain("Restoring your session");
    expect(container.querySelector('.stopped-banner[role="status"]')?.textContent).toContain(
      "until you resume",
    );
    expect(button("Stop Errand").disabled).toBe(false);
    expect(updateTab).toHaveBeenCalledExactlyOnceWith(document.hidden, false, true);
    act(() => window.dispatchEvent(new Event("focus")));
    expect(updateTab).toHaveBeenCalledTimes(2);
    expect(updateTab).toHaveBeenLastCalledWith(document.hidden, false, true);
  } finally {
    focus.mockRestore();
    visibility.mockRestore();
    window.HTMLElement.prototype.scrollTo = scrollTo;
  }
});

it("opens the Accounts preview without a setup sheet blocking navigation", async () => {
  window.history.replaceState(null, "", "/?preview=accounts");
  const scrollTo = window.HTMLElement.prototype.scrollTo;
  window.HTMLElement.prototype.scrollTo = vi.fn();
  const state: Partial<EngineState> = { needsSetup: true, chats: [], rules: [], activity: [] };
  const draftSetup = vi.fn(async () => ({ mandate: { validUntil: "2027-11-29T00:00:00Z" } }));
  const session = {
    engine: {
      getState: () => state,
      subscribe: vi.fn(),
      updateTab: vi.fn(),
      ready: Promise.resolve(),
      draftSetup,
      setupRules: () => [],
    },
  } as unknown as Session;
  try {
    await act(async () => root.render(createElement(App, { session })));
    expect(container.querySelector(".sheet-wrap")).toBeNull();
    act(() => button("Accounts").click());
    expect(container.textContent).toContain("These rows are examples.");
    expect(draftSetup).not.toHaveBeenCalled();
    await act(async () => button("Chat").click());
    expect(container.querySelector('[aria-label="Set up Errand"]')).not.toBeNull();
    expect(draftSetup).toHaveBeenCalledOnce();
    expect(button("Confirm setup").disabled).toBe(false);
  } finally {
    window.HTMLElement.prototype.scrollTo = scrollTo;
    window.history.replaceState(null, "", "/");
  }
});

describe("approval holds", () => {
  it("keeps the keyboard hold for a one-time purchase when the pointer leaves", async () => {
    const request: ApprovalView = {
      id: "urn:question:jacket",
      title: "May I pay 85 USD to Stride & Co for Stormshell jacket?",
      kind: "approval",
      facts: [{ label: "Recipient", value: "Stride & Co" }],
      limit: { amount: 9700, store: "store:stride", raising: true },
    };
    const respond = vi.fn<Engine["respond"]>(async () => {});
    const engine = { demoMode: false, respond };
    act(() => root.render(createElement(ApprovalSheet, { request, engine, onClose: vi.fn() })));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const approve = button("Just this once (press and hold)");
    approve.focus();
    hold("Just this once");
    act(() => vi.advanceTimersByTime(600));
    act(() => approve.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    await act(async () => vi.advanceTimersByTimeAsync(600));
    expect(respond).toHaveBeenCalledExactlyOnceWith(
      request.id,
      { kind: "approve" },
      expect.any(Function),
    );
  });

  it.each([
    {
      terms: "share selection",
      start: "Share 2",
      edit: "Share Bank balance",
      updated: "Propose sharing less",
    },
    {
      terms: "limit draft",
      start: "Hold to set limit",
      edit: "Each purchase",
      updated: "Hold to set limit",
    },
  ])("requires a fresh hold after the $terms changes", async ({ terms, start, edit, updated }) => {
    const sharing = terms === "share selection";
    const request: ApprovalView = {
      id: "urn:question:test",
      title: "May I go ahead?",
      kind: "approval",
      facts: [{ label: "Recipient", value: "Fictional organisation" }],
      ...(sharing
        ? {
            disclosure: {
              offered: [
                {
                  id: "urn:claim:income",
                  claimType: "income.gross.monthly-series",
                  optional: false,
                },
                { id: "urn:claim:balance", claimType: "deposit.balance", optional: true },
              ],
              withheld: [],
            },
          }
        : { limit: { amount: 1200, store: "store:stride", raising: false } }),
    };
    const respond = vi.fn<Engine["respond"]>(async (_id, _selection, authorize) => {
      await authorize(new Uint8Array(), "awp-approval+jws", "test-challenge");
    });
    const engine = { demoMode: true, respond };
    act(() => root.render(createElement(ApprovalSheet, { request, engine, onClose: vi.fn() })));
    if (!sharing) act(() => button("Set a spending limit").click());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    hold(start);
    act(() => vi.advanceTimersByTime(600));
    act(() => button(edit).click());
    act(() => vi.advanceTimersByTime(1200));
    expect(container.querySelector('[aria-label="Confirm it is you"]')).toBeNull();
    expect(button(`${updated} (press and hold)`).textContent).toBe(updated);
    hold(updated);
    await act(async () => vi.advanceTimersByTimeAsync(1200));
    await vi.waitFor(() =>
      expect(container.querySelector('[aria-label="Confirm it is you"]')).not.toBeNull(),
    );
    await act(async () => button("Cancel verification").click());
    expect(respond).toHaveBeenCalledOnce();
  });
});
