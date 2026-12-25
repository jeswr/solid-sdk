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
import { useCallback, useId, useMemo, useState, useSyncExternalStore } from "react";
import type { Doc } from "yjs";
import {
  MAX_MARGIN_TEXT,
  type NumberPlace,
  type PageSetup,
  pageMap,
  pageSetup,
  pageSetupCss,
  readPageSetup,
} from "../lib/editor/page-setup";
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
export function PageSetupStyle({ doc }: { doc: Doc }) {
  const css = pageSetupCss(usePageSetup(doc));
  return css ? <style>{css}</style> : null;
}

export function PageSetupDialog({
  doc,
  save,
  close,
  done,
}: {
  doc: Doc;
  save: (next: PageSetup, before: PageSetup) => void;
  close: () => void;
  /** Hands the keyboard back once the dialog has gone. */
  done: () => void;
}) {
  const id = useId();
  const [before] = useState(() => readPageSetup(doc));
  const [draft, setDraft] = useState({ header: "", footer: "", ...before });
  const shown = pageSetup(draft);
  const number = shown.total ? "1 of 3" : "1";
  const numberAt = (place: NumberPlace) => shown.numbers === place && number;
  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          done();
        }}
      >
        <DialogTitle>Page setup</DialogTitle>
        <DialogDescription>
          Printed on every page, for everyone who has this document.
        </DialogDescription>
        <form
          className="docs-form docs-page-setup"
          onSubmit={(event) => {
            event.preventDefault();
            save(draft, before);
            close();
          }}
        >
          <div className="docs-page-setup-sheet" aria-hidden="true">
            <p>
              <span>{shown.header}</span>
              <span>{numberAt("top-right")}</span>
            </p>
            <i />
            <i />
            <i />
            <p>
              <span>{shown.footer}</span>
              <span>{numberAt("bottom-center")}</span>
              <span>{numberAt("bottom-right")}</span>
            </p>
          </div>
          <label htmlFor={`${id}-header`}>Header</label>
          <Input
            dir="auto"
            id={`${id}-header`}
            maxLength={MAX_MARGIN_TEXT}
            value={draft.header}
            onChange={(event) => setDraft({ ...draft, header: event.target.value })}
          />
          <label htmlFor={`${id}-footer`}>Footer</label>
          <Input
            dir="auto"
            id={`${id}-footer`}
            maxLength={MAX_MARGIN_TEXT}
            value={draft.footer}
            onChange={(event) => setDraft({ ...draft, footer: event.target.value })}
          />
          <div className="docs-page-setup-numbers">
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
          <DialogFooter>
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
