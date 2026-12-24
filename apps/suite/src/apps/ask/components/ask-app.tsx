// AUTHORED-BY Codex (GPT-6.1 Sol)
// AUTHORED-BY Claude Opus 5.5
// AUTHORED-BY Codex GPT-6
// AUTHORED-BY Claude Opus 5.6
"use client";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  EmptyState,
  ErrorState,
  IconButton,
  Label,
  LoadingSkeleton,
  Switch,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@jeswr/suite-ui";
import { ArrowUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { subscribeDateLocale } from "@/lib/dates";
import { type PodSession, PodSessionProvider } from "@/lib/session/pod-session";
import { AppFrame, AppHeading, AppSessionGuard, PodSessionGate } from "@/shell/app-frame";
import { useConnectionState } from "@/shell/sync/connection-state";
import { fillDemoSamples } from "../lib/demo-samples";
import { AskContext, useAsk } from "../state/ask-context";
import { AskController } from "../state/controller";
import { AskAnswer } from "./ask-answer";

// These apply only when an AnswerModel is configured (none is today).
const errors = {
  "not-configured": "No AI model is set up here.",
  "rate-limited": "The AI model has had too many questions for now. Try it again later.",
  network: "We couldn't reach the AI model.",
  invalid: "The AI model sent an incomplete reply.",
};

/** The question is kept after the #, which browsers never send to a server. */
const HASH = "#q=";
function savedQuestion(): string {
  try {
    const { hash } = location;
    return hash.startsWith(HASH) ? decodeURIComponent(hash.slice(HASH.length)).slice(0, 2000) : "";
  } catch {
    return "";
  }
}

function HowThisWorks({ onRefresh }: { onRefresh: () => void }) {
  const { controller, state } = useAsk();
  const { reading } = state;
  return (
    <details className="ask-how">
      <summary>How this works</summary>
      <p>
        Ask reads what your apps keep in your pod, such as events, tasks, notes, messages and
        payments. It finds the answer with fixed rules, on this device
        {controller.model ? ", unless you turn on AI answers" : " and without AI"}. Everything in an
        answer comes from the items listed under it.
      </p>
      <p>
        It can't read PDFs, pictures or other binary files. Inboxes are left out, because anyone can
        put things there
        {reading?.inboxUnidentified
          ? ", but your profile couldn't be read to find all of them, so an item from one may appear"
          : ""}
        . Your questions are not saved to your pod.
      </p>
      {reading && (
        <p>
          {reading.items.length.toLocaleString("en-GB")} items were read when you opened this page.
          {reading.limited &&
            " Some files were left out, because there are too many or they couldn't be read."}{" "}
          <Button variant="link" onClick={onRefresh}>
            Read my pod again
          </Button>
        </p>
      )}
    </details>
  );
}

const isTouch = () => matchMedia("(pointer: coarse) and (hover: none)").matches;

/** With `retry`, the pod could not be read: a question asked meanwhile stays, and waits for it. */
export function AskWorkspace({
  retry,
  onRefresh,
}: {
  retry?: (() => void) | undefined;
  onRefresh: () => void;
}) {
  const { controller, state } = useAsk();
  const [question, setQuestion] = useState(state.question);
  const [noAi, setNoAi] = useState(true);
  const connection = useConnectionState();
  const input = useRef<HTMLTextAreaElement>(null);
  const online = connection === "online";
  const { status, reading, progress, answer } = state;
  const hasModel = controller.model !== undefined;
  const ask = (value: string, how?: { scope?: string | undefined; leans?: boolean }) => {
    if (!value.trim()) return;
    setQuestion(value);
    void controller.ask(value, noAi, online, how);
  };
  // Each question has its own address, so that Back goes to the one before. It holds the whole
  // question, which can be opened by itself.
  const whole = status === "idle" ? "" : (answer?.asked ?? state.question);
  useEffect(() => {
    if (whole && savedQuestion() !== whole)
      history.pushState(null, "", `${HASH}${encodeURIComponent(whole)}`);
  }, [whole]);
  useEffect(() => {
    const page = location.pathname;
    const back = () => {
      if (location.pathname !== page) return;
      const saved = savedQuestion();
      setQuestion(saved);
      if (saved.trim()) void controller.ask(saved, true, true);
      else controller.clear();
    };
    addEventListener("popstate", back);
    return () => removeEventListener("popstate", back);
  }, [controller]);
  /** A question that was chosen, not typed: show its answer from the top. */
  const choose = (value: string) => {
    ask(value);
    input.current?.focus({ preventScroll: true });
    input.current?.form?.scrollIntoView?.({ block: "nearest" });
  };
  const waiting = status === "preparing" && !retry;
  const started = status !== "idle";
  return (
    <AppFrame
      app="ask"
      sidebar={
        <div className="ask-sidebar">
          <h2>Recent questions</h2>
          {state.recent.length ? (
            <ul>
              {state.recent.map((recent) => (
                <li key={recent}>
                  <Button variant="ghost" onClick={() => choose(recent)}>
                    {recent}
                  </Button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="ask-muted">Your questions appear here until you leave this page.</p>
          )}
        </div>
      }
    >
      <div className="ask-workspace" data-started={started || undefined}>
        <AppHeading>What would you like to know?</AppHeading>
        <form
          className="ask-question"
          onSubmit={(event) => {
            event.preventDefault();
            ask(question, { leans: true });
          }}
        >
          <Label htmlFor="ask-question" className="ask-sr">
            Your question
          </Label>
          <Textarea
            ref={input}
            id="ask-question"
            rows={1}
            value={question}
            maxLength={2000}
            enterKeyHint="search"
            placeholder={
              started ? "Ask a follow-up, or something new" : "Ask about your plans, people or money"
            }
            onChange={(event) => setQuestion(event.target.value)}
            onFocus={(event) => {
              if (isTouch() && started) event.currentTarget.select();
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (event.repeat) return;
                ask(question, { leans: true });
                // Typing the next question replaces this one. On a phone the keyboard would cover
                // the answer, so it goes, and the question is selected when the box is next used.
                if (isTouch()) event.currentTarget.blur();
                else event.currentTarget.select();
              }
            }}
          />
          {started && question && (
            <IconButton
              type="button"
              variant="ghost"
              label="Clear the question"
              onClick={() => {
                setQuestion("");
                input.current?.focus();
              }}
            >
              <X size={18} aria-hidden="true" />
            </IconButton>
          )}
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Ask"
                  disabled={!question.trim() || status === "answering"}
                >
                  <ArrowUp size={18} aria-hidden="true" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Ask</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </form>
        {hasModel && !controller.demo && (
          <div className="ask-mode">
            <Switch
              id="ask-no-ai"
              checked={noAi}
              onCheckedChange={(checked) => {
                setNoAi(checked);
                if (checked) controller.withoutModel();
              }}
            />
            <Label htmlFor="ask-no-ai">Answer without AI</Label>
          </div>
        )}
        <p className="ask-privacy">
          {hasModel && !noAi && !controller.demo
            ? "Before anything is sent to an AI model, you are asked."
            : "Answers come only from your pod. Your question stays on this device."}
        </p>
        {!online && (
          <p className="ask-notice" role="status">
            {reading
              ? "You're offline. Answers use what was read from your pod before."
              : "You're offline. Ask can answer once it has read your pod."}
          </p>
        )}
        {retry && (
          <ErrorState error="unreachable" actions={{ retry }}>
            <p>We couldn't read your pod, so there is nothing to answer from yet. Try again.</p>
          </ErrorState>
        )}
        <div
          className="ask-result"
          aria-live="polite"
          aria-busy={waiting || status === "answering"}
        >
          {status === "idle" && !retry && (
            <section className="ask-start" aria-label="Questions to try">
              {state.examples.map((example) => (
                <Button key={example} variant="outline" onClick={() => choose(example)}>
                  {example}
                </Button>
              ))}
              {!reading && (
                <p className="ask-muted">
                  Reading your pod{progress ? `, ${progress.read} files so far` : ""}. You can ask
                  now.
                </p>
              )}
              {reading && !state.examples.length && (
                <p className="ask-muted">
                  Your pod has little to answer from yet. Add an event, a task or a note, then ask
                  about it here.
                </p>
              )}
            </section>
          )}
          {waiting && (
            <>
              <p className="ask-asked">{state.question}</p>
              <LoadingSkeleton preset="document" count={2} label="Reading your pod to answer…" />
            </>
          )}
          {status === "answering" && (
            <LoadingSkeleton
              preset="document"
              count={2}
              label="Writing an answer from your items…"
            />
          )}
          {status === "error" && (
            <p className="ask-notice">
              {errors[state.error ?? "network"]} This answer was made without it.
            </p>
          )}
          {answer && status !== "answering" && status !== "preparing" && (
            <AskAnswer
              state={state}
              clock={controller.clock()}
              repeated={question.trim() === state.question}
              onAsk={choose}
              onScope={(scope) => ask(whole, { scope })}
            />
          )}
        </div>
        <HowThisWorks onRefresh={onRefresh} />
        {hasModel && (
          <Dialog
            open={status === "consent"}
            onOpenChange={(open) => {
              if (!open) controller.withoutModel();
            }}
          >
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Let an AI model write this answer?</DialogTitle>
                <DialogDescription>
                  Your question and the {state.sent.length} items below will be sent to the AI
                  provider. Nothing else is sent. Your choice lasts until you leave this page.
                </DialogDescription>
              </DialogHeader>
              <ul className="ask-sent">
                {state.sent.map((item) => (
                  <li key={item.url}>{item.title}</li>
                ))}
              </ul>
              <DialogFooter>
                <Button variant="outline" onClick={() => controller.withoutModel()}>
                  Answer without AI
                </Button>
                <Button
                  onClick={() => {
                    if (online) void controller.consent();
                    else controller.withoutModel();
                  }}
                >
                  Allow
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </div>
    </AppFrame>
  );
}

function Connected({ session }: { session: PodSession }) {
  const [controller, setController] = useState<AskController>();
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    // The question box is usable at once; answers wait until the pod has been read.
    // No model until the agent gateway offers a grounded completion.
    const created = new AskController({
      owner: session.displayName,
      demo: session.mode === "demo",
    });
    const question = savedQuestion();
    if (question.trim()) void created.ask(question, true, true);
    setController(created);
    return () => created.dispose();
  }, [session]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt explicitly reads the pod again
  useEffect(() => {
    if (!controller) return;
    const abort = new AbortController();
    setFailed(false);
    // The readers of every app's data are a large chunk that the question box does not need.
    void Promise.all([import("../lib/pod-items"), fillDemoSamples(session)])
      .then(([{ readPodItems }]) =>
        readPodItems(session, {
          signal: abort.signal,
          onProgress: (progress) => {
            if (progress.read % 25 === 0) controller.progress(progress);
          },
        }),
      )
      .then((reading) => controller.ready(reading))
      .catch(() => {
        if (!abort.signal.aborted) setFailed(true);
      });
    return () => abort.abort();
  }, [session, controller, attempt]);
  // An answer's sentences are written once, so another language or clock writes them again.
  useEffect(
    () =>
      subscribeDateLocale(() => {
        const reading = controller?.getSnapshot().reading;
        if (reading) void controller.ready(reading);
      }),
    [controller],
  );
  if (!controller) return null;
  const again = () => setAttempt((value) => value + 1);
  return (
    <AskContext value={controller}>
      <AskWorkspace retry={failed ? again : undefined} onRefresh={again} />
    </AskContext>
  );
}
export function AskApp() {
  return (
    <AppSessionGuard>
      <PodSessionProvider>
        <PodSessionGate
          loading={
            <>
              <AppHeading>Ask</AppHeading>
              <LoadingSkeleton label="Opening your pod…" />
            </>
          }
          signedOut={
            <EmptyState
              title="Sign in to ask your pod"
              body="Open your account from the suite to get started."
            />
          }
          error={() => <ErrorState error="unreachable" />}
        >
          {(session) => (
            <Connected
              key={`${session.mode}:${session.webId}:${session.storageUrl}`}
              session={session}
            />
          )}
        </PodSessionGate>
      </PodSessionProvider>
    </AppSessionGuard>
  );
}
