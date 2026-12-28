// AUTHORED-BY Claude Opus 5.6
// AUTHORED-BY GPT-6.3 Astra
"use client";
import { Button, toast } from "@jeswr/suite-ui";
import { useState } from "react";
import type { WaitingItem } from "../state/waiting-elsewhere";
import { ConfirmDialog } from "./controls";

const named = ({ title }: WaitingItem) => title || "Untitled note";
const what = { note: "New note", words: "Unsaved words", change: "Moves and labels" } as const;

/**
 * Notes and changes this device keeps for another storage of the same account. They are sent
 * when that storage is open again; here the person can only take them over or throw them away.
 */
export function WaitingElsewhere({ waiting = [] }: { waiting?: readonly WaitingItem[] }) {
  const [busy, setBusy] = useState(false);
  const [discarding, setDiscarding] = useState<WaitingItem>();
  if (!waiting.length) return null;
  const unknown = waiting.some((item) => item.storage === undefined);
  const refused = waiting.some((item) => item.refused);
  const known = waiting.some((item) => item.storage !== undefined && !item.refused);
  return (
    <section
      className="notes-availability notes-device-status notes-elsewhere"
      aria-label="Kept for another storage"
    >
      <p role="status">
        {waiting.length === 1 ? "1 item is" : `${waiting.length} items are`} kept on this device and
        not saved here.
        {known &&
          " What was written for another storage is saved when you open that storage again."}
        {refused &&
          " Words that can't be saved in someone else's note any more wait until you choose."}
        {unknown && " An earlier version of Notes didn't record which storage a note was for."}
      </p>
      <ul>
        {waiting.map((item) => (
          <li key={item.id}>
            <span>
              <strong dir="auto">{named(item)}</strong>{" "}
              <small>
                {what[item.kind]}
                {item.storage && `, for ${item.storage}`}
                {item.pictures &&
                  `. Its ${item.recordings ? "files" : "pictures"} stay in the other storage`}
              </small>
            </span>
            {item.saveHere && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                aria-label={`Save here: ${named(item)}`}
                onClick={() => {
                  setBusy(true);
                  void item
                    .saveHere?.()
                    .catch(() => toast.error("Couldn't save this here. It is still kept."))
                    .finally(() => setBusy(false));
                }}
              >
                Save here
              </Button>
            )}
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              aria-label={`Discard ${named(item)}`}
              onClick={() => setDiscarding(item)}
            >
              Discard
            </Button>
          </li>
        ))}
      </ul>
      {discarding && (
        <ConfirmDialog
          title="Discard"
          description={`"${named(discarding)}" is only on this device. Discarding deletes ${
            discarding.kind === "change" ? "the change" : "its text"
          }. This can't be undone.`}
          confirm={discarding.discard}
          close={() => setDiscarding(undefined)}
        />
      )}
    </section>
  );
}
