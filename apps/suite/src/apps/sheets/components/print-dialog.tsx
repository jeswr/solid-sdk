// AUTHORED-BY GPT-6.3 Astra
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@jeswr/suite-ui";
import { Printer } from "lucide-react";
import { type ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import type { SheetEngine } from "../lib/contract";
import {
  MANY_PAGES,
  MOST_PAGES,
  type PrintJob,
  type PrintSource,
  printJob,
  printSource,
} from "../lib/print/job";
import {
  MARGINS,
  MAX_SCALE,
  type MarginSide,
  MIN_SCALE,
  PAPERS,
  type PrintOptions,
  readMargin,
  readPercent,
  SIDES,
} from "../lib/print/options";
import { type PageWords, PrintedPage } from "./print-page";
import { PrintPages } from "./print-pages";

/** Between pages, and beside them. */
const GAP = 24;
/** Changes elsewhere are shown once they pause for this long. */
const SETTLE_MS = 400;
/** The phone apps' web views have no printing. */
const CAN_PRINT = process.env.NEXT_PUBLIC_SUITE_TARGET !== "native";

const CHECKS = [
  ["gridlines", "Show gridlines"],
  ["repeatFrozen", "Repeat frozen rows and columns on every page"],
] as const;
const LINES = [
  ["pageNumbers", "Page numbers"],
  ["workbookName", "Spreadsheet name"],
  ["sheetName", "Sheet name"],
  ["date", "Date"],
] as const;

/** The pages in a column. Only those in view are made, however many there are. */
function Preview({ job, words }: { job: PrintJob; words: PageWords }) {
  const view = useRef<HTMLElement>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [top, setTop] = useState(0);
  useEffect(() => {
    const element = view.current;
    if (!element) return;
    const read = () => setRoom({ width: element.clientWidth, height: element.clientHeight });
    read();
    const observer = new ResizeObserver(read);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const { paper, pages } = job.plan;
  const side = room.width < 480 ? GAP / 2 : GAP;
  const scale = Math.min(1, Math.max(0.1, (room.width - 2 * side) / paper.width));
  const step = paper.height * scale + GAP;
  const first = Math.max(0, Math.floor(top / step) - 1);
  const last = Math.min(pages.length - 1, Math.floor((top + room.height) / step) + 1);
  return (
    <section
      ref={view}
      className="sht-print-preview"
      aria-label="Preview"
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls through the pages
      tabIndex={0}
      onScroll={(event) => setTop(event.currentTarget.scrollTop)}
    >
      <div style={{ height: pages.length * step + GAP }}>
        {room.width > 0 &&
          Array.from({ length: Math.max(0, last - first + 1) }, (_, offset) => first + offset).map(
            (index) => (
              <article
                key={index}
                className="sht-print-sheet"
                aria-label={`Page ${index + 1} of ${pages.length}`}
                style={{
                  top: GAP + index * step,
                  width: paper.width * scale,
                  height: paper.height * scale,
                }}
              >
                <div style={{ transform: `scale(${scale})` }} inert>
                  <PrintedPage job={job} index={index} words={words} />
                </div>
              </article>
            ),
          )}
      </div>
    </section>
  );
}

function Choice<T extends string>({
  label,
  value,
  choices,
  onChange,
}: {
  label: string;
  value: T;
  choices: readonly (readonly [T, string])[];
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="sht-print-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value as T)}>
        {choices.map(([name, text]) => (
          <option key={name} value={name}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="sht-print-group">
      <legend>{legend}</legend>
      {children}
    </fieldset>
  );
}

const papers = Object.entries(PAPERS).map(
  ([name, { label }]) => [name as PrintOptions["paper"], label] as const,
);
const margins = Object.entries(MARGINS).map(
  ([name, { label }]) => [name as PrintOptions["margins"], label] as const,
);

export function PrintDialog({
  engine,
  words,
  options,
  onOptions,
  onClose,
}: {
  engine: SheetEngine;
  words: PageWords;
  options: PrintOptions;
  onOptions: (options: PrintOptions) => void;
  onClose: () => void;
}) {
  const [read, setSource] = useState<PrintSource | "unreadable">();
  const [percent, setPercent] = useState(String(options.percent));
  /** The job being made ready or printed, and how many of its pages are made. */
  const [printing, setPrinting] = useState<PrintJob>();
  const [round, setRound] = useState(0);
  const [made, setMade] = useState(0);
  const [ready, setReady] = useState(false);
  const hint = useId();
  const button = useRef<HTMLButtonElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const read = () => {
      try {
        setSource(printSource(engine));
      } catch {
        setSource("unreadable");
      }
    };
    // The window opens before a big sheet is read.
    let timer = setTimeout(read);
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(read, SETTLE_MS);
    };
    const stop = [engine.onValuesChange?.(later), engine.onChange(later)];
    return () => {
      clearTimeout(timer);
      for (const each of stop) each?.();
    };
  }, [engine]);
  const [source, job, failed] = useMemo(() => {
    if (!read) return [];
    try {
      if (read !== "unreadable") return [read, printJob(read, options)];
    } catch {
      // Said below; the spreadsheet itself stays as it is.
    }
    return [undefined, undefined, true];
  }, [read, options]);
  const typed = readPercent(percent);
  const total = job?.plan.pages.length ?? 0;
  const marginError = job?.plan.marginError;
  const invalidScale = options.scale === "custom" && typed === undefined;
  const tooMany = total > MOST_PAGES;
  const busy = printing !== undefined && !ready;
  const change = (next: Partial<PrintOptions>) => {
    // What was made ready no longer matches.
    setPrinting(undefined);
    onOptions({ ...options, ...next });
  };
  const print = () => {
    if (!job || busy || invalidScale || marginError) return;
    if (printing === job && ready) {
      window.print();
      return;
    }
    setReady(false);
    setMade(0);
    setRound((count) => count + 1);
    setPrinting(job);
  };
  const what: (readonly [PrintOptions["what"], string])[] = [
    ["sheet", source ? `This sheet (${source.active.name})` : "This sheet"],
    ...(source && source.sheets.length > 1
      ? [["workbook", `Whole spreadsheet (${source.sheets.length} sheets)`] as const]
      : []),
    ...(source?.selection
      ? [["selection", `Selected cells (${source.selection.label})`] as const]
      : []),
  ];
  const status = failed
    ? ""
    : !job
      ? "Preparing the preview…"
      : busy
        ? `Preparing page ${made} of ${total}…`
        : marginError
          ? "Check margins"
          : total === 0
            ? "Nothing to print"
            : total === 1
              ? "1 page"
              : `${total.toLocaleString()} pages`;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="sht-print-dialog"
        showCloseButton={false}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (CAN_PRINT ? button.current : close.current)?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine.focus?.();
        }}
      >
        <header className="sht-print-bar">
          <DialogTitle>Print</DialogTitle>
          <p role="status">{status}</p>
          <div className="sht-print-buttons">
            {busy ? (
              <Button variant="outline" onClick={() => setPrinting(undefined)}>
                Stop
              </Button>
            ) : (
              <DialogClose asChild>
                <Button ref={close} variant="outline">
                  Cancel
                </Button>
              </DialogClose>
            )}
            <Button
              // The keyboard stays on it while the pages are made ready.
              disabled={!CAN_PRINT || failed || invalidScale || tooMany || (job && total === 0)}
              aria-disabled={!job || busy || undefined}
              ref={button}
              aria-describedby={hint}
              onClick={print}
            >
              <Printer aria-hidden="true" />
              Print
            </Button>
          </div>
        </header>
        <div className="sht-print-layout">
          {job && total > 0 && !tooMany ? (
            <Preview job={job} words={words} />
          ) : (
            <div className="sht-print-preview" data-empty="">
              {failed ? (
                <p role="alert">
                  Couldn't prepare this spreadsheet for printing. Close this and try again.
                </p>
              ) : marginError ? (
                <p>Change the margins to see the preview.</p>
              ) : tooMany ? (
                <p>
                  {total.toLocaleString()} pages is more than can be printed at once. Select fewer
                  cells, or choose a smaller scale.
                </p>
              ) : (
                job && <p>There is nothing on this sheet to print yet.</p>
              )}
            </div>
          )}
          <form className="sht-print-settings" onSubmit={(event) => event.preventDefault()}>
            <DialogDescription id={hint}>
              {CAN_PRINT
                ? "To get a PDF, press Print and choose “Save as PDF” as the printer."
                : "The app can't print. Open this spreadsheet in your browser to print it or save it as a PDF."}
            </DialogDescription>
            {total > MANY_PAGES && !tooMany && (
              <p className="sht-print-note">
                This is a long print, and takes a while to prepare. Selecting fewer cells or fitting
                the sheet to the page width makes it shorter.
              </p>
            )}
            <Choice
              label="What to print"
              value={what.some(([name]) => name === options.what) ? options.what : "sheet"}
              choices={what}
              onChange={(value) => change({ what: value })}
            />
            <Choice
              label="Paper size"
              value={options.paper}
              choices={papers}
              onChange={(paper) => change({ paper })}
            />
            <fieldset className="sht-print-group sht-print-turn">
              <legend>Orientation</legend>
              {[false, true].map((landscape) => (
                <label key={String(landscape)}>
                  <input
                    type="radio"
                    name="sht-print-turn"
                    checked={options.landscape === landscape}
                    onChange={() => change({ landscape })}
                  />
                  {landscape ? "Landscape" : "Portrait"}
                </label>
              ))}
            </fieldset>
            <Choice
              label="Scale"
              value={options.scale}
              choices={[
                ["normal", "Normal (100%)"],
                ["width", "Fit to page width"],
                ["page", "Fit to one page"],
                ["custom", "Percentage"],
              ]}
              onChange={(scale) => change({ scale })}
            />
            {options.scale === "custom" && (
              <div className="sht-print-field">
                <label htmlFor={`${hint}-percent`}>Percentage of normal size</label>
                <input
                  id={`${hint}-percent`}
                  inputMode="numeric"
                  value={percent}
                  aria-invalid={typed === undefined}
                  aria-describedby={typed === undefined ? `${hint}-range` : undefined}
                  onChange={(event) => {
                    setPercent(event.target.value);
                    const next = readPercent(event.target.value);
                    if (next !== undefined) change({ percent: next });
                    else setPrinting(undefined);
                  }}
                />
                {typed === undefined && (
                  <p id={`${hint}-range`} role="alert">
                    Enter a number from {MIN_SCALE} to {MAX_SCALE}.
                  </p>
                )}
              </div>
            )}
            <Choice
              label="Margins"
              value={options.margins}
              choices={[...margins, ["custom", "Custom"]]}
              onChange={(value) => change({ margins: value })}
            />
            {options.margins === "custom" && (
              <fieldset className="sht-print-margins">
                <legend>Custom margins</legend>
                {(Object.keys(SIDES) as MarginSide[]).map((side) => {
                  const value = options.customMargins[side];
                  const horizontal = side === "left" || side === "right";
                  const invalid =
                    !Number.isFinite(readMargin(value)) ||
                    (horizontal ? job?.plan.tooNarrow : job?.plan.tooShort);
                  const id = `${hint}-${side}`;
                  return (
                    <div className="sht-print-field" key={side}>
                      <label htmlFor={id}>{SIDES[side]} (mm)</label>
                      <input
                        id={id}
                        inputMode="decimal"
                        value={value}
                        aria-invalid={invalid}
                        aria-describedby={`${hint}-margins`}
                        onChange={(event) =>
                          change({
                            customMargins: { ...options.customMargins, [side]: event.target.value },
                          })
                        }
                      />
                    </div>
                  );
                })}
                {marginError ? (
                  <p role="alert" id={`${hint}-margins`}>
                    {marginError}
                  </p>
                ) : (
                  <p id={`${hint}-margins`}>
                    Names, dates and page numbers need at least 11 mm at the top or bottom. Sheets
                    leaves this space for you.
                  </p>
                )}
              </fieldset>
            )}
            <Group legend="Cells">
              {CHECKS.map(([name, label]) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={options[name]}
                    onChange={(event) => change({ [name]: event.target.checked })}
                  />
                  {label}
                </label>
              ))}
              {options.repeatFrozen && job?.plan.tooBigToRepeat && (
                <p className="sht-print-note">
                  The frozen cells take up over half a page, so they print only once.
                </p>
              )}
            </Group>
            <Group legend="On every page">
              {LINES.map(([name, label]) => (
                <label key={name}>
                  <input
                    type="checkbox"
                    checked={options[name]}
                    onChange={(event) => change({ [name]: event.target.checked })}
                  />
                  {label}
                </label>
              ))}
            </Group>
          </form>
        </div>
        {printing && (
          <PrintPages
            key={round}
            job={printing}
            words={words}
            onStep={setMade}
            onReady={() => {
              setReady(true);
              window.print();
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}
