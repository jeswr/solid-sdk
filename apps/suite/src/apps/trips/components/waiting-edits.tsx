// AUTHORED-BY GPT-6.3-Astra (OpenAI Codex)
"use client";
import { Button, Textarea } from "@jeswr/suite-ui";
import { useDiscardQuestion } from "@/components/discard-question";
import {
  changeText,
  differences,
  type OfflineChanges,
  type Operation,
} from "../lib/data/offline-changes";
import { TicketButton } from "./tickets";

/** Offline changes can be copied even when the trip itself is no longer shared. */
export function WaitingEdits({
  waiting,
  editable,
  offline,
  retry,
  discard,
}: {
  waiting: OfflineChanges;
  editable: boolean;
  offline: boolean;
  retry: () => void;
  discard: () => void;
}) {
  const { paused } = waiting;
  const question = useDiscardQuestion(true, "Discard your offline changes?", discard);
  const conflict = paused === "conflict";
  return (
    <div className="tr-notice">
      <p role="status">
        Your changes are on this device.{" "}
        {paused === "access"
          ? editable
            ? "You can edit this trip again. Choose whether to send your changes."
            : "You no longer have permission to edit this trip. Copy what you want to keep."
          : conflict
            ? "Someone else changed the same details. Their version is shown."
            : paused === "size"
              ? "This would make the trip too large to open. Copy your changes before discarding them, then try a shorter entry."
              : paused === "missing"
                ? "A booking was removed. Copy what you want to keep."
                : offline
                  ? "They’ll be sent when you reconnect with this trip open."
                  : "They haven’t reached the owner’s pod yet."}
      </p>
      {paused && (
        <Textarea
          aria-label="Your changes"
          readOnly
          rows={4}
          value={differences(waiting.base, waiting.now).map(changeText).join("\n\n")}
        />
      )}
      <div className="tr-actions">
        {editable && !offline && paused !== "missing" && (
          <Button size="sm" onClick={retry}>
            {conflict ? "Use mine" : "Retry my changes"}
          </Button>
        )}
        {paused && (
          <Button size="sm" variant="outline" onClick={question.close}>
            {conflict ? "Keep theirs" : "Discard my changes"}
          </Button>
        )}
      </div>
      {question.question}
    </div>
  );
}

export function MissingEdits({ edits, discard }: { edits: Operation[]; discard: () => void }) {
  const question = useDiscardQuestion(true, "Discard these offline changes?", discard);
  return (
    <div className="tr-notice">
      <p role="status">
        A trip or booking was deleted while you were offline. Copy the changes you want to keep.
      </p>
      <Textarea
        aria-label="Changes to deleted trips or bookings"
        readOnly
        rows={4}
        value={edits.map(changeText).join("\n\n")}
      />
      <div className="tr-actions">
        {edits
          .flatMap((op) => (op.kind === "put" ? [op.item] : op.kind === "booking" ? [op.to] : []))
          .map((item) => (
            <TicketButton key={item.id} item={item} />
          ))}
        <Button size="sm" variant="outline" onClick={question.close}>
          Discard these changes
        </Button>
      </div>
      {question.question}
    </div>
  );
}
