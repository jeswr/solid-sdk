// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import {
  Badge,
  Button,
  IconButton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@jeswr/suite-ui";
import { ChevronLeft, Redo2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AppHeading } from "@/shell/app-frame";
import { warnBeforeLeaving } from "@/shell/lib/leave-warning";
import { reportUnsaved } from "@/shell/lib/unsaved";
import { shortcutKeys } from "../../slides/components/shortcut-keys";
import type { Inputs } from "../lib/answers";
import { type ChosenFiles, newPictureName } from "../lib/files";
import { picturesFolder } from "../lib/form-url";
import type { FormModel } from "../lib/questions";
import { assessment, type Score } from "../lib/quiz";
import { openDraft } from "../state/autosave";
import { AnswerForm } from "./answer-form";
import { AnswersView, type AnswerView } from "./answers-view";
import { Designer } from "./designer";
import { type FormEntry, useForms, useLibrary } from "./forms-context";
import { Marks } from "./marks";
import type { FormPictures } from "./picture-editor";
import { readyPicture } from "./prepare-picture";
import { accessText, isOpen, ShareDialog } from "./share-dialog";

export const formViews = ["questions", "preview", "answers"] as const;
export type FormView = (typeof formViews)[number];

const saveText = {
  saved: "Saved",
  saving: "Saving…",
  failed: "Not saved",
  changed: "Not saved",
} as const;

