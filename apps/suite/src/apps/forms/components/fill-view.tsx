// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, Checkbox, EmptyState, ErrorState, Label, LoadingSkeleton } from "@jeswr/suite-ui";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { OpenSharedLink, sharedLinkGrant } from "@/components/open-shared-link";
import { formatDay } from "@/lib/dates";
import { type PodSession, usePodSessionState } from "@/lib/session/pod-session";
import type { Inputs } from "../lib/answers";
import {
  FillError,
  type FillProblem,
  isOwnForm,
  type OpenedForm,
  openForm,
  openPicture,
  sendAnswer,
  sendFiles,
} from "../lib/data/fill";
import { openForms } from "../lib/data/open-store";
import { dropDraft, keepDraft, loadDraft } from "../lib/device-draft";
import type { ChosenFiles } from "../lib/files";
import { answersFolder, formDocument, formParam, picturesFolder } from "../lib/form-url";
import { type FormModel, type FormValues, hasClosed } from "../lib/questions";
import { assessment, type Score } from "../lib/quiz";
import { signalAnswers } from "../lib/seen";
import { AnswerForm } from "./answer-form";
import { Marks } from "./marks";

export function FillView() {
  const shape = useSearchParams().get("form");
  const state = usePodSessionState();
  // Someone with no account, or whose account can't be opened here, can still answer an open form.
  if (state.status === "loading")
    return <LoadingSkeleton preset="document" label="Opening form…" />;
  const session = state.status === "ready" ? state.session : undefined;
  if (!shape)
    return (
      <EmptyState
        headingLevel={2}
        title="This form link is incomplete"
        body="Ask whoever sent it for the whole link."
      />
    );
  try {
    formDocument(shape);
  } catch {
    return (
      <EmptyState
        headingLevel={2}
        title="This link doesn't lead to a form"
        body="Its address isn't one that is safe to open. Ask whoever sent it for a new link."
      />
    );
  }
  return <Fill key={`${session?.webId}\n${shape}`} shape={shape} session={session} />;
}

/** The author chose the last day for answers, and it has passed. */
function Over({ form }: { form: FormModel }) {
  return (
    <section className="fm-stack fm-card">
      <h1 dir="auto">{form.label ?? "Untitled form"}</h1>
      <p role="status">
        This form took answers until {formatDay(form.closes as string)}. Ask whoever sent it if you
        still want to answer.
      </p>
    </section>
  );
}

/** `over`: the last day had passed when it was opened. Someone who was in time can finish. */
type Opened = OpenedForm & { closed: boolean; over: boolean };
function Fill({ shape, session }: { shape: string; session: PodSession | undefined }) {
  const [opened, setOpened] = useState<Opened>();
  const [error, setError] = useState<FillError>();
  const [attempt, setAttempt] = useState(0);
  const [account, setAccount] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly retries the read
  useEffect(() => {
    let live = true;
    setError(undefined);
    const open = async () => {
      const form = await openForm(shape, session, account);
      // An author can always reach their own form, so whether it is open has to be asked.
      const closed =
        form.route === "own" && session
          ? (await (await openForms(session)).access.read(shape)).status !== "open"
          : false;
      if (live) setOpened({ ...form, closed, over: hasClosed(form.model) });
    };
    open().catch((cause) => {
      if (live) setError(cause instanceof FillError ? cause : new FillError("unreachable"));
    });
    return () => {
      live = false;
    };
  }, [shape, session, account, attempt]);
  const title = opened?.model.label;
  useEffect(() => {
    if (title) document.title = `${title} · Solid Suite`;
  }, [title]);
  if (error)
    return (
      <Refused
        problem={error}
        shape={shape}
        session={session}
        retry={() => setAttempt((count) => count + 1)}
        granted={() => setAccount(true)}
      />
    );
  if (!opened) return <LoadingSkeleton preset="document" label="Opening form…" />;
  if (opened.route !== "own" && opened.over) return <Over form={opened.model} />;
  return <Answering shape={shape} session={session} opened={opened} />;
}

function signInLink(shape: string) {
  return `/signin?next=${encodeURIComponent(`/forms/f?form=${encodeURIComponent(shape)}`)}`;
}

