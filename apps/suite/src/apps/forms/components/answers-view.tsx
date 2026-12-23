// AUTHORED-BY Claude Opus 5.6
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
  EmptyState,
  ErrorState,
  IconButton,
  LoadingSkeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  toast,
} from "@jeswr/suite-ui";
import { ChevronLeft, ChevronRight, Download, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import {
  type Answer,
  answerTexts,
  type Bar,
  type Summary,
  sentText,
  shortNumber,
  summarise,
} from "../lib/answers";
import { answersCsv, csvName } from "../lib/csv";
import { MAX_ANSWERS, type ReceivedAnswers } from "../lib/data/store";
import { answersFolder } from "../lib/form-url";
import { asked, type FormModel } from "../lib/questions";
import { type FormEntry, useForms, useLibrary } from "./forms-context";

export const answerViews = ["summary", "each", "table"] as const;
export type AnswerView = (typeof answerViews)[number];
const REFRESH_MS = 30_000;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const idOf = (answer: Answer) => answer.urls[0] as string;

/** The answers to a form, read again while the page is open so that new ones appear. */
function useAnswers(entry: FormEntry) {
  const { put, session } = useForms();
  const { store } = useLibrary();
  const [received, setReceived] = useState<ReceivedAnswers>();
  const [status, setStatus] = useState<"reading" | "ready" | "failed">("reading");
  const latest = useRef(entry);
  latest.current = entry;
  const { shape } = entry.model;
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const read = ++reads.current;
    setStatus("reading");
    try {
      const next = await store.answers(latest.current.model);
      if (read !== reads.current) return;
      setReceived(next);
      setStatus("ready");
      if (!next.more) put({ ...latest.current, answers: next.answers.length });
    } catch {
      if (read === reads.current) setStatus("failed");
    }
  }, [store, put]);
  useEffect(() => {
    let soon: ReturnType<typeof setTimeout> | undefined;
    const look = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    void refresh();
    const timer = setInterval(look, REFRESH_MS);
    document.addEventListener("visibilitychange", look);
    let folder: string | undefined;
    try {
      folder = answersFolder(shape);
    } catch {
      // A form that can't be opened gets no answers to watch for.
    }
    const stop = session.subscribe((url) => {
      if (!folder || !url.startsWith(folder)) return;
      clearTimeout(soon);
      soon = setTimeout(look, 500);
    });
    return () => {
      reads.current++;
      clearInterval(timer);
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", look);
      stop();
    };
  }, [refresh, session, shape]);
  return { received, status, refresh };
}

