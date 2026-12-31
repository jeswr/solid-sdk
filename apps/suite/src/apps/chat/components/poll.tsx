// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
/** A question with answers to choose from: asking one, and voting in it. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  IconButton,
  Input,
  Label,
  Switch,
  toast,
} from "@jeswr/suite-ui";
import { Check, ListChecks, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { keepKeyboard, watchKeyboardFields } from "@/shell/phone/keyboard";
import { RequiresOnline, useNeedsConnection } from "@/shell/sync/requires-online";
import { classifyChatError, type Message } from "../lib/client";
import {
  ChatModelError,
  checkedPoll,
  MAX_POLL_ANSWER,
  MAX_POLL_ANSWERS,
  MAX_POLL_QUESTION,
  MIN_POLL_ANSWERS,
  type Poll,
  type PollInput,
  type PollVote,
} from "../lib/model";
import { personLabel } from "../lib/text";
import { useChat, useChatActions } from "../state/chat-context";
import { pollDraftKey } from "../state/local-state";
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import "./chat-poll.css";

/** How long a vote that was just saved is shown although a refresh has not brought it back yet. */
const SETTLES_MS = 5_000;
const CLOSED_BEFORE_CHANGE = "This poll was closed. Your last change wasn't counted.";
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((each) => b.includes(each));
const countOf = (count: number) => `${count} ${count === 1 ? "vote" : "votes"}`;

