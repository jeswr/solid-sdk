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
  Badge,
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
import { ChevronLeft, ChevronRight, Download, RefreshCw, Table2, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { formatAge } from "@/lib/dates";
import { saveBlob } from "@/lib/native/save-file";
import { watchLive } from "@/lib/session/watch-live";
import {
  type Answer,
  answerTexts,
  askedOf,
  type Bar,
  type Summary,
  sentText,
  shortNumber,
  summarise,
} from "../lib/answers";
import { answersCsv, csvName } from "../lib/csv";
import { type ReceivedAnswers, TooManyAnswersError } from "../lib/data/store";
import { answersToSheets } from "../lib/data/to-sheets";
import { answersFolder } from "../lib/form-url";
import { markSeen, readNotes } from "../lib/new-answers";
import { asked, type FormModel, OTHER } from "../lib/questions";
import { type FormEntry, useForms, useLibrary } from "./forms-context";
import { useContactNames } from "./use-contact-names";

export const answerViews = ["summary", "each", "table"] as const;
export type AnswerView = (typeof answerViews)[number];
const MAX_OTHERS = 20;
const REFRESH_MS = 30_000;
const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const idOf = (answer: Answer) => answer.urls[0] as string;

/** The answers to a form, read again while the page is open so that new ones appear. */
function useAnswers(entry: FormEntry, page: number) {
  const { put, session } = useForms();
  const { store } = useLibrary();
  const [received, setReceived] = useState<ReceivedAnswers>();
  const [status, setStatus] = useState<"reading" | "ready" | "failed" | "too-many">("reading");
  /** The newest answer seen before this visit: what came later is marked as new until it ends. */
  const [since] = useState(() => readNotes(session.webId)[entry.model.shape]?.seen);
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
      markSeen(session.webId, latest.current.model.shape, next.arrived);
      put({
        ...latest.current,
        answers: next.pages > 1 ? next.total : next.answers.length,
        fresh: 0,
      });
    } catch (error) {
      if (read === reads.current)
        setStatus(error instanceof TooManyAnswersError ? "too-many" : "failed");
    }
  }, [store, put, page, session.webId]);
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
  return { received, status, refresh, since };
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
  const [wanted, setWanted] = useState(0);
  const { received, status, refresh, since } = useAnswers(entry, wanted);
  const router = useRouter();
  const { session } = useForms();
  const [copying, setCopying] = useState(false);
  const [removing, setRemoving] = useState<{ urls: string[]; what: string }>();
  const [chosen, setChosen] = useState<string>();
  const heading = useRef<HTMLHeadingElement>(null);
  const form = entry.model;
  const open = typeof entry.access === "object" && entry.access.status === "open";
  if (status === "too-many")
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
  const isNew = ({ sent }: Answer) => since !== undefined && Number(sent ?? 0) > since;
  const fresh = answers.filter(isNew).length;
  const unopened =
    typeof entry.access === "object" && entry.access.status === "closed" && entry.access.unopened;
  const remove = async () => {
    if (!removing) return;
    const note = removing.urls.length > 8 ? toast.loading("Deleting…") : undefined;
    try {
      await store.deleteAnswers(removing.urls, form);
      toast.success(`${removing.what} deleted`);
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
  return (
    <section className="fm-stack" aria-label="Answers">
      <div className="fm-toolbar">
        <div>
          <div className="fm-actions">
            <h2 ref={heading} tabIndex={-1}>
              {plural(pages > 1 ? total : answers.length, "answer")}
            </h2>
            {fresh > 0 && <Badge className="fm-new">{fresh} new</Badge>}
          </div>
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
            disabled={!answers.length || copying}
            onClick={async () => {
              setCopying(true);
              try {
                router.push(await answersToSheets(session, form, answers));
              } catch {
                toast.error("Couldn't make the spreadsheet. Check your connection and try again.");
                setCopying(false);
              }
            }}
          >
            <Table2 aria-hidden="true" /> {copying ? "Making it…" : "Open in Sheets"}
          </Button>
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
      {pages > 1 && (
        <div className="fm-notice">
          <p>
            Page {page + 1} of {pages}, newest first. The summary, the table and the CSV file cover
            this page only.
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
            onClick={() =>
              setRemoving({ urls: unreadable, what: plural(unreadable.length, "unreadable item") })
            }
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
                <p className="fm-muted">
                  Arrived <When sent={current.sent} />
                  {isNew(current) && <Badge className="fm-new">New</Badge>}
                </p>
                <Sender sender={current.sender} />
                <OneAnswer form={form} answer={current} />
              </article>
            )}
          </TabsContent>
          <TabsContent value="table">
            <AnswersTable
              form={form}
              answers={answers}
              isNew={isNew}
              remove={(chosen) =>
                setRemoving({
                  urls: chosen.flatMap(({ urls }) => urls),
                  what: chosen.length === 1 ? "Answer" : plural(chosen.length, "answer"),
                })
              }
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

/** How long ago an answer arrived, with the moment itself a pointer away. */
function When({ sent }: { sent: Date | undefined }) {
  return sent ? (
    <time dateTime={sent.toISOString()} title={sentText(sent)}>
      {formatAge(sent)}
    </time>
  ) : (
    <>at a time not known</>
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

function OneAnswer({ form, answer }: { form: FormModel; answer: Answer }) {
  const wasAsked = askedOf(form, answer.values);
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
              <dd className="fm-muted">{wasAsked.has(field.key) ? "No answer" : "Not asked"}</dd>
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
          {summary.others.length > 0 && (
            <div className="fm-others">
              <p className="fm-label">Written beside “{OTHER}”</p>
              <ul>
                {summary.others.slice(0, MAX_OTHERS).map((text, index) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: two people can write the same thing
                  <li key={index}>
                    <bdi>{text}</bdi>
                  </li>
                ))}
                {summary.others.length > MAX_OTHERS && (
                  <li className="fm-muted">
                    And {summary.others.length - MAX_OTHERS} more, in Table.
                  </li>
                )}
              </ul>
            </div>
          )}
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
              <span className="fm-muted">
                <When sent={sent} />
              </span>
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
  isNew,
  remove,
}: {
  form: FormModel;
  answers: readonly Answer[];
  isNew: (answer: Answer) => boolean;
  remove: (answers: Answer[]) => void;
}) {
  const fields = asked(form);
  const nameOf = useContactNames(answers.some(({ sender }) => sender));
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  // An answer that has gone since it was ticked no longer counts.
  const chosen = answers.filter((answer) => ticked.has(idOf(answer)));
  const tick = (ids: string[], on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      for (const id of ids)
        if (on) next.add(id);
        else next.delete(id);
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
                  onCheckedChange={(on) => tick(answers.map(idOf), on === true)}
                />
              </th>
              <th scope="col">Arrived</th>
              {fields.map((field) => (
                <th scope="col" key={field.key}>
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
                    checked={ticked.has(idOf(answer))}
                    onCheckedChange={(on) => tick([idOf(answer)], on === true)}
                  />
                </td>
                <th scope="row">
                  {sentText(answer.sent)}
                  {isNew(answer) && <Badge className="fm-new">New</Badge>}
                </th>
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
