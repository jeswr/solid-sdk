// @vitest-environment jsdom
// AUTHORED-BY Codex GPT-6
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// AUTHORED-BY Codex GPT-6.2 Sol
import type { ApprovalView, Engine } from "../src/engine/engine.js";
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

describe("approval holds", () => {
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
