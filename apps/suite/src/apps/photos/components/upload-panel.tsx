// AUTHORED-BY Claude Opus 5.6
"use client";
import { Button, IconButton } from "@jeswr/suite-ui";
import {
  ChevronDown,
  ChevronUp,
  CircleAlert,
  CircleCheck,
  CloudOff,
  Pause,
  Play,
  Plus,
  Upload,
} from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import type { QueuedUpload, UploadState, UploadStatus } from "../state/upload-queue";

const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;
/** "About 4 minutes left"; nothing for the last moments. */
export function timeLeft(ms: number | undefined): string | undefined {
  if (ms === undefined || ms < 45_000) return undefined;
  const minutes = Math.round(ms / 60_000);
  if (minutes < 60) return `About ${plural(Math.max(1, minutes), "minute")} left`;
  return `About ${plural(Math.round(minutes / 60), "hour")} left`;
}

/** Everything being uploaded in one line, with what needs the person below it. */
export function UploadPanel({
  uploads: { items, paused, waiting, kept, msLeft },
  onPause,
  onResume,
  onStop,
  onRetry,
  onDuplicates,
  onChoose,
  onDismiss,
  onAddToAlbum,
}: {
  uploads: UploadState;
  onPause: () => void;
  onResume: () => void;
  onStop: () => void;
  onRetry: () => void;
  onDuplicates: () => void;
  onChoose: () => void;
  onDismiss: () => void;
  /** Absent when there is nothing to put in an album. */
  onAddToAlbum?: (() => void) | undefined;
}) {
  const [opened, setOpened] = useState<boolean>();
  const id = useId();
  const of = (status: UploadStatus) => items.filter((item) => item.status === status);
  const [active, queued, done, failed, duplicate, missing] = (
    ["uploading", "queued", "done", "failed", "duplicate", "missing"] as const
  ).map(of) as [
    QueuedUpload[],
    QueuedUpload[],
    QueuedUpload[],
    QueuedUpload[],
    QueuedUpload[],
    QueuedUpload[],
  ];
  if (!items.length) return null;
  const going = active.length + queued.length;
  const count = done.length + going;
  const total = [...done, ...active, ...queued].reduce((sum, { size }) => sum + size, 0);
  const sent =
    done.reduce((sum, { size }) => sum + size, 0) + active.reduce((sum, { sent }) => sum + sent, 0);
  const percent = total ? Math.round((sent / total) * 100) : 0;
  const problems = failed.length + missing.length;
  /** Uploaded, but without something the file had. */
  const partly = done.filter(({ reason }) => reason);
  // Opens by itself for what only the person can settle.
  const open = opened ?? (!going && problems + partly.length > 0);
  const title = going
    ? paused
      ? `Paused at ${done.length.toLocaleString()} of ${count.toLocaleString()}`
      : `Uploading ${Math.min(count, done.length + 1).toLocaleString()} of ${count.toLocaleString()}`
    : done.length
      ? `${done.length.toLocaleString()} uploaded`
      : problems
        ? "Not uploaded"
        : "Nothing new to upload";
  const detail = [
    going && waiting && !paused
      ? "Waiting for a connection"
      : going && !paused
        ? timeLeft(msLeft)
        : undefined,
    failed.length ? `${failed.length.toLocaleString()} couldn't be uploaded` : undefined,
    missing.length ? `${missing.length.toLocaleString()} to choose again` : undefined,
    partly.length ? `${plural(partly.length, "video")} without some details` : undefined,
    duplicate.length ? `${duplicate.length.toLocaleString()} already in your library` : undefined,
  ].filter(Boolean);
  const Icon = going
    ? waiting && !paused
      ? CloudOff
      : Upload
    : problems
      ? CircleAlert
      : CircleCheck;
  return (
    <section className="pho-uploads" aria-label="Uploads">
      <div className="pho-uploads-line">
        <Icon size={20} aria-hidden="true" data-problem={!going && problems > 0} />
        <div className="pho-uploads-text">
          <strong>{title}</strong>
          {detail.length > 0 && <span>{detail.join(" · ")}</span>}
        </div>
        {going > 0 && (
          <IconButton
            label={paused ? "Resume upload" : "Pause upload"}
            variant="ghost"
            onClick={paused ? onResume : onPause}
          >
            {paused ? <Play size={20} /> : <Pause size={20} />}
          </IconButton>
        )}
        <IconButton
          label={open ? "Hide upload details" : "Show upload details"}
          variant="ghost"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpened(!open)}
        >
          {open ? <ChevronDown size={20} /> : <ChevronUp size={20} />}
        </IconButton>
      </div>
      {/* Heard once per step, not for each file. */}
      <p className="sr-only" role="status">
        {going
          ? paused
            ? "Upload paused"
            : waiting
              ? "Waiting for a connection"
              : "Uploading"
          : title}
      </p>
      {going > 0 && (
        <progress
          className="pho-uploads-bar"
          max={100}
          value={percent}
          aria-label="Upload progress"
        />
      )}
      <div id={id} className="pho-uploads-details" hidden={!open}>
        {open && (
          <>
            <Names
              title={
                failed.length === 1
                  ? "1 couldn't be uploaded"
                  : `${failed.length} couldn't be uploaded`
              }
              items={failed}
              action={
                <Button size="sm" variant="secondary" onClick={onRetry}>
                  Try again
                </Button>
              }
            />
            <Names
              title={`${missing.length} to choose again`}
              note="The page was closed before these were uploaded, and this device had no room to keep a copy. What you already uploaded is left out."
              items={missing}
              action={
                <Button size="sm" variant="secondary" onClick={onChoose}>
                  Choose files
                </Button>
              }
            />
            <Names
              title={`${plural(partly.length, "video")} uploaded without some details`}
              note="Anything that could tell where a video was taken is removed from it. The file on this device still has it all."
              items={partly}
            />
            <Names
              title={`${duplicate.length} already in your library`}
              items={duplicate}
              action={
                <Button size="sm" variant="ghost" onClick={onDuplicates}>
                  Upload anyway
                </Button>
              }
            />
            <Names title="Uploading now" items={active} />
            {going > 0 && (
              <p className="pho-uploads-note">
                You can use the rest of Photos meanwhile.{" "}
                {kept
                  ? "If this page closes, the upload goes on when you open Photos again."
                  : "Keep this page open until it's done."}
              </p>
            )}
          </>
        )}
      </div>
      {!going ? (
        <div className="pho-uploads-actions">
          {onAddToAlbum && (
            <Button size="sm" onClick={onAddToAlbum}>
              <Plus size={18} aria-hidden="true" />
              Add to album
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={onDismiss}>
            Dismiss
          </Button>
        </div>
      ) : (
        open && (
          <div className="pho-uploads-actions">
            <Button size="sm" variant="outline" onClick={onStop} disabled={!queued.length}>
              Stop upload
            </Button>
          </div>
        )
      )}
    </section>
  );
}
const SHOWN = 50;
function Names({
  title,
  note,
  items,
  action,
}: {
  title: string;
  note?: string;
  items: readonly QueuedUpload[];
  action?: ReactNode;
}) {
  if (!items.length) return null;
  return (
    <section>
      <header>
        <h3>{title}</h3>
        {action}
      </header>
      {note && <p className="pho-uploads-note">{note}</p>}
      <ul>
        {items.slice(0, SHOWN).map(({ id, name, reason }) => (
          <li key={id}>
            <span>{name}</span>
            {reason && <small>{reason}</small>}
          </li>
        ))}
        {items.length > SHOWN && <li>and {(items.length - SHOWN).toLocaleString()} more</li>}
      </ul>
    </section>
  );
}
