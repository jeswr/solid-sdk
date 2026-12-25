// AUTHORED-BY Claude Opus 5.6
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
  IconButton,
  Input,
  Label,
  Switch,
  toast,
} from "@jeswr/suite-ui";
import { Check, ListChecks, Plus, X } from "lucide-react";
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import { RequiresOnline, useNeedsConnection } from "@/shell/sync/requires-online";
import type { Message } from "../lib/client";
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
import { ChatAvatar } from "./avatar";
import { useProfile } from "./chat-app";
import "./chat-poll.css";

/** How long a vote that was just saved is shown although a refresh has not brought it back yet. */
const SETTLES_MS = 5_000;
const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((each) => b.includes(each));
const countOf = (count: number) => `${count} ${count === 1 ? "vote" : "votes"}`;

/** What the reader chose, at once, while it is saved; quick changes send only the last one. */
function useOwnVote(url: string, message: Message) {
  const { session } = useChat();
  const actions = useChatActions();
  const votes = message.votes ?? [];
  const saved = votes.find(({ voter }) => voter === session.webId)?.answers ?? [];
  const [pending, setPending] = useState<readonly string[]>();
  const next = useRef<readonly string[]>(undefined);
  const saving = useRef(false);
  const doneAt = useRef(0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: looked at whenever the votes are read again
  useEffect(() => {
    if (!pending || saving.current) return;
    if (same(saved, pending) || Date.now() - doneAt.current > SETTLES_MS) setPending(undefined);
  }, [message.votes, pending]);
  const choose = async (answers: readonly string[]) => {
    setPending(answers);
    next.current = answers;
    if (saving.current) return;
    saving.current = true;
    try {
      while (next.current) {
        const sending = next.current;
        next.current = undefined;
        await actions.vote(url, message.id, sending);
      }
    } catch (error) {
      next.current = undefined;
      setPending(undefined);
      toast.error(
        error instanceof ChatModelError && error.code === "closed"
          ? "This poll was closed. Your last change wasn't counted."
          : "Couldn't save your vote. Try again.",
      );
    } finally {
      saving.current = false;
      doneAt.current = Date.now();
    }
  };
  const own = pending ?? saved;
  const others = votes.filter(({ voter }) => voter !== session.webId);
  const all: PollVote[] = own.length
    ? [...others, { voter: session.webId, answers: own }]
    : [...others];
  return { own, all, choose };
}
/** The poll in place of the message's words. */
export function PollCard({
  url,
  message,
  poll,
  own: isOwn,
  readOnly = false,
}: {
  url: string;
  message: Message;
  poll: Poll;
  /** The reader asked it, and so can close it. */
  own: boolean;
  readOnly?: boolean | undefined;
}) {
  const heading = useId();
  const actions = useChatActions();
  const offline = useNeedsConnection();
  const { own, all, choose } = useOwnVote(url, message);
  const [showing, setShowing] = useState(false);
  const [closing, setClosing] = useState(false);
  const closed = poll.closed !== undefined;
  const pick = (id: string) => {
    if (own.includes(id)) return void choose(own.filter((each) => each !== id));
    void choose(poll.multiple ? [...own, id] : [id]);
  };
  const close = async () => {
    setClosing(true);
    try {
      await actions.closePoll(url, message.id);
    } catch {
      toast.error("Couldn't close the poll. Try again.");
    }
    setClosing(false);
  };
  return (
    <section className="chat-poll" aria-labelledby={heading}>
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
                disabled={closed || readOnly || offline.disabled}
                onClick={() => pick(id)}
              >
                <span className="chat-poll-mark" aria-hidden="true">
                  {chosen && <Check size={12} strokeWidth={3} />}
                </span>
                <span className="chat-poll-text">{text}</span>
                <span className="chat-poll-count">{count}</span>
                <span className="chat-poll-bar" aria-hidden="true">
                  <span style={{ width: `${all.length ? (100 * count) / all.length : 0}%` }} />
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="chat-poll-foot">
        <span role="status">
          {all.length
            ? `${all.length} ${all.length === 1 ? "person" : "people"} voted`
            : "No votes yet"}
        </span>
        {all.length > 0 && (
          <Button size="sm" variant="link" onClick={() => setShowing(true)}>
            View votes
          </Button>
        )}
        {isOwn && !closed && !readOnly && (
          <RequiresOnline>
            <Button size="sm" variant="link" disabled={closing} onClick={() => void close()}>
              Close poll
            </Button>
          </RequiresOnline>
        )}
      </div>
      <Dialog open={showing} onOpenChange={setShowing}>
        <DialogContent className="chat-dialog">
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
const emptyRows = (): Row[] => [
  { key: 0, text: "" },
  { key: 1, text: "" },
];
/** "Create poll" beside Attach, and the dialog it opens. */
export function PollButton({
  onCreate,
  disabled = false,
}: {
  /** Resolves once the poll is in the conversation. */
  onCreate: (poll: PollInput, attempt: PollAttempt) => Promise<void>;
  disabled?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [question, setQuestion] = useState("");
  const [rows, setRows] = useState<Row[]>(emptyRows);
  const [multiple, setMultiple] = useState(false);
  const [problem, setProblem] = useState("");
  const [sending, setSending] = useState(false);
  const attempt = useRef<{ of: string; as: PollAttempt }>(undefined);
  const added = useRef(2);
  const list = useRef<HTMLUListElement>(null);
  const answers = rows.map(({ text }) => text.replace(/\s+/g, " ").trim()).filter(Boolean);
  const change = (key: number, text: string) =>
    setRows((now) => now.map((row) => (row.key === key ? { key, text } : row)));
  const add = () => {
    setRows((now) => [...now, { key: added.current++, text: "" }]);
    setTimeout(() => list.current?.querySelector<HTMLInputElement>("li:last-child input")?.focus());
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    // The dialog is inside the message form for React, which would send what is written there.
    event.stopPropagation();
    if (sending) return;
    if (!question.trim()) return setProblem("Write a question.");
    if (answers.length < MIN_POLL_ANSWERS) return setProblem("Give at least two answers.");
    if (new Set(answers).size < answers.length)
      return setProblem("Two answers are the same. Change or remove one.");
    setProblem("");
    setSending(true);
    try {
      const poll = checkedPoll({ question, answers, multiple });
      const of = JSON.stringify(poll);
      if (attempt.current?.of !== of)
        attempt.current = { of, as: { id: crypto.randomUUID(), at: new Date() } };
      await onCreate(poll, attempt.current.as);
      attempt.current = undefined;
      setOpen(false);
      setQuestion("");
      setRows(emptyRows());
      setMultiple(false);
    } catch {
      setProblem("Couldn't create the poll. It is still here: try again.");
    }
    setSending(false);
  };
  return (
    <>
      <RequiresOnline>
        <IconButton
          label="Create poll"
          variant="ghost"
          className="chat-poll-new"
          disabled={disabled}
          onClick={() => setOpen(true)}
        >
          <ListChecks size={18} aria-hidden="true" />
        </IconButton>
      </RequiresOnline>
      <Dialog open={open} onOpenChange={(now) => !sending && setOpen(now)}>
        <DialogContent className="chat-dialog">
          <DialogHeader>
            <DialogTitle>Create poll</DialogTitle>
            <DialogDescription>
              Everyone in the conversation can vote, and sees who chose what.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void submit(event)} noValidate>
            <div>
              <Label htmlFor={`${id}-question`}>Question</Label>
              <Input
                id={`${id}-question`}
                value={question}
                maxLength={MAX_POLL_QUESTION}
                autoComplete="off"
                onChange={(event) => setQuestion(event.target.value)}
              />
            </div>
            <fieldset className="chat-poll-rows">
              <legend>Answers</legend>
              <ul ref={list}>
                {rows.map(({ key, text }, index) => (
                  <li key={key}>
                    <Input
                      aria-label={`Answer ${index + 1}`}
                      value={text}
                      maxLength={MAX_POLL_ANSWER}
                      autoComplete="off"
                      onChange={(event) => change(key, event.target.value)}
                    />
                    {rows.length > MIN_POLL_ANSWERS && (
                      <IconButton
                        label={`Remove answer ${index + 1}`}
                        variant="ghost"
                        onClick={() => {
                          setRows((now) => now.filter((row) => row.key !== key));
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
                <Button type="button" size="sm" variant="ghost" onClick={add}>
                  <Plus size={16} aria-hidden="true" /> Add answer
                </Button>
              )}
            </fieldset>
            <div className="chat-poll-several">
              <Label htmlFor={`${id}-several`}>Allow several answers</Label>
              <Switch id={`${id}-several`} checked={multiple} onCheckedChange={setMultiple} />
            </div>
            <p className="chat-poll-problem" role="alert">
              {problem}
            </p>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={sending}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={sending}>
                {sending ? "Creating…" : "Create"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
