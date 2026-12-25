// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import { type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { dateLocale } from "@/lib/dates";
import { useDateFormat } from "@/lib/use-date-format";
import type { SheetEngine } from "../lib/contract";
import { type PrintJob, printJob, printSource } from "../lib/print/job";
import { defaultOptions, type PrintOptions } from "../lib/print/options";
import { pageLayout } from "../lib/print/pages";
import { PrintDialog } from "./print-dialog";
import { PrintPages } from "./print-pages";
import "./print.css";

/** Pages made for the browser's own Print, which waits for nothing. */
const AT_ONCE = 25;

/** Kept until the page is closed, for every spreadsheet, and never written anywhere. */
let remembered: PrintOptions | undefined;

/** The last choices, except cells selected then: they are not what this is about. */
function choices(): PrintOptions {
  const last = remembered ?? defaultOptions(dateLocale());
  return last.what === "selection" ? { ...last, what: "sheet" } : last;
}

/** What the editor's menu and toolbar can ask. */
export interface PrintActions {
  /** Open the print window. */
  open(): void;
}

/** Everything about printing: its window, Ctrl/Cmd+P, and the browser's own Print. Never writes. */
export function PrintWorkbook({
  engine,
  title,
  actions,
}: {
  engine: SheetEngine | null;
  title: string;
  actions?: Ref<PrintActions>;
}) {
  const [options, setOptions] = useState<PrintOptions>();
  const [quick, setQuick] = useState<PrintJob>();
  const { formatDay } = useDateFormat();
  const words = { title, date: formatDay(new Date()) };
  const open = () => {
    if (!engine || options) return;
    // What is still being typed in a cell is printed too.
    engine.commitEdit?.();
    setOptions(choices());
  };
  const latest = useRef({ open, engine });
  latest.current = { open, engine };
  useImperativeHandle(actions, () => ({ open: () => latest.current.open() }), []);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== "p" || !latest.current.engine) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // Another window is in front, and keeps the keyboard.
      if (!document.querySelector('[role="dialog"], [role="alertdialog"]')) latest.current.open();
    };
    // The browser's own menu: print the sheet instead of a picture of the window.
    const before = () => {
      const { engine } = latest.current;
      if (!engine || document.querySelector(".sht-print")) return;
      try {
        const job = printJob(printSource(engine), choices());
        flushSync(() => setQuick(job));
      } catch {
        // The browser prints the window as it is.
      }
    };
    const after = () => setQuick(undefined);
    document.addEventListener("keydown", key, true);
    addEventListener("beforeprint", before);
    addEventListener("afterprint", after);
    return () => {
      document.removeEventListener("keydown", key, true);
      removeEventListener("beforeprint", before);
      removeEventListener("afterprint", after);
    };
  }, []);
  const pages = quick?.plan.pages.length ?? 0;
  return (
    <>
      {options && engine && (
        <PrintDialog
          engine={engine}
          words={words}
          options={options}
          onOptions={(next) => {
            if (!pageLayout(next).marginError) remembered = next;
            setOptions(next);
          }}
          onClose={() => setOptions(undefined)}
        />
      )}
      {quick && (
        <PrintPages
          job={quick}
          words={words}
          at={AT_ONCE}
          cut={
            pages > AT_ONCE
              ? `These are the first ${AT_ONCE} of ${pages} pages. To print them all, choose Print in the spreadsheet's File menu.`
              : undefined
          }
        />
      )}
    </>
  );
}
