// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  IconButton,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { ArrowDown, ChevronRight, Redo2, Undo2, X } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { type Answer, sentText } from "../lib/answers";
import { ReviewConflict, ReviewError } from "../lib/data/reviews";
import type { StoredForm } from "../lib/data/store";
import type { Marked } from "../lib/quiz";
import { disputed, type Entries, type MarkInput, planMarks, recorded } from "../state/marking";
import { useLibrary } from "./forms-context";
import { RightList } from "./marks";

function GiveMarks({
  input: { question, automatic, value, invalid },
  contested,
  pending,
  busy,
  edit,
}: {
  input: MarkInput;
  contested: boolean;
  pending: boolean;
  busy: boolean;
  edit: (value: string) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const choosing = useRef(contested);
  useEffect(() => {
    if (choosing.current && !contested) input.current?.focus();
    choosing.current = contested;
  }, [contested]);
  const { field, of, award } = question;
  const label = field.label ?? "Question";
  const oldScale = award && award.of !== of;
  const empty = field.manual ? "To mark" : "Automatic";
  return (
    <fieldset className="fm-award" data-disputed={contested || undefined} aria-label={label}>
      {!field.manual && (
        <p className="fm-muted">
          Automatic mark: {automatic.got} of {of}. Right answer: <RightList field={field} />
        </p>
      )}
      {oldScale && (
        <p className="fm-muted">
          The marks for this question changed. Previously {award.got} of {award.of}.
        </p>
      )}
      {contested ? (
        <fieldset className="fm-field">
          <legend>Choose which mark to keep</legend>
          <div className="fm-actions">
            <Button variant="outline" onClick={() => edit(value)}>
              Use mine ({value || empty})
            </Button>
            <Button variant="outline" onClick={() => edit(recorded(question))}>
              Use saved ({recorded(question) || empty})
            </Button>
          </div>
        </fieldset>
      ) : (
        <>
          <div className="fm-actions">
            <Label htmlFor={id}>
              Marks<span className="sr-only"> for {label}</span>
            </Label>
            <Input
              ref={input}
              id={id}
              data-unmarked={pending || undefined}
              inputMode="numeric"
              autoComplete="off"
              value={value}
              onChange={(event) => edit(event.target.value)}
              placeholder={field.manual ? "" : String(automatic.got)}
              disabled={busy}
              aria-invalid={invalid}
              aria-describedby={invalid ? `${id}-error` : `${id}-scale`}
            />
            <span id={`${id}-scale`}>of {of}</span>
            {!value && !(oldScale && !field.manual) ? (
              <Button size="sm" variant="outline" disabled={busy} onClick={() => edit(String(of))}>
                Full marks
              </Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit("")}>
                {field.manual ? "Clear mark" : "Use automatic mark"}
              </Button>
            )}
          </div>
          {invalid && (
            <p role="alert" className="fm-problem" id={`${id}-error`}>
              Enter a whole number from 0 to {of}.
            </p>
          )}
        </>
      )}
    </fieldset>
  );
}

interface Step {
  entries: Entries;
  conflicts: ReadonlySet<string>;
}
const blank = (): Step => ({ entries: new Map(), conflicts: new Set() });

export interface Selection {
  entry: StoredForm;
  answer: Answer;
  position: number;
}

/** Keep one answer in view until the author moves on. Neither polling nor
 * another arrival can move their entries onto a different response. */