function Refused({
  problem,
  shape,
  session,
  retry,
  granted,
}: {
  problem: FillError;
  shape: string;
  session: PodSession | undefined;
  retry: () => void;
  granted: () => void;
}) {
  const document = formDocument(shape);
  const grant = sharedLinkGrant(session, document, problem);
  switch (problem.problem) {
    case "needs-account":
      return (
        <section className="fm-stack fm-card">
          <h1>This form isn't open to everyone</h1>
          {grant ? (
            <>
              <p>
                It may be open to you. To find out, your account has to be used at the address
                below. Whoever runs that storage will be able to tell it was you.
              </p>
              <OpenSharedLink
                grant={grant}
                addresses={[document, answersFolder(shape), picturesFolder(shape)]}
                kind="form"
                onGranted={granted}
              />
            </>
          ) : session ? (
            <p>Ask whoever sent it to open it to anyone with the link.</p>
          ) : (
            <>
              <p>
                It may be closed, or only for people with an account. If you have one, sign in and
                we'll bring you back here.
              </p>
              <div>
                <Button asChild>
                  <Link href={signInLink(shape)}>Sign in</Link>
                </Button>
              </div>
            </>
          )}
        </section>
      );
    case "not-allowed":
      return (
        <EmptyState
          headingLevel={2}
          variant="no-access"
          title="This form isn't open to you"
          body="It may have been closed, or only some people can answer it. Ask whoever sent it."
        />
      );
    case "missing":
      return (
        <EmptyState
          headingLevel={2}
          title="This form is no longer here"
          body="It may have been deleted. Ask whoever sent it for a new link."
        />
      );
    case "unreadable":
      return (
        <EmptyState
          headingLevel={2}
          title="There's no form we can show here"
          body="The link leads to something else, or to a kind of form this page can't show."
        />
      );
    default:
      return (
        <ErrorState error="unreachable" actions={{ retry }}>
          <p>We couldn't reach this form. Check your connection and try again.</p>
        </ErrorState>
      );
  }
}

const sendProblems: Partial<Record<FillProblem, string>> = {
  "not-allowed":
    "This form isn't taking answers any more. Your answers were not sent. They are still on this device.",
  "too-large":
    "There's no room for one of your files where this form is kept. Your answers were not sent.",
  unreachable:
    "A file didn't arrive, so your answers were not sent. Check your connection and try again.",
  "too-long": "Your answers are too long to send. Shorten the longest one and try again.",
  uncertain:
    "We couldn't tell whether your answers arrived. Send them again: they will only be counted once.",
};
const notSent = "Your answers were not sent. They are still here, so you can try again.";

