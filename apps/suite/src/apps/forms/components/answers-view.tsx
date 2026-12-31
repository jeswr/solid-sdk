// AUTHORED-BY GPT-6.3 Astra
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
  Checkbox,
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
import {
  ChevronLeft,
  ChevronRight,
  Download,
  PenLine,
  RefreshCw,
  Sheet,
  Trash2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { saveBlob } from "@/lib/native/save-file";
import { PrivateContainerError } from "@/lib/private-container-error";
import { watchLive } from "@/lib/session/watch-live";
import {
  type Answer,
  answerTexts,
  askedOf,
  type Bar,
  MAX_OWN,
  type Summary,
  sentText,
  shortNumber,
  summarise,
} from "../lib/answers";
import { answersCsv, csvName } from "../lib/csv";
import { type ReceivedAnswers, strongVersion, TooManyAnswersError } from "../lib/data/store";
import { answersFolder } from "../lib/form-url";
import { asked, cellsOf, type FormModel } from "../lib/questions";
import { assessment, type Marked, reviewFields, type Scores, scores } from "../lib/quiz";
import { markSeen } from "../lib/seen";
import { answersWorkbook } from "../state/answers-workbook";
import { FormPicture } from "./form-picture";
import { type FormEntry, reportKept, useForms, useLibrary } from "./forms-context";
import { Mark, RightList } from "./marks";
import { ReviewDialog, type Selection } from "./review-dialog";
import { SentFile } from "./sent-file";
import { useContactNames } from "./use-contact-names";

export const answerViews = ["summary", "each", "table"] as const;
export type AnswerView = (typeof answerViews)[number];
const REFRESH_MS = 30_000;
/** Anyone can put any address in an answer, so only so many are asked for a name at once. */
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const idOf = (answer: Answer) => answer.urls[0] as string;
/** Every document an answer is kept in, with the files that came with it. */
const allOf = ({ urls, files }: Answer) => [...urls, ...(files?.keys() ?? [])];

/** The answers to a form, read again while the page is open so that new ones appear. */
function useAnswers(entry: FormEntry, page: number) {
  const { put, session } = useForms();
  const { store } = useLibrary();
  const [received, setReceived] = useState<ReceivedAnswers>();
  const [status, setStatus] = useState<"reading" | "ready" | "failed" | "too-many">("reading");
  const latest = useRef(entry);
  latest.current = entry;
  const { shape } = entry.model;
  const reads = useRef(0);
  const refresh = useCallback(async () => {
    const read = ++reads.current;
    setStatus("reading");
    try {
      const next = await store.answers(latest.current.model, page);
      if (read !== reads.current) return;
      setReceived(next);
      setStatus("ready");
      if (next.page === 0)
        markSeen(session.webId, latest.current.url, [next.newest], next.newestCount);
      put({
        ...latest.current,
        answers: next.pages > 1 ? next.total : next.answers.length,
        fresh: 0,
      });
    } catch (error) {
      if (read === reads.current)
        setStatus(error instanceof TooManyAnswersError ? "too-many" : "failed");
    }
  }, [store, put, page, session]);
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
    const stop =
      folder === undefined
        ? undefined
        : watchLive(session, folder, () => {
            clearTimeout(soon);
            soon = setTimeout(look, 500);
          });
    return () => {
      reads.current++;
      clearInterval(timer);
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", look);
      stop?.();
    };
  }, [refresh, session, shape]);
  function updateMarks(saved: Answer) {
    setReceived(
      (previous) =>
        previous && {
          ...previous,
          answers: previous.answers.map((one) =>
            one.urls.some((url) => saved.urls.includes(url)) ? saved : one,
          ),
        },
    );
    void refresh();
  }
  return { received, status, refresh, updateMarks };
}