export function ReviewDialog({
  selection: { entry, answer, position },
  children,
  close,
  saved,
  next,
}: {
  selection: Selection;
  children: (control: (marked: Marked) => ReactNode) => ReactNode;
  close: () => void;
  saved: (answer: Answer) => void;
  next?: () => void;
}) {
  const { store } = useLibrary();
  const { model } = entry;
  const title = useRef<HTMLHeadingElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const last = useRef<HTMLInputElement | null>(null);
  const [base, setBase] = useState(answer);
  const [current, setCurrent] = useState(blank);
  const [past, setPast] = useState<Step[]>([]);
  const [future, setFuture] = useState<Step[]>([]);
  const [status, setStatus] = useState<"ready" | "saving" | "saved">("ready");
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const plan = planMarks(model, base, current.entries);
  const {
    changes,
    invalid,
    result: { got, of, pending },
  } = plan;
  const busy = status === "saving";
  const dirty = invalid || changes.size > 0;
  const remaining = new Set(
    plan.result.questions.filter((one) => one.pending).map((one) => one.field.path),
  );
  const jump = () => {
    const all = Array.from(
      body.current?.querySelectorAll<HTMLInputElement>(".fm-award input") ?? [],
    );
    const at = last.current ? all.indexOf(last.current) + 1 : 0;
    const next = [...all.slice(at), ...all.slice(0, at)].find((input) => input.dataset.unmarked);
    next?.focus({ preventScroll: true });
    next?.closest(".fm-one > div")?.scrollIntoView({ block: "nearest" });
    next?.scrollIntoView({ block: "nearest" });
  };
  const canSave = !busy && !invalid && changes.size > 0 && !current.conflicts.size;
  useEffect(() => (dirty ? warnBeforeLeaving() : undefined), [dirty]);
  useEffect(() => {
    if (status === "saved" || error) action.current?.focus();
  }, [status, error]);
  useEffect(() => {
    if (!current.conflicts.size) return;
    body.current?.querySelector<HTMLButtonElement>("[data-disputed] button")?.focus();
  }, [current.conflicts]);
  const requestClose = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else close();
  };
  function show(step: Step) {
    setStatus("ready");
    setError("");
    setCurrent(step);
  }
  function change(path: string, value: string) {
    const entries = new Map(current.entries);
    entries.set(path, value);
    const conflicts = new Set(current.conflicts);
    conflicts.delete(path);
    setPast([...past, current].slice(-100));
    setFuture([]);
    show({ entries, conflicts });
  }
  const undo = () => {
    const before = past.at(-1);
    if (!before || busy) return;
    setPast(past.slice(0, -1));
    setFuture([...future, current]);
    show(before);
  };
  const redo = () => {
    const after = future.at(-1);
    if (!after || busy) return;
    setFuture(future.slice(0, -1));
    setPast([...past, current]);
    show(after);
  };
  async function save() {
    if (!canSave) return;
    setStatus("saving");
    setError("");
    try {
      const latest = await store.saveMarks(entry, base, changes);
      setBase(latest);
      setCurrent(blank());
      setPast([{ entries: plan.undo, conflicts: new Set() }]);
      setFuture([]);
      setStatus("saved");
      saved(latest);
    } catch (cause) {
      setStatus("ready");
      if (cause instanceof ReviewConflict) {
        setBase(cause.latest);
        saved(cause.latest);
        const entries = new Map([...current.entries].filter(([path]) => changes.has(path)));
        setCurrent({ entries, conflicts: disputed(plan, model, cause.latest) });
        setPast([]);
        setFuture([]);
      } else
        setError(
          cause instanceof ReviewError
            ? cause.message
            : "Couldn't save these marks. Your changes are still here. Check your connection and try again.",
        );
    }
  }

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && requestClose()}>
        <DialogContent
          className="fm-review"
          showCloseButton={false}
          aria-busy={busy}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            title.current?.focus();
          }}
          onKeyDown={(event) => {
            if (!event.ctrlKey && !event.metaKey) return;
            if (event.key === "Enter") {
              event.preventDefault();
              void save();
            }
            if (event.key.toLowerCase() === "z" && !event.altKey) {
              event.preventDefault();
              if (event.shiftKey) redo();
              else undo();
            }
          }}
        >
          <DialogHeader>
            <div className="fm-toolbar">
              <DialogTitle tabIndex={-1} ref={title}>
                Mark answer {position}
              </DialogTitle>
              <div className="fm-actions">
                <IconButton
                  variant="ghost"
                  label="Undo"
                  disabled={busy || !past.length}
                  onClick={undo}
                >
                  <Undo2 />
                </IconButton>
                <IconButton
                  variant="ghost"
                  label="Redo"
                  disabled={busy || !future.length}
                  onClick={redo}
                >
                  <Redo2 />
                </IconButton>
                <IconButton variant="ghost" label="Close" disabled={busy} onClick={requestClose}>
                  <X />
                </IconButton>
              </div>
            </div>
            <DialogDescription>
              Only you see the marks you give here. Leave a box blank to keep the automatic mark or
              come back later.
            </DialogDescription>
          </DialogHeader>
          <div
            ref={body}
            className="fm-review-body fm-stack"
            onFocusCapture={(event) => {
              if (event.target instanceof HTMLInputElement) last.current = event.target;
            }}
          >
            <p className="fm-muted">Arrived {sentText(answer.sent)}</p>
            {children(({ field: { path } }) => (
              <GiveMarks
                input={plan.inputs.get(path) as MarkInput}
                busy={busy}
                pending={remaining.has(path)}
                contested={current.conflicts.has(path)}
                edit={(value) => change(path, value)}
              />
            ))}
          </div>
          <div className="fm-review-foot">
            {current.conflicts.size > 0 ? (
              <p role="alert" className="fm-problem">
                A different mark was saved elsewhere. Choose which to keep.
              </p>
            ) : (
              error && (
                <p className="fm-problem" role="alert">
                  {error}
                </p>
              )
            )}
            <div className="fm-toolbar">
              <div role="status">
                {pending && !invalid && !current.conflicts.size ? (
                  <Button
                    size="sm"
                    variant="link"
                    className="fm-next-mark"
                    onClick={jump}
                    disabled={busy}
                  >
                    <span className="sr-only">Go to next unmarked question. </span>
                    {pending} left to mark <ArrowDown aria-hidden="true" />
                  </Button>
                ) : (
                  <strong>
                    {invalid
                      ? "Check the marks"
                      : current.conflicts.size
                        ? "Check both marks"
                        : `${got} of ${of} marks`}
                  </strong>
                )}
                {status === "saved" && <p className="fm-muted">Marks saved</p>}
              </div>
              <div className="fm-actions">
                {!dirty && next ? (
                  <Button ref={action} onClick={next}>
                    Next to mark <ChevronRight aria-hidden="true" className="suite-rtl-mirror" />
                  </Button>
                ) : !dirty && status === "saved" ? (
                  <Button ref={action} onClick={close}>
                    Done
                  </Button>
                ) : (
                  <Button ref={action} onClick={() => void save()} disabled={!canSave}>
                    {busy ? "Saving…" : "Save marks"}
                  </Button>
                )}
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      <AlertDialog open={discard} onOpenChange={setDiscard}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard your marks?</AlertDialogTitle>
            <AlertDialogDescription>
              Your changes to this answer haven't been saved.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep marking</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={close}>
              Discard changes
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