export function AnswersView({
  entry,
  view,
  onView,
  share,
}: {
  entry: FormEntry;
  view: AnswerView;
  onView: (view: AnswerView) => void;
  share: () => void;
}) {
  const { store } = useLibrary();
  const { received, status, refresh } = useAnswers(entry);
  const [removing, setRemoving] = useState<{ urls: string[]; what: string }>();
  const [chosen, setChosen] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = entry.model;
  if (!received)
    return status === "failed" ? (
      <ErrorState error="unreachable" actions={{ retry: () => void refresh() }} />
    ) : (
      <LoadingSkeleton preset="table" label="Loading answers…" />
    );
  const { answers, unreadable, more } = received;
  const open = typeof entry.access === "object" && entry.access.status === "open";
  const remove = async () => {
    if (!removing) return;
    try {
      await store.deleteAnswers(removing.urls, form);
      toast.success(`${removing.what} deleted`);
    } catch {
      toast.error("Couldn't delete that. Try again.");
    }
    heading.current?.focus();
    await refresh();
  };
  const at = Math.max(
    0,
    answers.findIndex((answer) => idOf(answer) === chosen),
  );
  const current = answers[at];
  return (
    <section className="fm-stack" aria-label="Answers">
      <div className="fm-toolbar">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {plural(answers.length, "answer")}
          </h2>
          <p className="fm-muted" role="status">
            {status === "failed"
              ? "Couldn't check for new answers. These are the last ones we read."
              : open
                ? "New answers appear here as they arrive."
                : "The form is closed, so no new answers can arrive."}
          </p>
        </div>
        <div className="fm-actions">
          <IconButton
            variant="ghost"
            label="Check for new answers"
            disabled={status === "reading"}
            onClick={() => void refresh()}
          >
            <RefreshCw />
          </IconButton>
          <Button
            variant="outline"
            disabled={!answers.length}
            onClick={async () => {
              const blob = new Blob(["\uFEFF", answersCsv(form, answers)], {
                type: "text/csv;charset=utf-8",
              });
              try {
                await saveBlob(blob, csvName(form), "text/csv");
              } catch {
                toast.error("Couldn't save the file. Try again.");
              }
            }}
          >
            <Download aria-hidden="true" /> Download as CSV
          </Button>
        </div>
      </div>
      {more && (
        <p className="fm-notice">
          There are more answers than we show at once. These are the newest {MAX_ANSWERS}.
        </p>
      )}
      {unreadable.length > 0 && (
        <div className="fm-notice">
          <p>
            {plural(unreadable.length, "thing")} sent to this form{" "}
            {unreadable.length === 1 ? "isn't an answer" : "aren't answers"} we can read, so{" "}
            {unreadable.length === 1 ? "it isn't" : "they aren't"} counted here.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              setRemoving({ urls: unreadable, what: plural(unreadable.length, "unreadable item") })
            }
          >
            Delete {unreadable.length === 1 ? "it" : "them"}
          </Button>
        </div>
      )}
      {!answers.length ? (
        <EmptyState
          title="No answers yet"
          body={
            open
              ? "Send people the link. Their answers appear here as they arrive."
              : "Open the form for answers, then send people the link."
          }
          primaryAction={
            <Button onClick={share}>{open ? "Get the link" : "Open for answers"}</Button>
          }
        />
      ) : (
        <Tabs value={view} onValueChange={(next) => onView(next as AnswerView)}>
          <TabsList aria-label="Show answers as">
            <TabsTrigger value="summary">Summary</TabsTrigger>
            <TabsTrigger value="each">One by one</TabsTrigger>
            <TabsTrigger value="table">Table</TabsTrigger>
          </TabsList>
          <TabsContent value="summary" className="fm-stack">
            {summarise(form, answers).map((summary) => (
              <SummaryCard key={summary.field.key} summary={summary} total={answers.length} />
            ))}
          </TabsContent>
          <TabsContent value="each">
            {current && (
              <article className="fm-card" aria-label={`Answer ${at + 1} of ${answers.length}`}>
                <div className="fm-toolbar">
                  <div className="fm-actions">
                    <IconButton
                      variant="ghost"
                      label="Newer answer"
                      disabled={at === 0}
                      onClick={() => setChosen(idOf(answers[at - 1] as Answer))}
                    >
                      <ChevronLeft />
                    </IconButton>
                    <span role="status">
                      {at + 1} of {answers.length}
                    </span>
                    <IconButton
                      variant="ghost"
                      label="Older answer"
                      disabled={at === answers.length - 1}
                      onClick={() => setChosen(idOf(answers[at + 1] as Answer))}
                    >
                      <ChevronRight />
                    </IconButton>
                  </div>
                  <IconButton
                    variant="ghost"
                    label="Delete this answer"
                    onClick={() => setRemoving({ urls: current.urls, what: "Answer" })}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
                <p className="fm-muted">Arrived {sentText(current.sent)}</p>
                <Sender sender={current.sender} />
                <OneAnswer form={form} answer={current} />
              </article>
            )}
          </TabsContent>
          <TabsContent value="table">
            <AnswersTable
              form={form}
              answers={answers}
              remove={(answer) => setRemoving({ urls: answer.urls, what: "Answer" })}
            />
          </TabsContent>
        </Tabs>
      )}
      <AlertDialog open={!!removing} onOpenChange={(value) => !value && setRemoving(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {removing?.what === "Answer" ? "this answer" : removing?.what}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              It is removed from your storage. You can't undo this.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => void remove()}>
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}

/** Nobody checked who sent an answer, so a name in it is only ever something the sender said. */
function Sender({ sender }: { sender: string | undefined }) {
  return sender ? (
    <p className="fm-sender">
      They say they are <bdi>{sender}</bdi>. This hasn't been checked.
    </p>
  ) : (
    <p className="fm-sender">They didn't say who they are.</p>
  );
}

function OneAnswer({ form, answer }: { form: FormModel; answer: Answer }) {
  return (
    <dl className="fm-one">
      {asked(form).map((field) => {
        const texts = answerTexts(field, answer.values);
        return (
          <div key={field.key}>
            <dt>{field.label ?? "Question"}</dt>
            {texts.length ? (
              texts.map((text, index) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of what was sent
                <dd key={index}>
                  <bdi>{text}</bdi>
                </dd>
              ))
            ) : (
              <dd className="fm-muted">No answer</dd>
            )}
          </div>
        );
      })}
    </dl>
  );
}

function Bars({ bars, total }: { bars: readonly Bar[]; total: number }) {
  return (
    <ul className="fm-bars">
      {bars.map(({ label, count }) => (
        <li key={label}>
          <span className="fm-bar-label">
            <bdi>{label}</bdi>
          </span>
          <span className="fm-bar" aria-hidden="true">
            <span style={{ inlineSize: `${(count / total) * 100}%` }} />
          </span>
          <span className="fm-bar-count">
            {count}
            <span className="fm-muted"> ({Math.round((count / total) * 100)}%)</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function SummaryCard({ summary, total }: { summary: Summary; total: number }) {
  const { field, answered } = summary;
  return (
    <section className="fm-card" aria-label={field.label ?? "Question"}>
      <div>
        <h3>{field.label ?? "Question"}</h3>
        <p className="fm-muted">
          {answered} of {total} answered
        </p>
      </div>
      {answered === 0 ? null : summary.kind === "bars" ? (
        <>
          {summary.average !== undefined && (
            <p>
              Average <strong>{shortNumber(summary.average)}</strong>
            </p>
          )}
          <Bars bars={summary.bars} total={answered} />
        </>
      ) : summary.kind === "numbers" ? (
        <dl className="fm-numbers">
          {(
            [
              ["Average", summary.average],
              ["Lowest", summary.low],
              ["Highest", summary.high],
            ] as const
          ).map(([name, value]) => (
            <div key={name}>
              <dt className="fm-muted">{name}</dt>
              <dd>{shortNumber(value)}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <ul className="fm-texts">
          {summary.texts.map(({ text, sent }, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: two people can write the same thing
            <li key={index}>
              <bdi>{text}</bdi>
              <span className="fm-muted">{sentText(sent)}</span>
            </li>
          ))}
          {answered > summary.texts.length && (
            <li className="fm-muted">
              And {answered - summary.texts.length} more, in One by one and Table.
            </li>
          )}
        </ul>
      )}
    </section>
  );
}

function AnswersTable({
  form,
  answers,
  remove,
}: {
  form: FormModel;
  answers: readonly Answer[];
  remove: (answer: Answer) => void;
}) {
  const fields = asked(form);
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to horizontal scrolling
    <section className="fm-table" aria-label="Answers table" tabIndex={0}>
      <table>
        <thead>
          <tr>
            <th scope="col">Arrived</th>
            {fields.map((field) => (
              <th scope="col" key={field.key}>
                {field.label ?? "Question"}
              </th>
            ))}
            <th scope="col">Says they are</th>
            <th scope="col">
              <span className="sr-only">Delete</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {answers.map((answer, index) => (
            <tr key={idOf(answer)}>
              <th scope="row">{sentText(answer.sent)}</th>
              {fields.map((field) => {
                const texts = answerTexts(field, answer.values);
                return (
                  <td key={field.key}>
                    {texts.length ? (
                      <bdi>{texts.join(", ")}</bdi>
                    ) : (
                      <span className="fm-muted">No answer</span>
                    )}
                  </td>
                );
              })}
              <td>{answer.sender ? <bdi>{answer.sender}</bdi> : null}</td>
              <td className="fm-cell-action">
                <IconButton
                  variant="ghost"
                  size="icon-sm"
                  label={`Delete answer ${index + 1}`}
                  onClick={() => remove(answer)}
                >
                  <Trash2 />
                </IconButton>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
