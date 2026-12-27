// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
  Input,
} from "@jeswr/suite-ui";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import type { Doc } from "yjs";
import { trackKeyboard } from "@/shell/phone/keyboard";
import {
  MAX_MARGIN_MM,
  MAX_MARGIN_TEXT,
  type NumberPlace,
  type PageSetup,
  pageMap,
  pageSetup,
  pageSetupCss,
  readPageSetup,
} from "../lib/editor/page-setup";
import {
  formatLength,
  leavesRoom,
  MARGIN_PRESETS,
  type MarginPreset,
  type Margins,
  marginPreset,
  PAPERS,
  type PaperSettings,
  paperSettings,
  paperSize,
  parseLength,
  region,
  SIDES,
  type Side,
  sheetOf,
  type Unit,
  unitFor,
} from "../lib/editor/paper";
import { DocsSelect } from "./docs-select";

const PLACES = [
  { value: "off", label: "Off" },
  { value: "bottom-center", label: "Bottom centre" },
  { value: "bottom-right", label: "Bottom right" },
  { value: "top-right", label: "Top right" },
] as const satisfies readonly { value: NumberPlace | "off"; label: string }[];

/** The document's page setup, as anyone writing in it changes it. */
export function usePageSetup(doc: Doc): PageSetup {
  const subscribe = useCallback(
    (changed: () => void) => {
      const map = pageMap(doc);
      map.observe(changed);
      return () => map.unobserve(changed);
    },
    [doc],
  );
  const drawn = useSyncExternalStore(
    subscribe,
    () => JSON.stringify(readPageSetup(doc)),
    () => "{}",
  );
  return useMemo(() => JSON.parse(drawn) as PageSetup, [drawn]);
}

/** Printing from the browser's own menu shows the margins too. */
export function PageSetupStyle({ setup }: { setup: PageSetup }) {
  const css = pageSetupCss(setup);
  return css ? <style>{css}</style> : null;
}

const size = (paper: string, unit: Unit) => {
  const { width, height } = paperSize(paper) ?? PAPERS.a4;
  return `${formatLength(width, unit)} × ${formatLength(height, unit)} ${unit.label}`;
};
const OWN = "own";

interface MarginError {
  sides: Side[];
  message: string;
}

function marginError(
  settings: PaperSettings,
  typed: Partial<Record<Side, string>>,
  unit: Unit,
): MarginError | undefined {
  const invalid = SIDES.filter(
    (side) => typed[side] !== undefined && parseLength(typed[side], unit) === undefined,
  );
  if (invalid.length)
    return {
      sides: invalid,
      message: `Type each margin as a number, such as ${formatLength(20, unit)}.`,
    };
  if (!leavesRoom(settings)) {
    const fitted = sheetOf(settings);
    const adjusted = SIDES.filter((side) => fitted[`margin${side}`] !== settings[`margin${side}`]);
    const changed = adjusted.filter((side) => typed[side] !== undefined);
    return {
      sides: changed.length ? changed : adjusted,
      message: "These margins leave no room for the text. Make them smaller.",
    };
  }
  const large = SIDES.filter((side) => settings[`margin${side}`] > MAX_MARGIN_MM);
  if (large.length)
    return {
      sides: large,
      message: `Use a margin of ${formatLength(MAX_MARGIN_MM, unit)} ${unit.label} or less.`,
    };
}