/** What the reader chose, at once, while it is saved; quick changes send only the last one. */
function useOwnVote(url: string, message: Message, refreshThread?: () => void) {
  const { session } = useChat();
  const actions = useChatActions();
  const { webId } = session;
  const closed = message.poll?.closed !== undefined;
  const [choice, setChoice] = useState<{
    answers: readonly string[];
    status: "pending" | "timed-out" | "confirmed";
  }>();
  const next = useRef<readonly string[]>(undefined);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (!choice || saving || session.active?.() === false) return;
    const saved = message.votes?.find(({ voter }) => voter === webId)?.answers ?? [];
    const counted = same(saved, choice.answers);
    if (closed) {
      if (!counted) toast.error(CLOSED_BEFORE_CHANGE);
      setChoice(undefined);
    } else if (counted) {
      // Our write can appear in the open poll before the author publishes an older count.
      if (choice.status !== "confirmed") setChoice({ ...choice, status: "confirmed" });
    } else if (choice.status === "confirmed") {
      // Another device has since changed the vote in the open poll.
      setChoice(undefined);
    } else if (choice.status === "pending") {
      // A slow refresh ends the temporary tick. We still need the choice at close.
      const timer = setTimeout(() => setChoice({ ...choice, status: "timed-out" }), SETTLES_MS);
      return () => clearTimeout(timer);
    }
  }, [message.votes, webId, choice, saving, closed, session]);
  const choose = async (answers: readonly string[]) => {
    setChoice({ answers, status: "pending" });
    next.current = answers;
    if (saving) return;
    setSaving(true);
    try {
      while (next.current && session.active?.() !== false) {
        const sending = next.current;
        next.current = undefined;
        try {
          await actions.vote(url, message.id, sending);
        } catch (error) {
          if (session.active?.() === false) return;
          const forbidden = classifyChatError(error) === "forbidden";
          const ended = error instanceof ChatModelError && error.code === "closed";
          // A later tap is a complete choice in its own right, even if this write failed.
          if (next.current && !forbidden && !ended) continue;
          next.current = undefined;
          setChoice(undefined);
          toast.error(
            forbidden
              ? "You don't have access"
              : ended
                ? CLOSED_BEFORE_CHANGE
                : "Couldn't save your vote. Try again.",
          );
        }
      }
    } finally {
      if (session.active?.() !== false) {
        setSaving(false);
        refreshThread?.();
      }
    }
  };
  const votes = message.votes ?? [];
  const saved = votes.find(({ voter }) => voter === webId)?.answers ?? [];
  const own = !closed && choice?.status === "pending" ? choice.answers : saved;
  const others = votes.filter(({ voter }) => voter !== session.webId);
  const all: PollVote[] = own.length
    ? [...others, { voter: session.webId, answers: own }]
    : [...others];
  return { own, all, choose, saving };
}
/** The poll in place of the message's words. */
export function PollCard({
  url,
  message,
  poll,
  own: isOwn,
  readOnly = false,
  refreshThread,
}: {
  url: string;
  message: Message;
  poll: Poll;
  /** The reader asked it, and so can close it. */
  own: boolean;
  readOnly?: boolean | undefined;
  refreshThread?: (() => void) | undefined;
}) {
  const heading = useId();
  const { session } = useChat();
  const actions = useChatActions();
  const offline = useNeedsConnection();
  const { own, all, choose, saving } = useOwnVote(url, message, refreshThread);
  const [closing, setClosing] = useState(false);
  const [closedHere, setClosedHere] = useState(false);
  const closed = closedHere || poll.closed !== undefined;
  const pick = (id: string) => {
    if (own.includes(id)) return void choose(own.filter((each) => each !== id));
    void choose(poll.multiple ? [...own, id] : [id]);
  };
  const close = async () => {
    setClosing(true);
    try {
      await actions.closePoll(url, message.id);
      if (session.active?.() === false) return;
      setClosedHere(true);
      refreshThread?.();
    } catch (error) {
      if (session.active?.() === false) return;
      toast.error(
        classifyChatError(error) === "forbidden"
          ? "You don't have access"
          : "Couldn't close the poll. Try again.",
      );
    }
    setClosing(false);
  };
  return (
    <section
      className="chat-poll"
      data-multiple={poll.multiple ? "" : undefined}
      aria-labelledby={heading}
      aria-busy={closing || saving || undefined}
    >
      <p className="chat-poll-question" id={heading}>
        {poll.question}
      </p>
      <p className="chat-poll-hint">
        {closed ? "Poll closed" : poll.multiple ? "Choose one or more" : "Choose one"}
      </p>
      <ul>
        {poll.answers.map(({ id, text }) => {
          const count = all.filter(({ answers }) => answers.includes(id)).length;
          const chosen = own.includes(id);
          return (
            <li key={id}>
              <button
                type="button"
                className="chat-poll-answer"
                aria-pressed={chosen}
                aria-label={`${text}, ${countOf(count)}${chosen ? ", including yours" : ""}`}
                disabled={closed || closing || readOnly || offline.disabled}
                onClick={() => pick(id)}
              >
                <span className="chat-poll-mark" aria-hidden="true">
                  {chosen && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="chat-poll-text">{text}</span>{" "}
                <span className="chat-poll-count">{count}</span>
                <span className="chat-poll-bar" aria-hidden="true">
                  <span style={{ width: `${all.length ? (100 * count) / all.length : 0}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Dialog>
        <div className="chat-poll-foot">
          <span role="status">
            {all.length
              ? `${all.length} ${all.length === 1 ? "person" : "people"} voted`
              : "No votes yet"}
          </span>
          {all.length > 0 && (
            <DialogTrigger asChild>
              <Button size="sm" variant="link">
                View votes
              </Button>
            </DialogTrigger>
          )}
          {isOwn && !closed && !readOnly && (
            <RequiresOnline>
              <Button
                size="sm"
                variant="link"
                disabled={closing || saving}
                onClick={() => void close()}
              >
                Close poll
              </Button>
            </RequiresOnline>
          )}
        </div>
        <DialogContent
          className="chat-dialog"
          onOpenAutoFocus={(event) => {
            // Focusing Close would open its tooltip and take the first Escape.
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>Votes</DialogTitle>
            <DialogDescription>{poll.question}</DialogDescription>
          </DialogHeader>
          {poll.answers.map(({ id, text }) => (
            <VotersOf
              key={id}
              text={text}
              votes={all.filter(({ answers }) => answers.includes(id))}
            />
          ))}
        </DialogContent>
      </Dialog>
    </section>
  );
}
function VotersOf({ text, votes }: { text: string; votes: readonly PollVote[] }) {
  const heading = useId();
  return (
    <section className="chat-poll-voters" aria-labelledby={heading}>
      <h3 id={heading}>
        {text} <span>{countOf(votes.length)}</span>
      </h3>
      <ul>
        {votes.map(({ voter }) => (
          <Voter key={voter} webId={voter} />
        ))}
      </ul>
    </section>
  );
}
function Voter({ webId }: { webId: string }) {
  const { session } = useChat();
  const { displayName } = useProfile(webId);
  const name = displayName || personLabel(webId);
  return (
    <li>
      <ChatAvatar id={webId} name={name} small />
      <span>{webId === session.webId ? "You" : name}</span>
    </li>
  );
}
/** One attempt keeps its name, so trying again after a lost answer never asks twice. */
export interface PollAttempt {
  id: string;
  at: Date;
}
type Row = { key: number; text: string };
interface PollDraft {
  question: string;
  rows: Row[];
  multiple: boolean;
  attempt?: { id: string; at: string };
}
function pollInput({ question, rows, multiple }: PollDraft) {
  return checkedPoll({
    question,
    answers: rows.map(({ text }) => text).filter((text) => text.trim()),
    multiple,
  });
}
/** Row keys, empty answers and spacing do not change what will be sent. Order does. */
function samePoll(before: PollDraft, after: PollDraft): boolean {
  try {
    return JSON.stringify(pollInput(before)) === JSON.stringify(pollInput(after));
  } catch {
    return false;
  }
}
function pollDraft(stored: string): PollDraft {
  if (stored) {
    try {
      const { question, rows, multiple, attempt } = JSON.parse(stored);
      if (
        typeof question === "string" &&
        typeof multiple === "boolean" &&
        Array.isArray(rows) &&
        rows.length >= MIN_POLL_ANSWERS &&
        rows.length <= MAX_POLL_ANSWERS &&
        rows.every((row) => Number.isSafeInteger(row.key) && typeof row.text === "string")
      ) {
        const retry =
          typeof attempt?.id === "string" &&
          typeof attempt.at === "string" &&
          Number.isFinite(Date.parse(attempt.at));
        return { question, rows, multiple, ...(retry && { attempt }) };
      }
    } catch {
      // A damaged local draft must not prevent opening the conversation.
    }
  }
  return {
    question: "",
    rows: [
      { key: 0, text: "" },
      { key: 1, text: "" },
    ],
    multiple: false,
  };
}
/** "Create poll" beside Attach, and the dialog it opens. The unsent question belongs to this
 * account and room, separately from the message draft, even after leaving or reloading. */
export function PollButton({
  room,
  onCreate,
  disabled = false,
}: {
  room: string;
  /** Resolves once the poll is in the conversation. */
  onCreate: (poll: PollInput, attempt: PollAttempt) => Promise<void>;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const key = pollDraftKey(room);
  const { local, session } = useChat();
  const viewed = useSyncExternalStore(
    local.subscribe,
    () => local.draftEntry(key),
    () => undefined,
  );
  const draft = pollDraft(viewed?.text ?? "");
  const { question, rows, multiple, attempt } = draft;
  const [problem, setProblem] = useState<{ text: string; field?: string }>();
  const [sending, setSending] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const values = rows.map(({ text }) => text.replace(/\s+/g, " ").trim());
  const answers = values.filter(Boolean);
  const field = (name: string) => {
    const fieldId = `${id}-${name}`;
    const invalid = problem?.field === fieldId;
    return {
      id: fieldId,
      "aria-invalid": invalid || undefined,
      "aria-describedby": invalid ? `${id}-problem` : undefined,
    };
  };
  // Focus after the error takes its place so a phone scrolls to the right input.
  useEffect(() => {
    if (problem?.field) document.getElementById(problem.field)?.focus();
  }, [problem]);
  const change = (patch: Partial<PollDraft>) => {
    const next: PollDraft = { question, rows, multiple, ...patch };
    if (attempt && samePoll(draft, next)) next.attempt = attempt;
    const empty =
      !next.question &&
      !next.rows.some((row) => row.text) &&
      next.rows.length === 2 &&
      !next.multiple;
    void local.savePollDraft(key, empty ? "" : JSON.stringify(next), false, viewed);
    setProblem(undefined);
  };
  const add = () => {
    const key = Math.max(...rows.map((row) => row.key)) + 1;
    change({ rows: [...rows, { key, text: "" }] });
    setTimeout(() => list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus());
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The dialog is inside the message form for React, which would send what is written there.
    event.stopPropagation();
    if (sending || disabled) return;
    if (!question.trim()) return setProblem({ text: "Write a question.", field: `${id}-question` });
    if (answers.length < MIN_POLL_ANSWERS)
      return setProblem({
        text: "Give at least two answers.",
        field: `${id}-answer-${values.indexOf("")}`,
      });
    const duplicate = values.findIndex((value, index) => value && values.indexOf(value) !== index);
    if (duplicate >= 0)
      return setProblem({
        text: "Two answers are the same. Change or remove one.",
        field: `${id}-answer-${duplicate}`,
      });
    setProblem(undefined);
    setSending(true);
    try {
      const poll = pollInput(draft);
      const sending = attempt ?? { id: crypto.randomUUID(), at: new Date().toISOString() };
      const snapshot = JSON.stringify({ question, rows, multiple, attempt: sending });
      const revision = await local.savePollDraft(key, snapshot, true, viewed);
      if (
        !revision ||
        local.draftEntry(key).version !== viewed?.version ||
        session.active?.() === false
      )
        return;
      await onCreate(poll, { id: sending.id, at: new Date(sending.at) });
      await local.clearSentPoll(key, revision);
      if (session.active?.() === false) return;
      setOpen(false);
    } catch (error) {
      if (session.active?.() === false) return;
      setProblem({
        text:
          classifyChatError(error) === "forbidden"
            ? "You don't have access"
            : "Couldn't create the poll. Your answers are still here. Try again.",
      });
    } finally {
      setSending(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(now) => !sending && setOpen(now)}>
      <RequiresOnline>
        <DialogTrigger asChild disabled={disabled}>
          <IconButton label="Create poll" variant="ghost" className="chat-poll-new">
            <ListChecks size={18} aria-hidden="true" />
          </IconButton>
        </DialogTrigger>
      </RequiresOnline>
      <DialogContent className="chat-dialog chat-poll-dialog">
        <DialogHeader>
          <DialogTitle>Create poll</DialogTitle>
          <DialogDescription>
            Everyone in the conversation can vote, and sees who chose what.
          </DialogDescription>
        </DialogHeader>
        <form ref={watchKeyboardFields} onSubmit={(event) => void submit(event)} noValidate>
          <div className="chat-poll-fields">
            <div>
              <Label htmlFor={`${id}-question`}>Question</Label>
              <Input
                {...field("question")}
                value={question}
                maxLength={MAX_POLL_QUESTION}
                autoComplete="off"
                readOnly={sending}
                onChange={(event) => change({ question: event.target.value })}
              />
            </div>
            <fieldset className="chat-poll-rows" disabled={sending}>
              <legend>Answers</legend>
              <ul ref={list}>
                {rows.map(({ key, text }, index) => (
                  <li key={key}>
                    <Input
                      {...field(`answer-${index}`)}
                      aria-label={`Answer ${index + 1}`}
                      placeholder={`Answer ${index + 1}`}
                      value={text}
                      maxLength={MAX_POLL_ANSWER}
                      autoComplete="off"
                      onChange={(event) =>
                        change({
                          rows: rows.map((row) =>
                            row.key === key ? { key, text: event.target.value } : row,
                          ),
                        })
                      }
                    />
                    {rows.length > MIN_POLL_ANSWERS && (
                      <IconButton
                        label={`Remove answer ${index + 1}`}
                        variant="ghost"
                        onClick={() => {
                          change({ rows: rows.filter((row) => row.key !== key) });
                          list.current?.querySelector("input")?.focus();
                        }}
                      >
                        <X size={16} aria-hidden="true" />
                      </IconButton>
                    )}
                  </li>
                ))}
              </ul>
              {rows.length < MAX_POLL_ANSWERS && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onMouseDown={keepKeyboard}
                  onClick={add}
                >
                  <Plus size={16} aria-hidden="true" /> Add answer
                </Button>
              )}
            </fieldset>
            <div className="chat-poll-several">
              <Label htmlFor={`${id}-several`}>Allow several answers</Label>
              <Switch
                id={`${id}-several`}
                checked={multiple}
                disabled={sending}
                onCheckedChange={(multiple) => change({ multiple })}
              />
            </div>
          </div>
          <p className="chat-poll-problem" role="alert" id={`${id}-problem`}>
            {problem?.text ??
              (viewed?.unsavedFrom &&
                "Couldn't save this poll on this device. Keep this tab open and try again.")}
          </p>
          <DialogFooter data-form-actions="">
            <Button
              type="button"
              variant="outline"
              disabled={sending}
              onClick={() => setOpen(false)}
            >
              Cancel
            </Button>
            <Button type="submit" onMouseDown={keepKeyboard} disabled={sending || disabled}>
              {sending ? "Creating…" : "Create"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