export function AnswersView({
  entry,
  view,
  onView,
  share,
  canReview,
}: {
  entry: FormEntry;
  view: AnswerView;
  onView: (view: AnswerView) => void;
  share: () => void;
  canReview: boolean;
}) {
  const { store } = useLibrary();
  const [wanted, setWanted] = useState(0);
  const { received, status, refresh, updateMarks } = useAnswers(entry, wanted);
  const [review, setReview] = useState<Selection>();
  const returnTo = useRef<HTMLElement | null>(null);
  const [removing, setRemoving] = useState<{
    count: number;
    what: string;
    confirm: () => Promise<string[]>;
  }>();
  const [chosen, setChosen] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = entry.model;
  const open = typeof entry.access === "object" && entry.access.status === "open";
  if (status === "too-many" && !review)
    return (
      <EmptyState
        title="Too much was sent to this form to show it"
        body={
          open
            ? "Close the form so that no more can arrive. To start again, duplicate it from All forms, then delete this one."
            : "To start again, duplicate the form from All forms, then delete this one."
        }
        {...(open && { primaryAction: <Button onClick={share}>Close the form</Button> })}
      />
    );
  if (!received)
    return status === "failed" ? (
      <ErrorState error="unreachable" actions={{ retry: () => void refresh() }} />
    ) : (
      <LoadingSkeleton preset="table" label="Loading answers…" />
    );
  const { answers, unreadable, page, pages, total } = received;
  const unopened =
    typeof entry.access === "object" && entry.access.status === "closed" && entry.access.unopened;
  const ask = async (urls: string[], what: string) => {
    try {
      const confirm = await store.prepareAnswerDeletion(urls, form, received);
      setRemoving({ count: urls.length, what, confirm });
    } catch {
      toast.error("Couldn’t check these answers. Try again.");
    }
  };
  const remove = async () => {
    if (!removing) return;
    const note = removing.count > 8 ? toast.loading("Deleting…") : undefined;
    try {
      const kept = await removing.confirm();
      if (kept.length) reportKept(kept);
      else toast.success(`${removing.what} deleted`);
    } catch {
      toast.error("Couldn't delete all of that. Try again.");
    }
    if (note !== undefined) toast.dismiss(note);
    heading.current?.focus();
    await refresh();
  };
  const at = Math.max(
    0,
    answers.findIndex((answer) => idOf(answer) === chosen),
  );
  const current = answers[at];
  const marks = scores(form, answers);
  const pending = answers.filter(({ values }) => assessment(form, values)?.pending);
  function mark(answer: Answer) {
    if (!review) returnTo.current = document.activeElement as HTMLElement;
    setChosen(idOf(answer));
    setReview({ entry, answer, position: answers.indexOf(answer) + 1 });
  }
  const next =
    review &&
    pending.find((answer) => !answer.urls.some((url) => review.answer.urls.includes(url)));
  return (
    <section className="fm-stack" aria-label="Answers">
      <div className="fm-toolbar">
        <div>
          <h2 ref={heading} tabIndex={-1}>
            {plural(pages > 1 ? total : answers.length, "answer")}
          </h2>
          <p className="fm-muted" role="status">
            {status === "failed"
              ? "Couldn't check for new answers. These are the last ones we read."
              : open
                ? "New answers appear here as they arrive."
                : unopened
                  ? "The form isn't open yet, so no answers can arrive."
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
          <OpenInSheets form={form} answers={answers} />
        </div>
      </div>
      {pages > 1 && (
        <div className="fm-notice">
          <p>
            Page {page + 1} of {pages}, newest first. The summary, the table, the CSV file and the
            spreadsheet cover this page only.
          </p>
          <div className="fm-actions">
            <Button
              size="sm"
              variant="outline"
              disabled={page === 0 || status === "reading"}
              onClick={() => setWanted(page - 1)}
            >
              Newer page
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={page === pages - 1 || status === "reading"}
              onClick={() => setWanted(page + 1)}
            >
              Older page
            </Button>
          </div>
        </div>
      )}
      {form.quiz?.unread && (
        <p className="fm-notice" role="status">
          The right answers couldn't be read just now, so no marks are shown. Reload to try again.
        </p>
      )}
      {received.reviewsUnread && (
        <p className="fm-notice" role="status">
          Couldn't check your private marks. Check for new answers to try again. Until then, marks
          are left out.
        </p>
      )}
      {unreadable.length > 0 && (
        <div className="fm-notice">
          <p>
            {plural(unreadable.length, "thing")} sent to this form{" "}
            {unreadable.length === 1 ? "isn't an answer" : "aren't answers"} we can read, so{" "}
            {unreadable.length === 1 ? "it isn't" : "they aren't"} shown.
          </p>
          <Button
            size="sm"
            variant="outline"
            onClick={() => void ask(unreadable, plural(unreadable.length, "unreadable item"))}
          >
            Delete {unreadable.length === 1 ? "it" : "them"}
          </Button>
        </div>
      )}
      {!answers.length && pages > 1 ? (
        <p>There are no answers we can read on this page.</p>
      ) : !answers.length ? (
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
            {(marks || pending.length > 0) && (
              <section className="fm-card" aria-label="Marks">
                <div className="fm-toolbar">
                  <div>
                    <h3>Marks</h3>
                    {pending.length > 0 && (
                      <p className="fm-muted">
                        {plural(pending.length, "answer")} to mark. Only finished marks count
                        towards the average.
                      </p>
                    )}
                  </div>
                  {pending[0] && (
                    <Button disabled={!canReview} onClick={() => mark(pending[0] as Answer)}>
                      <PenLine aria-hidden="true" /> Mark answers
                    </Button>
                  )}
                </div>
                {marks && <ScoresCard scores={marks} />}
              </section>
            )}
            {summarise(form, answers).map((summary) => (
              <SummaryCard
                key={summary.field.key}
                shape={form.shape}
                summary={summary}
                total={answers.length}
                marks={marks}
              />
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
                      <ChevronLeft className="suite-rtl-mirror" />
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
                      <ChevronRight className="suite-rtl-mirror" />
                    </IconButton>
                  </div>
                  <div className="fm-actions">
                    {assessment(form, current.values) && (
                      <Button variant="outline" disabled={!canReview} onClick={() => mark(current)}>
                        <PenLine aria-hidden="true" /> Review marks
                      </Button>
                    )}
                    <IconButton
                      variant="ghost"
                      label="Delete this answer"
                      onClick={() => void ask(allOf(current), "Answer")}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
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
              received={received}
              mark={canReview ? mark : undefined}
              remove={(chosen) =>
                void ask(
                  chosen.flatMap(allOf),
                  chosen.length === 1 ? "Answer" : plural(chosen.length, "answer"),
                )
              }
            />
          </TabsContent>
        </Tabs>
      )}
      {review && (
        <ReviewDialog
          key={idOf(review.answer)}
          selection={review}
          saved={updateMarks}
          close={() => {
            setReview(undefined);
            requestAnimationFrame(() =>
              (returnTo.current?.isConnected ? returnTo.current : heading.current)?.focus(),
            );
          }}
          {...(next && canReview && { next: () => mark(next) })}
        >
          {(control) => (
            <>
              <Sender sender={review.answer.sender} />
              <OneAnswer form={review.entry.model} answer={review.answer} control={control} />
            </>
          )}
        </ReviewDialog>
      )}
      <AlertDialog open={!!removing} onOpenChange={(value) => !value && setRemoving(undefined)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Delete {removing?.what === "Answer" ? "this answer" : removing?.what}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              What you delete is removed from your storage and can't be brought back.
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

/** Make a spreadsheet of the answers, and go to it. */
function OpenInSheets({ form, answers }: { form: FormModel; answers: readonly Answer[] }) {
  const { session } = useForms();
  const router = useRouter();
  const [making, setMaking] = useState(false);
  return (
    <Button
      variant="outline"
      disabled={!answers.length || making}
      onClick={async () => {
        setMaking(true);
        try {
          router.push(await answersWorkbook(session, form, answers));
        } catch (error) {
          toast.error(
            error instanceof PrivateContainerError
              ? error.message
              : "Couldn't make the spreadsheet. Check your connection and try again.",
          );
          setMaking(false);
        }
      }}
    >
      <Sheet aria-hidden="true" /> {making ? "Making it…" : "Open in Sheets"}
    </Button>
  );
}

/**
 * Nobody checked who sent an answer, so who they are is only ever something the sender said. The
 * name is the one in the reader's own contacts: reading the address would tell its owner, who may
 * have sent it for that, when their answer is read.
 */
function Sender({ sender }: { sender: string | undefined }) {
  const name = useContactNames(!!sender)(sender);
  return sender ? (
    <div className="fm-sender">
      <p>
        They say they are <bdi>{name ?? sender}</bdi>. This hasn't been checked.
      </p>
      {name && (
        <p className="fm-muted">
          Address they gave: <bdi>{sender}</bdi>
        </p>
      )}
    </div>
  ) : (
    <p className="fm-sender">They didn't say who they are.</p>
  );
}

function OneAnswer({
  form,
  answer,
  control,
}: {
  form: FormModel;
  answer: Answer;
  control?: (marked: Marked) => ReactNode;
}) {
  const marks = assessment(form, answer.values);
  const byKey = new Map(marks?.questions.map((one) => [one.field.key, one]));
  const shown = askedOf(form, answer.values);
  const named = new Set(
    form.fields.flatMap(({ files, key }) => (files ? [answer.values[key] ?? []].flat() : [])),
  );
  // Someone can take a file out after it was sent, and anyone can send one without a word.
  const others = [...(answer.files ?? [])].filter(([url]) => !named.has(url));
  // Pictures come by themselves, so there is a limit to how many a stranger can make this load.
  let pictures = 0;
  return (
    <dl className="fm-one">
      {marks && !control && (
        <div>
          <dt>Marks</dt>
          <dd>{marks.pending ? `${marks.pending} left to mark` : `${marks.got} of ${marks.of}`}</dd>
        </div>
      )}
      {asked(form).flatMap((question) => {
        const cells = reviewFields(question);
        const fields = cells.some(({ key }) => byKey.has(key)) ? cells : [question];
        return fields.map((field) => {
          const texts = answerTexts(field, answer.values, answer.files, true);
          const marked = byKey.get(field.key);
          const files = field.files
            ? [answer.values[field.key] ?? []]
                .flat()
                .flatMap((value) => {
                  const name = answer.files?.get(String(value));
                  return name === undefined ? [] : [{ url: String(value), name }];
                })
                .slice(0, MAX_FILES)
            : [];
          return (
            <div key={field.key}>
              <dt dir="auto">{field.label ?? "Question"}</dt>
              {files.length ? (
                files.map(({ url, name }) => (
                  <dd key={url}>
                    <SentFile form={form} url={url} name={name} show={pictures++ < MAX_PICTURES} />
                  </dd>
                ))
              ) : texts.length ? (
                texts.map((text, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list of what was sent
                  <dd key={index}>
                    <bdi>{text}</bdi>
                  </dd>
                ))
              ) : (
                <dd className="fm-muted">
                  {shown.has(question.key) || shown.has(field.key) ? "No answer" : "Not asked"}
                </dd>
              )}
              {marked && <dd>{control ? control(marked) : <Mark marked={marked} />}</dd>}
            </div>
          );
        });
      })}
      {others.length > 0 && (
        <div>
          <dt>Files that the answer doesn't mention</dt>
          <dd className="fm-muted">
            The sender took them out before sending, or their question has changed since. Deleting
            the answer deletes them too.
          </dd>
          {others.slice(0, MAX_FILES).map(([url, name]) => (
            <dd key={url}>
              <SentFile form={form} url={url} name={name} show={false} />
            </dd>
          ))}
        </div>
      )}
    </dl>
  );
}
const MAX_FILES = 50;
const MAX_PICTURES = 10;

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

function Texts({
  texts,
  children,
}: {
  texts: readonly { text: string; sent: Date | undefined }[];
  children?: ReactNode;
}) {
  return (
    <ul className="fm-texts">
      {texts.map(({ text, sent }, index) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two people can write the same thing
        <li key={index}>
          <bdi>{text}</bdi>
          <span className="fm-muted">{sentText(sent)}</span>
        </li>
      ))}
      {children}
    </ul>
  );
}

/** How people did in a quiz. */
function ScoresCard({ scores: { average, low, high, of, count } }: { scores: Scores }) {
  return (
    <>
      <p className="fm-muted">
        Out of {of}, from {plural(count, "answer")}
      </p>
      <Numbers average={average} low={low} high={high} />
    </>
  );
}

function Numbers({ average, low, high }: { average: number; low: number; high: number }) {
  return (
    <dl className="fm-numbers">
      {(
        [
          ["Average", average],
          ["Lowest", low],
          ["Highest", high],
        ] as const
      ).map(([name, value]) => (
        <div key={name}>
          <dt className="fm-muted">{name}</dt>
          <dd>{shortNumber(value)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** How many people chose what in each row of a grid. The most chosen stands out. */
function GridCounts({
  summary: { field, choices, rows, answered },
  marks,
}: {
  summary: Summary & { kind: "grid" };
  marks: Scores | undefined;
}) {
  const cells = cellsOf(field);
  return (
    <ul className="fm-grid-counts">
      {rows.map(({ label, counts }, index) => {
        const cell = cells[index];
        if (!cell) return null;
        const correct = marks?.right.get(cell.key);
        return (
          <li key={cell.key}>
            <h4 className="fm-label">
              <bdi>{label}</bdi>
            </h4>
            {correct !== undefined && (
              <p className="fm-muted">
                {marks?.reviewed.has(cell.key) ? (
                  `${correct} with full marks`
                ) : (
                  <>
                    {correct} right. Right answer: <RightList field={cell} />
                  </>
                )}
              </p>
            )}
            <Bars
              bars={choices.map((choice, at) => ({ label: choice, count: counts[at] as number }))}
              total={answered}
            />
          </li>
        );
      })}
    </ul>
  );
}

function SummaryCard({
  shape,
  summary,
  total,
  marks,
}: {
  shape: string;
  summary: Summary;
  total: number;
  /** In a quiz, how many people answered it right. */
  marks: Scores | undefined;
}) {
  const { store } = useLibrary();
  const { field, answered } = summary;
  const correct = marks?.right.get(field.key);
  return (
    <section className="fm-card" aria-label={field.label ?? "Question"}>
      <div>
        <h3 dir="auto">{field.label ?? "Question"}</h3>
        <p className="fm-muted">
          {answered} of {total} answered
          {correct !== undefined &&
            (marks?.reviewed.has(field.key) ? (
              `, ${correct} with full marks`
            ) : (
              <>
                , {correct} right. Right answer: <RightList field={field} />
              </>
            ))}
        </p>
      </div>
      {field.picture && (
        <FormPicture
          picture={field.picture}
          load={(name) => store.picture({ shape }, name)}
          small
        />
      )}
      {answered === 0 ? null : summary.kind === "bars" ? (
        <>
          {summary.average !== undefined && (
            <p>
              Average <strong>{shortNumber(summary.average)}</strong>
            </p>
          )}
          <Bars bars={summary.bars} total={answered} />
          {summary.own && (
            <div className="fm-stack">
              <h4 className="fm-label">Their own answers</h4>
              <Texts texts={summary.own} />
              {summary.own.length === MAX_OWN && (
                <p className="fm-muted">All of them are in One by one and Table.</p>
              )}
            </div>
          )}
        </>
      ) : summary.kind === "grid" ? (
        <GridCounts summary={summary} marks={marks} />
      ) : summary.kind === "numbers" ? (
        <Numbers average={summary.average} low={summary.low} high={summary.high} />
      ) : (
        <Texts texts={summary.texts}>
          {answered > summary.texts.length && (
            <li className="fm-muted">
              And {answered - summary.texts.length} more, in One by one and Table.
            </li>
          )}
        </Texts>
      )}
    </section>
  );
}

function AnswersTable({
  form,
  received,
  mark,
  remove,
}: {
  form: FormModel;
  received: ReceivedAnswers;
  mark: ((answer: Answer) => void) | undefined;
  remove: (answers: Answer[]) => void;
}) {
  const { answers, versions } = received;
  const fields = asked(form).flatMap(cellsOf);
  const marks = answers.map(({ values }) => assessment(form, values));
  const nameOf = useContactNames(answers.some(({ sender }) => sender));
  // A tick covers the exact versions of all copies. Without a strong
  // version for each, it belongs only to the row from this read.
  const tickId = (answer: Answer) => {
    const tags = answer.urls.map((url) => versions?.get(url) ?? null);
    return tags.every(strongVersion) ? JSON.stringify([answer.urls, tags]) : answer;
  };
  const [ticked, setTicked] = useState<ReadonlySet<string | Answer>>(new Set());
  const chosen = answers.filter((answer) => ticked.has(tickId(answer)));
  const tick = (rows: Answer[], on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const row of rows)
        if (on) next.add(tickId(row));
        else next.delete(tickId(row));
      return next;
    });
  return (
    <div className="fm-stack">
      {chosen.length > 0 && (
        <div className="fm-notice" role="toolbar" aria-label="Selected answers">
          <span role="status">{chosen.length} selected</span>
          <div className="fm-actions">
            <Button size="sm" variant="destructive" onClick={() => remove(chosen)}>
              Delete selected
            </Button>
            <Button size="sm" variant="outline" onClick={() => setTicked(new Set())}>
              Clear selection
            </Button>
          </div>
        </div>
      )}
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to horizontal scrolling */}
      <section className="fm-table" aria-label="Answers table" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col" className="fm-cell-action">
                <Checkbox
                  aria-label="Select all answers on this page"
                  checked={
                    chosen.length === answers.length || (chosen.length ? "indeterminate" : false)
                  }
                  onCheckedChange={(on) => tick(answers, on === true)}
                />
              </th>
              <th scope="col">Arrived</th>
              {marks.some(Boolean) && <th scope="col">Marks</th>}
              {fields.map((field) => (
                <th dir="auto" scope="col" key={field.key}>
                  {field.label ?? "Question"}
                </th>
              ))}
              <th scope="col">Says they are (not checked)</th>
              <th scope="col">
                <span className="sr-only">Delete</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {answers.map((answer, index) => (
              <tr key={idOf(answer)}>
                <td className="fm-cell-action">
                  <Checkbox
                    aria-label={`Select answer ${index + 1}`}
                    checked={ticked.has(tickId(answer))}
                    onCheckedChange={(on) => tick([answer], on === true)}
                  />
                </td>
                <th scope="row">{sentText(answer.sent)}</th>
                {marks.some(Boolean) && (
                  <td>
                    {marks[index]?.pending ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!mark}
                        onClick={() => mark?.(answer)}
                        aria-label={`Mark answer ${index + 1}`}
                      >
                        To mark
                      </Button>
                    ) : (
                      marks[index] && `${marks[index].got} of ${marks[index].of}`
                    )}
                  </td>
                )}
                {fields.map((field) => {
                  const texts = answerTexts(field, answer.values, answer.files);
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
                <td>
                  {answer.sender ? <bdi>{nameOf(answer.sender) ?? answer.sender}</bdi> : null}
                </td>
                <td className="fm-cell-action">
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    label={`Delete answer ${index + 1}`}
                    onClick={() => remove([answer])}
                  >
                    <Trash2 />
                  </IconButton>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