/** The paper, which way round it is, and its margins. */
function PaperFields({
  settings,
  change,
  typed,
  setTyped,
  error,
  unit,
}: {
  settings: PaperSettings;
  change: (next: Partial<PaperSettings>) => void;
  /** What is in the fields for margins of one's own, once somebody types in them. */
  typed: Partial<Record<Side, string>>;
  setTyped: (next: Partial<Record<Side, string>>) => void;
  error: MarginError | undefined;
  unit: Unit;
}) {
  const id = useId();
  const [own, setOwn] = useState(() => !marginPreset(settings));
  const preset = own || error ? undefined : marginPreset(settings);
  const margins = Object.entries(MARGIN_PRESETS).map(([value, { label, margins }]) => ({
    value,
    label: `${label} (${formatLength(margins.marginLeft, unit)} ${unit.label}${
      margins.marginLeft === margins.marginTop ? "" : " at the sides"
    })`,
  }));
  const papers = Object.entries(PAPERS).map(([value, { label }]) => ({
    value,
    label: `${label} (${size(value, unit)})`,
  }));
  if (!Object.hasOwn(PAPERS, settings.paper))
    papers.push({ value: settings.paper, label: `Own size (${size(settings.paper, unit)})` });
  return (
    <>
      <div className="docs-page-setup-row">
        <span aria-hidden="true">Paper size</span>
        <DocsSelect
          label="Paper size"
          value={settings.paper}
          options={papers}
          change={(paper) => change({ paper })}
        />
      </div>
      <fieldset className="docs-page-setup-row">
        <legend>Orientation</legend>
        <span aria-hidden="true">Orientation</span>
        <div className="docs-page-setup-turn">
          {(["Portrait", "Landscape"] as const).map((label) => (
            <label key={label}>
              <input
                type="radio"
                name={`${id}-turn`}
                checked={!!settings.landscape === (label === "Landscape")}
                onChange={() =>
                  change({ landscape: label === "Landscape" ? true : undefined } as PaperSettings)
                }
              />
              <i data-turn={label} aria-hidden="true" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="docs-page-setup-row">
        <span aria-hidden="true">Margins</span>
        <DocsSelect
          label="Margins"
          value={preset ?? OWN}
          options={[...margins, { value: OWN, label: "Your own" }]}
          change={(value) => {
            setOwn(value === OWN);
            setTyped({});
            if (value !== OWN) change(MARGIN_PRESETS[value as MarginPreset].margins);
          }}
        />
      </div>
      {!preset && (
        <div className="docs-page-setup-margins">
          {SIDES.map((side) => (
            <div key={side}>
              <label htmlFor={`${id}-${side}`}>
                {side} ({unit.label})
              </label>
              <Input
                id={`${id}-${side}`}
                inputMode="decimal"
                autoComplete="off"
                aria-invalid={!!error?.sides.includes(side)}
                aria-describedby={error?.sides.includes(side) ? `${id}-error` : undefined}
                value={typed[side] ?? formatLength(settings[`margin${side}`], unit)}
                onChange={(event) => {
                  setTyped({ ...typed, [side]: event.target.value });
                  const length = parseLength(event.target.value, unit);
                  if (length !== undefined)
                    change({ [`margin${side}`]: length } as Partial<Margins>);
                }}
              />
            </div>
          ))}
        </div>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="docs-page-setup-error">
          {error.message}
        </p>
      )}
    </>
  );
}

export function PageSetupDialog({
  doc,
  initial,
  save,
  close,
  done,
}: {
  doc: Doc;
  initial?: PageSetup;
  save: (next: PageSetup, before: PageSetup) => void;
  close: () => void;
  /** Hands the keyboard back once the dialog has gone. */
  done: () => void;
}) {
  const id = useId();
  // The native shell already tracks this. In a touch browser, page setup
  // uses the same inset to leave room for both the field and the buttons.
  useLayoutEffect(() => {
    if (
      process.env.NEXT_PUBLIC_SUITE_TARGET !== "native" &&
      window.matchMedia?.("(pointer: coarse)").matches
    )
      return trackKeyboard();
  }, []);
  // The portal mounts after layout effects. Watch the actual scrolling panel
  // so a keyboard arriving later keeps the field above the buttons.
  const panel = useCallback((body: HTMLDivElement | null) => {
    if (!body || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => {
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && body.contains(field))
        field.scrollIntoView?.({ block: "nearest", inline: "nearest" });
    });
    watch.observe(body);
    return () => watch.disconnect();
  }, []);
  const [before] = useState(() => initial ?? readPageSetup(doc));
  const [draft, setDraft] = useState<PageSetup>({ header: "", footer: "", ...before });
  const [typed, setTyped] = useState<Partial<Record<Side, string>>>({});
  const [unit] = useState(() => unitFor(region()));
  const settings = paperSettings(draft);
  const error = marginError(settings, typed, unit);
  const shown = pageSetup(draft);
  const sheet = sheetOf(shown);
  const number = shown.total ? "1 of 3" : "1";
  const numberAt = (place: NumberPlace) => shown.numbers === place && number;
  const part = (length: number) => `${(length / sheet.width) * 100}cqw`;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className="docs-page-setup-dialog"
        dir="auto"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          done();
        }}
      >
        <DialogTitle>Page setup</DialogTitle>
        <DialogDescription>
          These settings apply to the whole document for everyone.
        </DialogDescription>
        <form
          className="docs-page-setup"
          onSubmit={(event) => {
            event.preventDefault();
            if (error) {
              event.currentTarget
                .querySelector<HTMLInputElement>('input[aria-invalid="true"]')
                ?.focus();
              return;
            }
            save(draft, before);
            close();
          }}
        >
          <div className="docs-page-setup-body" ref={panel}>
            <div className="docs-page-setup-preview" aria-hidden="true">
              <div
                style={{
                  aspectRatio: `${sheet.width} / ${sheet.height}`,
                  ...(sheet.width > sheet.height
                    ? { width: "var(--docs-page-preview)" }
                    : { height: "var(--docs-page-preview)" }),
                }}
              >
                <div
                  className="docs-page-setup-sheet"
                  dir="ltr"
                  style={{
                    gridTemplateRows: `${part(sheet.marginTop)} minmax(0, 1fr) ${part(sheet.marginBottom)}`,
                    paddingInline: `${part(sheet.marginLeft)} ${part(sheet.marginRight)}`,
                  }}
                >
                  <p>
                    <span dir="auto">{shown.header}</span>
                    <span>{numberAt("top-right")}</span>
                  </p>
                  <div />
                  <p>
                    <span dir="auto">{shown.footer}</span>
                    <span>{numberAt("bottom-center")}</span>
                    <span>{numberAt("bottom-right")}</span>
                  </p>
                </div>
              </div>
            </div>
            <div className="docs-form docs-page-setup-fields">
              <PaperFields
                settings={settings}
                // What a document from before there was a choice prints with is kept beside the change.
                change={(next) => setDraft({ ...draft, ...settings, ...next } as PageSetup)}
                typed={typed}
                setTyped={setTyped}
                error={error}
                unit={unit}
              />
              <label htmlFor={`${id}-header`}>Header</label>
              <Input
                id={`${id}-header`}
                dir="auto"
                maxLength={MAX_MARGIN_TEXT}
                value={draft.header}
                onChange={(event) => setDraft({ ...draft, header: event.target.value })}
              />
              <label htmlFor={`${id}-footer`}>Footer</label>
              <Input
                id={`${id}-footer`}
                dir="auto"
                maxLength={MAX_MARGIN_TEXT}
                value={draft.footer}
                onChange={(event) => setDraft({ ...draft, footer: event.target.value })}
              />
              <div className="docs-page-setup-row">
                <span aria-hidden="true">Page numbers</span>
                <DocsSelect
                  label="Page numbers"
                  value={draft.numbers ?? "off"}
                  options={PLACES}
                  change={(value) => {
                    const { numbers: _, ...rest } = draft;
                    setDraft(value === "off" ? rest : { ...rest, numbers: value as NumberPlace });
                  }}
                />
              </div>
              {draft.numbers && (
                <label className="docs-checkbox">
                  <input
                    type="checkbox"
                    checked={draft.total ?? false}
                    onChange={(event) => {
                      const { total: _, ...rest } = draft;
                      setDraft(event.target.checked ? { ...rest, total: true } : rest);
                    }}
                  />
                  Show how many pages there are
                </label>
              )}
            </div>
          </div>
          <DialogFooter data-form-actions="">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button type="submit">Save</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
