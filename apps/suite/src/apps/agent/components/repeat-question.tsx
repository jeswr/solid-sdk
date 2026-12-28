// AUTHORED-BY Claude Opus 5.6
"use client";
import type { ConversationTurn } from "@jeswr/agent-model";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  IconButton,
  Input,
  Label,
  ToggleGroup,
  ToggleGroupItem,
  toast,
} from "@jeswr/suite-ui";
import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { ConflictError } from "../lib/client";
import { useAgentInvalidate, useAgentQuery, useAgentWorkspace } from "../lib/hooks";
import {
  canRepeat,
  daysInWords,
  type Repeat,
  readRepeats,
  saveRepeat,
  stopRepeat,
  TooManyRepeats,
  timeInWords,
  WEEKDAYS,
  WORKDAYS,
} from "../lib/repeats";
import { whileSaving } from "../lib/while-saving";

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** What the owner has the agent answer at a set time. Empty until it is read. */
export function useRepeats(): readonly Repeat[] {
  const { client } = useAgentWorkspace();
  const query = useAgentQuery(client.paths.conversationRepeats, readRepeats);
  return query.status === "ready" ? query.data : [];
}

/** On one of the owner's messages: have it answered again by itself. */
export function RepeatQuestion({
  turn,
  repeats,
}: {
  turn: ConversationTurn;
  repeats: readonly Repeat[];
}) {
  const [open, setOpen] = useState(false);
  const known = repeats.find(({ question }) => question === turn.id);
  if (!canRepeat(turn)) return null;
  return (
    <>
      <IconButton
        variant="ghost"
        size="icon-sm"
        label={known ? "Change when this repeats" : "Repeat this question"}
        onClick={() => setOpen(true)}
      >
        <CalendarClock size={14} aria-hidden="true" />
      </IconButton>
      {open && (
        <RepeatDialog
          question={turn}
          current={repeats.find(({ conversation }) => conversation === turn.conversation)}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

/** Above a conversation whose question repeats: when, and a way to change or stop it. */
export function RepeatStrip({
  conversation,
  turns,
}: {
  conversation: string;
  turns: readonly ConversationTurn[];
}) {
  const { client } = useAgentWorkspace();
  const invalidate = useAgentInvalidate();
  const known = useRepeats().find((repeat) => repeat.conversation === conversation);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  if (!known) return null;
  const question = turns.find(({ id }) => id === known.question);
  const stop = async () => {
    setBusy(true);
    const again = async () => {
      try {
        await whileSaving(
          saveRepeat(client, { ...known, since: new Date().toISOString() }, "restore"),
        );
      } catch {
        toast.error("The question doesn't repeat again. Set it once more.");
      }
      invalidate(client.paths.conversationRepeats, true);
    };
    try {
      await whileSaving(stopRepeat(client, conversation, known));
      toast("The question no longer repeats", {
        action: { label: "Undo", onClick: () => void again() },
      });
    } catch (error) {
      toast.error(
        error instanceof ConflictError
          ? "This was changed somewhere else. Look at it again first."
          : "The question still repeats. Try again.",
      );
    }
    invalidate(client.paths.conversationRepeats, true);
    setBusy(false);
  };
  return (
    <section className="agent-chat-repeat" aria-label="Repeating question">
      <CalendarClock size={16} aria-hidden="true" />
      <p>
        Your agent answers a question here {daysInWords(known.days)} at {timeInWords(known, here())}
      </p>
      {question && (
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(true)}>
          Change
        </Button>
      )}
      <Button size="sm" variant="ghost" disabled={busy} onClick={() => void stop()}>
        Stop repeating
      </Button>
      {open && question && (
        <RepeatDialog question={question} current={known} close={() => setOpen(false)} />
      )}
    </section>
  );
}

function RepeatDialog({
  question,
  current,
  close,
}: {
  question: ConversationTurn;
  /** What repeats in this conversation, as it is on the screen already. */
  current: Repeat | undefined;
  close(): void;
}) {
  const { client, session } = useAgentWorkspace();
  const invalidate = useAgentInvalidate();
  const { conversation } = question;
  // What the owner saw when this opened. Anything newer isn't replaced without their knowing.
  const [choice] = useState({ shown: question, previous: current });
  const known = choice.previous?.question === question.id ? choice.previous : undefined;
  const other = choice.previous !== undefined && !known;
  const [days, setDays] = useState<readonly string[]>(known?.days ?? WORKDAYS);
  const [time, setTime] = useState(known?.time ?? "08:00");
  const [state, setState] = useState<"" | "saving" | "failed" | "full" | "changed">("");
  const save = async () => {
    setState("saving");
    try {
      await whileSaving(
        saveRepeat(
          client,
          {
            conversation,
            question: question.id,
            owner: session.webId,
            days: WEEKDAYS.filter((day) => days.includes(day)),
            time,
            // Other days for a time that was set elsewhere leave that time where it was.
            timeZone: known && known.time === time ? known.timeZone : here(),
            // A new time counts from now, so that it is never answered for one already past.
            since: new Date().toISOString(),
          },
          choice,
        ),
      );
      invalidate(client.paths.conversationRepeats, true);
      close();
    } catch (error) {
      if (error instanceof ConflictError) invalidate(client.paths.conversationRepeats, true);
      setState(
        error instanceof TooManyRepeats
          ? "full"
          : error instanceof ConflictError
            ? "changed"
            : "failed",
      );
    }
  };
  return (
    <Dialog open onOpenChange={(open) => !open && state !== "saving" && close()}>
      <DialogContent>
        <DialogTitle>Repeat this question</DialogTitle>
        <DialogDescription>
          Your agent answers it again in this conversation, with what is in your pod by then.
          {other && " It replaces the question that repeats here now."}
        </DialogDescription>
        <form
          className="agent-chat-rename"
          onSubmit={(event) => {
            event.preventDefault();
            if (state !== "saving" && days.length && time) void save();
          }}
        >
          <Label id="agent-repeat-days">Days</Label>
          <ToggleGroup
            type="multiple"
            variant="outline"
            aria-labelledby="agent-repeat-days"
            className="agent-repeat-days"
            value={[...days]}
            onValueChange={setDays}
          >
            {WEEKDAYS.map((day) => (
              <ToggleGroupItem key={day} value={day}>
                <span aria-hidden="true">{day.slice(0, 3)}</span>
                <span className="sr-only">{day}</span>
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Label htmlFor="agent-repeat-time">
            Time
            {known && known.time === time && known.timeZone !== here() && ` (${known.timeZone})`}
          </Label>
          <Input
            id="agent-repeat-time"
            type="time"
            required
            value={time}
            onChange={(event) => setTime(event.target.value.slice(0, 5))}
          />
          {!days.length && <p role="alert">Choose at least one day.</p>}
          {state === "failed" && <p role="alert">This wasn't saved. Try again.</p>}
          {state === "changed" && (
            <p role="alert">This was changed somewhere else. Close this and look at it again.</p>
          )}
          {state === "full" && (
            <p role="alert">
              You have as many repeating questions as your agent takes. Stop one first.
            </p>
          )}
          <div>
            <Button type="button" variant="outline" disabled={state === "saving"} onClick={close}>
              Cancel
            </Button>
            <Button type="submit" disabled={state === "saving" || !days.length || !time}>
              {state === "saving" ? "Saving…" : "Save"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
