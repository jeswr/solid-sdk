// AUTHORED-BY Claude Opus 5.6
import "./drive-ui-dom";
import { useEffect, useRef } from "react";
import { beforeEach, expect, it, vi } from "vitest";
import { useKeepTyping } from "../src/apps/sheets/hooks/use-keep-typing";
import type { SheetEngine } from "../src/apps/sheets/lib/contract";
import { act, h, mount } from "./drive-ui-dom";

/** An engine with text typed in a cell, and a queue that saves what reaches the workbook. */
function fixture() {
  const order: string[] = [];
  let typed: string | undefined;
  let told = (_: boolean) => {};
  const state = {
    unsaved: false,
    isUnsaved: () => state.unsaved,
    flush: vi.fn(() => order.push("saved")),
  };
  const engine = {
    commitEdit: vi.fn(() => {
      if (typed === undefined) return false;
      order.push(`kept ${typed}`);
      typed = undefined;
      state.unsaved = true;
      told(false);
      return true;
    }),
    onTyping: (listener: (typing: boolean) => void) => {
      told = listener;
      return () => {
        told = () => {};
      };
    },
  } as unknown as SheetEngine;
  function Editor({ ready = true }: { ready?: boolean }) {
    const current = useRef<SheetEngine | null>(ready ? engine : null);
    // As in the editor: the grid and the save queue both close when the page is left.
    useEffect(() => () => void order.push("closed"), []);
    const typing = useKeepTyping(current, ready ? engine : null, state);
    return h("output", null, typing ? "typing" : "still");
  }
  return {
    Editor,
    engine,
    state,
    order,
    type: (text: string) =>
      act(() => {
        typed = text;
        told(true);
      }),
  };
}
const place = (html: string) => {
  document.body.insertAdjacentHTML("beforeend", `<div class="placed">${html}</div>`);
  return document.querySelector(".placed:last-child #target") as HTMLElement;
};
const fire = (target: EventTarget, type: string) => {
  const event = new window.Event(type, { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
beforeEach(() => {
  for (const node of document.querySelectorAll(".placed")) node.remove();
  document.documentElement.className = "";
});

it("keeps and saves what is typed when a press or focus goes anywhere outside the grid", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  const link = place('<a href="/drive"><span id="target">Drive</span></a>');
  for (const type of ["pointerdown", "focusin"]) {
    await f.type(type);
    expect(page.host.textContent).toBe("typing");
    await act(() => void fire(link, type));
    expect(page.host.textContent).toBe("still");
    expect(f.order.splice(0)).toEqual([`kept ${type}`, "saved"]);
  }
  // Nothing typed: nothing to save.
  await act(() => void fire(link, "pointerdown"));
  expect(f.order).toEqual([]);
  await page.unmount();
});

it("leaves the cell being edited alone while the person stays in the grid", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  await f.type("half");
  document.documentElement.className = "univer-theme";
  const inside = [
    '<div class="sht-univer"><canvas id="target"></canvas></div>',
    '<section data-u-comp="function-list"><b id="target"></b></section>',
    '<div class="univer-popup"><b id="target"></b></div>',
    '<div class="dark univer-popup"><b id="target"></b></div>',
    '<div id="univer-editor"><b id="target"></b></div>',
  ].map(place);
  for (const target of [...inside, document.body, document.documentElement, document]) {
    fire(target, "pointerdown");
    fire(target, "focusin");
  }
  expect(f.engine.commitEdit).not.toHaveBeenCalled();
  await page.unmount();
});

it("keeps what is typed when the tab is hidden or the page goes", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  const visible = vi.spyOn(document, "visibilityState", "get");
  await f.type("one");
  visible.mockReturnValue("visible");
  fire(document, "visibilitychange");
  expect(f.order).toEqual([]);
  visible.mockReturnValue("hidden");
  await act(() => void fire(document, "visibilitychange"));
  expect(f.order.splice(0)).toEqual(["kept one", "saved"]);
  visible.mockRestore();
  await f.type("two");
  await act(() => void fire(window, "pagehide"));
  expect(f.order).toEqual(["kept two", "saved"]);
  await page.unmount();
});

it("asks before the page is closed or reloaded while the value could still be lost", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  expect(fire(window, "beforeunload").defaultPrevented).toBe(false);
  await f.type("late");
  let asked = false;
  await act(() => {
    asked = fire(window, "beforeunload").defaultPrevented;
  });
  expect(asked).toBe(true);
  expect(f.order).toEqual(["kept late", "saved"]);
  f.state.unsaved = false;
  expect(fire(window, "beforeunload").defaultPrevented).toBe(false);
  await page.unmount();
});

it("keeps what is typed when the editor closes, before the grid and the save queue do", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  await f.type("Back");
  await page.unmount();
  expect(f.order).toEqual(["kept Back", "saved", "closed"]);
  // Nothing is left listening.
  fire(document.body, "pointerdown");
  fire(window, "pagehide");
  expect(f.engine.commitEdit).toHaveBeenCalledOnce();
});

it("does nothing before the grid is ready", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor, { ready: false }));
  expect(page.host.textContent).toBe("still");
  fire(place('<a id="target">x</a>'), "pointerdown");
  await page.unmount();
  expect(f.order).toEqual(["closed"]);
});

// Suggested functions can't take the focus, so pressing one gives it to the page around the grid.
it("goes on typing when the focus moves to what holds the grid", async () => {
  const f = fixture();
  const page = await mount(h(f.Editor));
  f.type("=SU");
  const main = place('<main id="target"><div class="sht-univer"></div></main>');
  fire(main, "focusin");
  expect(f.engine.commitEdit).not.toHaveBeenCalled();
  fire(main, "pointerdown");
  expect(f.engine.commitEdit).toHaveBeenCalledOnce();
  await page.unmount();
});