/** One form: its questions, how it looks, and what people answered. */
export function FormPage({
  entry,
  view,
  answerView,
  go,
}: {
  entry: FormEntry;
  view: FormView;
  answerView: AnswerView;
  go: (view: FormView, answerView?: AnswerView) => void;
}) {
  const { put, session } = useForms();
  const { store, access } = useLibrary();
  const [draft] = useState(() => openDraft(store, entry, put));
  const { model, status, keptPicture, canUndo, canRedo } = useSyncExternalStore(
    draft.subscribe,
    draft.getState,
    draft.getState,
  );
  const [sharing, setSharing] = useState(false);
  const shareButton = useRef<HTMLButtonElement>(null);
  const [trying, setTrying] = useState<Inputs>({});
  const [tryingFiles] = useState<ChosenFiles>(() => new Map());
  const [checked, setChecked] = useState<{ form: FormModel; marks: Score }>();
  const result = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (checked) result.current?.focus();
  }, [checked]);
  const { shape } = model;
  /** Pictures on their way to the storage, which the form doesn't name yet. */
  const adding = useRef(0);
  const pictures = useMemo((): FormPictures | undefined => {
    try {
      picturesFolder(shape);
    } catch {
      return undefined;
    }
    return {
      load: (name) => store.picture({ shape }, name),
      async add(file) {
        adding.current++;
        try {
          const { blob, width, height } = await readyPicture(file);
          await access.pictures(shape);
          const name = newPictureName(blob.type) as string;
          await store.addPicture({ shape }, name, blob);
          return { name, width, height };
        } finally {
          adding.current--;
        }
      },
    };
  }, [store, access, shape]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (draft.unsaved || adding.current) event.preventDefault();
    };
    const hide = () => void draft.flush(true);
    const hidden = () => {
      if (document.visibilityState === "hidden") hide();
    };
    const online = () => void draft.flush();
    window.addEventListener("beforeunload", leave);
    window.addEventListener("pagehide", hide);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("beforeunload", leave);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidden);
      // Leaving the form must not lose the last words typed, or lose them unsaid.
      void draft.leave((unsaved) => reportUnsaved(session, unsaved));
    };
  }, [draft, session]);
  // Leaving for another app sends the last words. When they can't be saved, ask first; Forms itself
  // keeps them while its own pages change.
  useEffect(
    () =>
      warnBeforeLeaving(() => ["failed", "changed"].includes(draft.getState().status), {
        within: "/forms",
      }),
    [draft],
  );
  const title = model.label?.trim() || "Untitled form";
  useEffect(() => {
    document.title = `${title} · Forms · Solid Suite`;
  }, [title]);
  useEffect(() => {
    if (view !== "questions" || sharing) return;
    // One history for the whole form, words being typed included.
    const keys = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.isComposing) return;
      const key = event.key.toLowerCase();
      const redo = (key === "z" && event.shiftKey) || (key === "y" && !event.metaKey);
      if (!redo && key !== "z") return;
      // The header search and open dialogs keep their own.
      const target = event.target instanceof Element ? event.target : null;
      if (target?.matches("input,textarea,[contenteditable]") && !target.closest(".fm-designer"))
        return;
      event.preventDefault();
      if (redo) draft.redo();
      else draft.undo();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  }, [draft, view, sharing]);
  const open = isOpen(entry.access);
  const current = { ...entry, model };
  return (
    <section className="fm-stack">
      <header className="fm-form-head">
        <Link href="/forms" className="fm-back">
          <ChevronLeft className="suite-rtl-mirror" aria-hidden="true" size={16} /> All forms
        </Link>
        <div className="fm-toolbar">
          <div className="fm-form-name">
            <AppHeading>{title}</AppHeading>
            <p className="fm-muted">
              <span role="status">{saveText[status]}</span>
              {" · "}
              {accessText(entry.access, model)}
            </p>
          </div>
          <div className="fm-actions">
            {view === "questions" && (
              <>
                <IconButton
                  variant="ghost"
                  label={`Undo (${shortcutKeys("Ctrl Z")})`}
                  disabled={!canUndo}
                  onClick={() => draft.undo()}
                >
                  <Undo2 className="suite-rtl-mirror" />
                </IconButton>
                <IconButton
                  variant="ghost"
                  label={`Redo (${shortcutKeys("Ctrl Shift Z")})`}
                  disabled={!canRedo}
                  onClick={() => draft.redo()}
                >
                  <Redo2 className="suite-rtl-mirror" />
                </IconButton>
              </>
            )}
            <Button ref={shareButton} onClick={() => setSharing(true)}>
              Share
            </Button>
          </div>
        </div>
      </header>
      {status === "failed" && (
        <div role="alert" className="fm-notice">
          <p>
            {keptPicture
              ? "The picture is still in storage. Save again to finish removing it, or use Undo."
              : "Your last changes aren't saved yet. Keep this page open."}
          </p>
          <Button size="sm" variant="outline" onClick={() => void draft.flush()}>
            Save now
          </Button>
        </div>
      )}
      {status === "saved" && keptPicture && (
        <div role="status" className="fm-notice">
          <p>The file at the picture’s address changed. Forms left it in storage.</p>
        </div>
      )}
      {status === "changed" && (
        <div role="alert" className="fm-notice">
          <p>
            This form was changed in another tab or app while you were editing. Which version do you
            want to keep?
          </p>
          <div className="fm-actions">
            <Button size="sm" onClick={() => void draft.settle("mine")}>
              Keep what's here
            </Button>
            <Button size="sm" variant="outline" onClick={() => void draft.settle("theirs")}>
              Use the other version
            </Button>
          </div>
        </div>
      )}
      <Tabs value={view} onValueChange={(next) => go(next as FormView)}>
        <TabsList aria-label="Form">
          <TabsTrigger value="questions">Questions</TabsTrigger>
          <TabsTrigger value="preview">Preview</TabsTrigger>
          <TabsTrigger value="answers">
            Answers{entry.answers ? ` (${entry.answers})` : ""}
            {!!entry.fresh && <Badge>{entry.fresh} new</Badge>}
          </TabsTrigger>
        </TabsList>
        <TabsContent value="questions" className="fm-stack fm-narrow">
          {open && (
            <p className="fm-notice">
              This form is open. People who open the link see your changes as soon as they are
              saved.
            </p>
          )}
          <Designer
            form={model}
            latest={() => draft.getState().model}
            change={(next) => draft.change(next)}
            closed={
              current.access !== "unknown" &&
              current.access?.status === "closed" &&
              !current.access.unopened
            }
            share={() => setSharing(true)}
            pictures={pictures}
          />
        </TabsContent>
        <TabsContent value="preview" className="fm-stack fm-narrow">
          <p className="fm-muted">This is what people see. Nothing you enter here is sent.</p>
          <div className="fm-card">
            <AnswerForm
              heading="h2"
              form={model}
              inputs={trying}
              chosen={tryingFiles}
              picture={(name) => store.picture({ shape }, name)}
              change={(values) => {
                setChecked(undefined);
                setTrying(values);
              }}
              submitLabel="Check answers"
              submit={(values) => {
                const marks = assessment(model, values);
                if (marks) {
                  setChecked({ form: model, marks });
                  return;
                }
                toast.success("These answers could be sent", {
                  description: model.thanks?.trim()
                    ? `People then read: ${model.thanks.trim()}`
                    : "People then read that their answers were sent.",
                });
              }}
            />
          </div>
          {checked?.form === model && (
            <div className="fm-card">
              <h2 ref={result} tabIndex={-1}>
                Test result
              </h2>
              <p className="fm-muted">
                {model.quiz?.shown
                  ? "People see these marks after sending their answers."
                  : "Only you see these marks."}
              </p>
              <Marks score={checked.marks} />
              {model.thanks?.trim() && (
                <p>
                  People then read <q dir="auto">{model.thanks.trim()}</q>
                </p>
              )}
            </div>
          )}
        </TabsContent>
        <TabsContent value="answers" className="fm-answers">
          <AnswersView
            entry={current}
            canReview={status === "saved"}
            view={answerView}
            onView={(next) => go("answers", next)}
            share={() => setSharing(true)}
          />
        </TabsContent>
      </Tabs>
      {sharing && (
        <ShareDialog
          form={current}
          close={() => {
            setSharing(false);
            requestAnimationFrame(() => shareButton.current?.focus());
          }}
          settle={async () => {
            await draft.flush();
            return !draft.unsaved;
          }}
        />
      )}
    </section>
  );
}