function Answering({
  shape,
  session,
  opened: { model, route, closed },
}: {
  shape: string;
  session: PodSession | undefined;
  opened: Opened;
}) {
  const person = session?.webId;
  const asksFiles = model.fields.filter(({ files }) => files);
  /** A file can't be kept on the device, so neither is the answer that names it. */
  const words = (inputs: Inputs): Inputs =>
    Object.fromEntries(
      Object.entries(inputs).filter(([key]) => !asksFiles.some((field) => field.key === key)),
    );
  const [draft, setDraft] = useState(() => {
    const kept = loadDraft(person, shape);
    // A question that asks for a file now may have asked for words when they were typed.
    return kept
      ? { ...kept, inputs: words(kept.inputs) }
      : { id: crypto.randomUUID(), inputs: {} as Inputs };
  });
  const [restored, setRestored] = useState(() => Object.keys(draft.inputs).length > 0);
  const [named, setNamed] = useState(false);
  const [copying, setCopying] = useState(false);
  const [status, setStatus] = useState<"writing" | "sending" | "sent">("writing");
  const [problem, setProblem] = useState<string>();
  const [progress, setProgress] = useState<string>();
  const [marks, setMarks] = useState<Score>();
  /** Files wait here until they are sent. `arrived` says where each one went. */
  const [chosen] = useState<ChosenFiles>(() => new Map());
  /** Going back a page shows the pictures again without asking for them again. */
  const [pictures] = useState(() => new Map<string, Promise<Blob>>());
  const picture = (name: string) => {
    const known = pictures.get(name);
    if (known) return known;
    const asked = openPicture(model, name, { route, session });
    pictures.set(name, asked);
    asked.catch(() => pictures.delete(name));
    return asked;
  };
  const [arrived] = useState(() => new Map<string, string>());
  const [copyFailed, setCopyFailed] = useState<{ values: FormValues; form: FormModel }>();
  /** State arrives a render later than a second press; this does not. */
  const sending = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (status === "sent") heading.current?.focus();
  }, [status]);
  const { host } = new URL(shape);
  const own = isOwnForm(session, shape);
  const fresh = () => {
    dropDraft(person, shape);
    setDraft({ id: crypto.randomUUID(), inputs: {} });
    setRestored(false);
    setProblem(undefined);
  };
  // Someone who opened the form in time can finish, for as long as the storage takes answers.
  const over = own && hasClosed(model);
  const keepCopy = async (values: FormValues, form: FormModel) => {
    if (!session) return;
    setCopyFailed(undefined);
    try {
      await (await openForms(session)).store.keepCopy(form, values);
    } catch {
      setCopyFailed({ values, form });
    }
  };
  const send = async (values: FormValues, form: FormModel) => {
    if (sending.current) return;
    if (!navigator.onLine) {
      setProblem(
        "You're offline. Your answers are kept on this device. Send them when you're back.",
      );
      return;
    }
    sending.current = true;
    setStatus("sending");
    setProblem(undefined);
    try {
      const { files, values: stored } = await sendFiles(form, values, {
        id: draft.id,
        route,
        session,
        chosen,
        sent: arrived,
        progress: (number, count) =>
          setProgress(count === 1 ? "Sending the file…" : `Sending file ${number} of ${count}…`),
      });
      setProgress(undefined);
      await sendAnswer(form, stored, {
        id: draft.id,
        route,
        session,
        files,
        ...(named && person ? { sender: person } : {}),
      });
      fresh();
      chosen.clear();
      arrived.clear();
      if (model.quiz?.shown) setMarks(assessment(model, stored));
      setStatus("sent");
      if (route === "own") signalAnswers();
      if (copying) await keepCopy(stored, form);
    } catch (error) {
      setStatus("writing");
      const why = (error instanceof FillError && sendProblems[error.problem]) || notSent;
      // Only the author can delete what has arrived, so nobody should think it can be taken back.
      setProblem(
        arrived.size
          ? `${why} ${arrived.size === 1 ? "One file has" : `${arrived.size} files have`} arrived already, and can't be taken back.`
          : why,
      );
    } finally {
      setProgress(undefined);
      sending.current = false;
    }
  };
  if (status === "sent")
    return (
      <section className="fm-stack fm-card">
        <h1 ref={heading} tabIndex={-1}>
          Your answers were sent
        </h1>
        {model.thanks && <p className="fm-thanks">{model.thanks}</p>}
        <p className={model.thanks ? "fm-muted" : undefined}>
          {own
            ? "You'll find them with the other answers to this form."
            : `Whoever made “${model.label ?? "this form"}” can read them now.`}
        </p>
        {marks && <Marks score={marks} />}
        {model.quiz && !marks && !own && (
          <p className="fm-muted">Whoever made it sees your marks. They aren't shown here.</p>
        )}
        {copyFailed && (
          <div role="alert" className="fm-notice">
            <p>We couldn't keep a copy in your own storage.</p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => void keepCopy(copyFailed.values, copyFailed.form)}
            >
              Try the copy again
            </Button>
          </div>
        )}
        <div className="fm-actions">
          <Button variant="outline" onClick={() => setStatus("writing")}>
            Send another answer
          </Button>
          {session && <Link href="/forms">Go to your forms</Link>}
        </div>
      </section>
    );
  return (
    <div className="fm-stack">
      {own && (
        <div className="fm-notice">
          <p>
            {over
              ? "The last day for answers has passed, so other people can't send any. Change the day below the questions."
              : closed
                ? "Only you can see this form. Open it for answers and other people can fill it in."
                : "This is your own form, as other people see it."}
          </p>
          {session && (
            <Link
              href={`/forms?form=${encodeURIComponent(formParam(formDocument(shape), new URL("forms/", session.storageUrl).href))}`}
            >
              Go to the form
            </Link>
          )}
        </div>
      )}
      {restored && (
        <div role="status" className="fm-notice">
          <p>
            We kept the answers you had started on this device.
            {asksFiles.length > 0 && " Files aren't kept, so choose them again."}
          </p>
          <Button size="sm" variant="outline" onClick={fresh}>
            Start again
          </Button>
        </div>
      )}
      <div aria-busy={status === "sending"} className="fm-card">
        <AnswerForm
          // A new answer starts with nothing marked as wrong.
          key={draft.id}
          answerId={draft.id}
          form={model}
          inputs={draft.inputs}
          chosen={chosen}
          picture={picture}
          change={(inputs) => {
            const next = { ...draft, inputs };
            setDraft(next);
            keepDraft(person, shape, { ...next, inputs: words(inputs) });
          }}
          disabled={status === "sending" || closed || over}
          submitLabel={status === "sending" ? (progress ?? "Sending…") : "Send answers"}
          submit={(values, form) => void send(values, form)}
        >
          {!own && (
            <section className="fm-who" aria-label="Who sees your answers">
              <p>
                <strong>Who sees your answers</strong>
              </p>
              <p>
                They go to whoever made this form, in their storage at <strong>{host}</strong>. That
                person can read and keep them. Other people who answer can't see them.
              </p>
              <p>
                {route === "account"
                  ? "They are sent with your account, so that storage can tell who you are."
                  : "Your name isn't sent unless you add it."}{" "}
                You can't take answers back after sending, so never put a password or card number in
                a form.
              </p>
              {person && (
                <>
                  <Label className="fm-choice" htmlFor="fm-named">
                    <Checkbox
                      id="fm-named"
                      checked={named}
                      disabled={status === "sending"}
                      onCheckedChange={(value) => setNamed(value === true)}
                    />
                    <span>Tell them who I am, with my account address</span>
                  </Label>
                  <Label className="fm-choice" htmlFor="fm-copy">
                    <Checkbox
                      id="fm-copy"
                      checked={copying}
                      disabled={status === "sending"}
                      onCheckedChange={(value) => setCopying(value === true)}
                    />
                    <span>
                      Keep a private copy in my own storage
                      {asksFiles.length > 0 && ", without the files"}
                    </span>
                  </Label>
                </>
              )}
            </section>
          )}
          {problem && (
            <p role="alert" className="fm-problem">
              {problem}
            </p>
          )}
        </AnswerForm>
      </div>
    </div>
  );
}
