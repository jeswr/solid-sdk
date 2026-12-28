// AUTHORED-BY Claude Opus 5.6
"use client";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";

/**
 * The spreadsheet engine: the grid, and the menus, dialogs and cell editor that it draws straight
 * into the page, and the toolbar's buttons that work on the letters being typed. `html` may carry
 * one of its class names too.
 */
const ENGINE =
  ':is(.sht-univer, [data-keeps-typing], [data-u-comp], [id^="univer-"], [class^="univer-"], [class*=" univer-"]):not(html)';

/** Whether the person has gone on to something else on the page. */
function outside(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target !== document.body &&
    target !== document.documentElement &&
    !target.closest(ENGINE)
  );
}

/**
 * The engine holds what is typed in a cell until Enter or a press on another cell, and throws it
 * away when it closes. Put it in the workbook, and start saving it, on every other way out.
 * Returns whether a cell holds text that is not in the workbook yet.
 */
export function useKeepTyping(
  current: RefObject<SheetEngine | null>,
  /** The mounted engine, for its events. */
  engine: SheetEngine | null,
  { isUnsaved, flush }: { isUnsaved: () => boolean; flush: () => unknown },
): boolean {
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    setTyping(false);
    return engine?.onTyping?.(setTyping);
  }, [engine]);
  const save = useRef({ isUnsaved, flush });
  save.current = { isUnsaved, flush };
  useLayoutEffect(() => {
    const commit = () => {
      if (current.current?.commitEdit?.()) void save.current.flush();
    };
    const pressed = (event: Event) => {
      if (outside(event.target)) commit();
    };
    // A press on a suggested function, which can't take the focus, gives it to the page around the
    // grid. The person is still writing the formula then.
    const focused = (event: Event) => {
      if (outside(event.target) && !(event.target as Element).querySelector(ENGINE)) commit();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") commit();
    };
    const unload = (event: BeforeUnloadEvent) => {
      commit();
      if (!save.current.isUnsaved()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    // Before the page's own handlers, so a menu command finds the value in its cell.
    document.addEventListener("pointerdown", pressed, true);
    document.addEventListener("focusin", focused, true);
    document.addEventListener("visibilitychange", hidden, true);
    window.addEventListener("pagehide", commit, true);
    window.addEventListener("beforeunload", unload, true);
    return () => {
      document.removeEventListener("pointerdown", pressed, true);
      document.removeEventListener("focusin", focused, true);
      document.removeEventListener("visibilitychange", hidden, true);
      window.removeEventListener("pagehide", commit, true);
      window.removeEventListener("beforeunload", unload, true);
      // Layout effects end before any other, while the engine and the save queue are both there.
      commit();
    };
  }, [current]);
  return typing;
}
