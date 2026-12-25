// AUTHORED-BY GPT-6.3 Astra
"use client";

import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@jeswr/suite-ui";
import { ExternalLink } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PodSession } from "@/lib/session/pod-session";
import { openForms } from "../../forms/lib/data/open-store";
import { formHref } from "../../forms/lib/form-url";
import { formFile } from "../lib/answer-source";
import type { SheetEngine } from "../lib/contract";
import {
  type AnswerPreview,
  FormAnswersError,
  matchingAnswers,
  readFormAnswers,
} from "../lib/form-answers";

interface Props {
  session: PodSession;
  engine: SheetEngine;
  blocked: boolean;
  initialFile: string | undefined;
  close(): void;
}

type Reading =
  | { status: "reading"; progress: string }
  | { status: "failed"; message: string }
  | { status: "choosing"; choices: { file: string; label: string }[]; skipped: number }
  | { status: "ready"; preview: AnswerPreview; match: string | undefined };

const starting: Reading = { status: "reading", progress: "Opening Forms…" };

function match(engine: SheetEngine, preview: AnswerPreview) {
  return matchingAnswers(engine.peek?.() ?? engine.snapshot(), preview);
}

/** Opening and refreshing both preview the form before moving any answers into a workbook. */
export function FormAnswersDialog({ session, engine, blocked, initialFile, close }: Props) {
  const [request, setRequest] = useState({ file: initialFile });
  const [reading, setReading] = useState<Reading>(starting);
  const [problem, setProblem] = useState<string>();
  const picker = useRef<HTMLSelectElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const message = useRef<HTMLParagraphElement>(null);
  const waiting = useRef(true);
  useEffect(() => {
    if (reading.status === "reading") {
      if (waiting.current) message.current?.focus();
      return;
    }
    // Keep the keyboard on the current step unless the person has already
    // moved to Cancel or Choose another form during a slow read.
    if (waiting.current) (picker.current ?? summary.current ?? message.current)?.focus();
    waiting.current = false;
  }, [reading.status]);
  function choose(next?: string) {
    waiting.current = true;
    setProblem(undefined);
    setReading(starting);
    setRequest({ file: next });
  }
  useEffect(() => {
    const { file } = request;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const { store } = await openForms(session);
      signal.throwIfAborted();
      if (!file) {
        const { forms, skipped } = await store.list();
        signal.throwIfAborted();
        const choices = forms.flatMap(({ url, model }) => {
          const name = url.slice(store.formsFolder.length);
          if (model.deleted || !formFile(name) || store.formsFolder + name !== url) return [];
          return [{ file: name, label: model.label?.trim() || "Untitled form" }];
        });
        const labels = new Set<string>();
        const duplicates = new Set<string>();
        for (const { label } of choices) {
          if (labels.has(label)) duplicates.add(label);
          labels.add(label);
        }
        for (const choice of choices) {
          if (duplicates.has(choice.label)) choice.label += ` (${choice.file})`;
        }
        choices.sort((a, b) => a.label.localeCompare(b.label));
        setReading({ status: "choosing", choices, skipped: skipped.length });
        return;
      }
      const preview = await readFormAnswers(store, file, signal, (page, pages) => {
        setReading({ status: "reading", progress: `Reading page ${page} of ${pages}…` });
      });
      signal.throwIfAborted();
      setReading({ status: "ready", preview, match: match(engine, preview) });
    }
    void load().catch((error: unknown) => {
      if (signal.aborted) return;
      setReading({
        status: "failed",
        message:
          error instanceof FormAnswersError
            ? error.message
            : "Couldn’t read from Forms. Check your access and connection.",
      });
    });
    return () => controller.abort();
  }, [session, engine, request]);

  function confirm() {
    if (blocked || reading.status !== "ready" || !reading.preview.count) return;
    try {
      engine.commitEdit?.();
      const id = match(engine, reading.preview);
      if (id) {
        engine.selectCell?.({ sheetId: id, cell: "A1", deleted: false });
      } else if (reading.match) {
        // The previous promise was only to show an existing tab.
        setReading({ ...reading, match: undefined });
        setProblem("The sheet has changed. You can add a new sheet with these answers.");
        return;
      } else {
        const result = engine.importSheets?.(reading.preview.snapshot);
        if (!result || result.status === "blocked") {
          if (result?.reason === "too-many-cells" || result?.reason === "too-many-sheets") {
            setProblem("There isn’t room for these answers. Try a new spreadsheet.");
          } else {
            setProblem("You can’t add a sheet right now. Check you have permission to edit.");
          }
          return;
        }
      }
      close();
    } catch {
      setProblem("Couldn’t open the sheet. Check your spreadsheet and try again.");
    }
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (picker.current ?? summary.current ?? message.current)?.focus();
        }}
        onFocusCapture={(event) => {
          if (reading.status === "reading" && event.target instanceof HTMLButtonElement)
            waiting.current = false;
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          engine.focus?.();
        }}
      >
        <DialogHeader>
          <DialogTitle>{initialFile ? "Refresh form answers" : "Form answers"}</DialogTitle>
          <DialogDescription>
            Bring answers from your forms into this spreadsheet.
          </DialogDescription>
        </DialogHeader>
        <div className="sht-data-options sht-form-answers">
          {reading.status === "reading" && (
            <p ref={message} tabIndex={-1} role="status">
              {reading.progress}
            </p>
          )}
          {reading.status === "failed" && (
            <p ref={message} tabIndex={-1} role="alert">
              {reading.message}
            </p>
          )}
          {reading.status === "choosing" && (
            <>
              {reading.choices.length ? (
                <label>
                  Choose a form
                  <select ref={picker} value="" onChange={(event) => choose(event.target.value)}>
                    <option value="" disabled>
                      Select a form
                    </option>
                    {reading.choices.map(({ file, label }) => (
                      <option key={file} value={file}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <p ref={message} tabIndex={-1} role="status">
                  There are no forms to choose from.
                </p>
              )}
              {reading.skipped > 0 && <p role="status">Some forms couldn’t be opened.</p>}
            </>
          )}
          {reading.status === "ready" && (
            <>
              <div ref={summary} tabIndex={-1} className="sht-form-summary" role="status">
                <strong dir="auto">{reading.preview.label}</strong>
                <span>
                  {reading.preview.count === 0 && !reading.preview.skipped
                    ? "There are no answers yet. Try again when someone sends an answer."
                    : reading.preview.count === 1
                      ? "1 answer"
                      : `${reading.preview.count} answers`}
                </span>
              </div>
              <Button asChild variant="link" className="sht-review-form">
                <a
                  href={`${formHref(reading.preview.file, "")}&view=answers`}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label="Review answers in Forms (opens in a new tab)"
                >
                  Review answers in Forms
                  <ExternalLink aria-hidden="true" />
                </a>
              </Button>
              {reading.preview.skipped > 0 && (
                <p role="alert">
                  {reading.preview.skipped === 1
                    ? "One answer couldn’t be read."
                    : `${reading.preview.skipped} answers couldn’t be read.`}{" "}
                  Only readable answers are included.
                </p>
              )}
              {reading.preview.unmarked && (
                <p role="status">The marking guide couldn’t be read. Marks are left out.</p>
              )}
              {reading.preview.count > 0 &&
                (reading.match ? (
                  <p>This sheet is up to date.</p>
                ) : (
                  <>
                    <p>
                      Add a new sheet with answers from all pages. Your existing sheets stay as they
                      are.
                    </p>
                    <p>Anyone who can open this spreadsheet can read the answers you add.</p>
                  </>
                ))}
            </>
          )}
          {blocked ? (
            <p role="alert">You need to be online and able to edit this spreadsheet.</p>
          ) : (
            problem && <p role="alert">{problem}</p>
          )}
        </div>
        <DialogFooter>
          {request.file && (
            <Button variant="ghost" onClick={() => choose()}>
              Choose another form
            </Button>
          )}
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          {reading.status === "failed" && (
            <Button onClick={() => choose(request.file)}>Try again</Button>
          )}
          {reading.status === "ready" && reading.preview.count > 0 && (
            <Button disabled={blocked} onClick={confirm}>
              {reading.match ? "Show sheet" : "Add sheet"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
