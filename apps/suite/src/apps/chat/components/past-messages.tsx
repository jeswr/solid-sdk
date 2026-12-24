// AUTHORED-BY Claude Opus 5.6
"use client";
/** Going to a day in a conversation, and the bar shown while older messages are on screen. */
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
} from "@jeswr/suite-ui";
import { ArrowDown, CalendarSearch } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import type { Room } from "../lib/client";
import { type PastMessages, readPastDay, roomDateHref } from "../state/past-messages";

const pad = (value: number) => String(value).padStart(2, "0");
/** A day as the person's own calendar has it, not as UTC does. */
const localDay = (at: Date) => `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;

type DatedRoom = Pick<Room, "url" | "created">;
/** Asks for a day, and opens the conversation at its first message. */
export function GoToDate({ room, onClose }: { room: DatedRoom; onClose: () => void }) {
  const router = useRouter();
  const id = useId();
  const now = new Date();
  const today = localDay(now);
  const created = room.created ? new Date(room.created) : undefined;
  const from = created && !Number.isNaN(created.getTime()) ? localDay(created) : undefined;
  const [day, setDay] = useState("");
  const [problem, setProblem] = useState("");
  const go = (chosen: string) => {
    onClose();
    router.push(roomDateHref(room.url, chosen));
  };
  const ago = (days: number, months = 0) =>
    localDay(new Date(now.getFullYear(), now.getMonth() - months, now.getDate() - days));
  const quick = [
    { label: "Yesterday", day: ago(1) },
    { label: "A week ago", day: ago(7) },
    { label: "A month ago", day: ago(0, 1) },
  ].filter((choice) => from === undefined || choice.day >= from);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="chat-dialog">
        <DialogHeader>
          <DialogTitle>Go to a date</DialogTitle>
          <DialogDescription>
            Opens the conversation at the first message of that day.
          </DialogDescription>
        </DialogHeader>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!readPastDay(day)) setProblem("Choose a date.");
            else if (day > today) setProblem("Choose a date that isn't in the future.");
            else go(day);
          }}
        >
          <Label htmlFor={`${id}-day`}>Date</Label>
          <Input
            id={`${id}-day`}
            type="date"
            {...(from ? { min: from } : {})}
            max={today}
            value={day}
            aria-invalid={problem ? true : undefined}
            aria-describedby={problem ? `${id}-problem` : undefined}
            onChange={(event) => {
              setDay(event.target.value);
              setProblem("");
            }}
          />
          {problem && (
            <p id={`${id}-problem`} role="alert">
              {problem}
            </p>
          )}
          <div className="chat-date-choices">
            {quick.map(({ label, day }) => (
              <Button key={label} type="button" size="sm" variant="outline" onClick={() => go(day)}>
                {label}
              </Button>
            ))}
            <Button type="button" size="sm" variant="outline" onClick={() => go("start")}>
              Start of the conversation
            </Button>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Go to date</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
export function GoToDateButton({ room }: { room: DatedRoom }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}>
        <CalendarSearch size={16} aria-hidden="true" />
        Go to a date
      </Button>
      {open && <GoToDate room={room} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Shown below the timeline while it is somewhere in the past. */
export function PastBar({
  past,
  onLatest,
}: {
  past: PastMessages;
  /** Leaves the past for the latest messages. */
  onLatest: () => void;
}) {
  const { data, status, loadNewer } = past;
  const loading = status === "loading";
  return (
    <div className="chat-past">
      <p role="status">
        {data ? data.notice || "You're reading older messages." : "Finding the messages…"}
      </p>
      {data?.newer && (
        <Button size="sm" variant="outline" disabled={loading} onClick={loadNewer}>
          {loading ? "Loading…" : "Show later messages"}
        </Button>
      )}
      <Button size="sm" variant="outline" onClick={onLatest}>
        <ArrowDown size={16} aria-hidden="true" />
        Go to latest
      </Button>
    </div>
  );
}
