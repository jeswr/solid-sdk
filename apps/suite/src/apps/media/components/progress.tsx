// AUTHORED-BY Claude Opus 5.6
"use client";
import type { MediaEntry, MediaRecord } from "@jeswr/solid-media-log";
import { Button, IconButton, Label } from "@jeswr/suite-ui";
import { Minus, Plus } from "lucide-react";
import { useId, useState } from "react";
import {
  atEnd,
  type Count,
  nextSeason,
  progressLabel,
  progressPercent,
  progressUnitFor,
  progressWords,
  stepped,
  typedCount,
} from "../lib/progress";
import { useMediaApp } from "../state/media-context";

const NAMES = {
  page: { place: "Page", total: "Number of pages" },
  episode: { place: "Episode", total: "Episodes in the season" },
};

/** "S2 E5 of 8" to look at, "season 2, episode 5 of 8" to listen to. */
export function ProgressText({ data }: { data: MediaEntry }) {
  const label = progressLabel(data);
  const words = progressWords(data);
  if (!label || label.toLocaleLowerCase() === words) return label;
  return (
    <>
      <span aria-hidden="true">{label}</span>
      <span className="sr-only">{words}</span>
    </>
  );
}
/** One of the numbers, to type over. What can't be kept stays in the box, with the reason. */
function CountField({
  record,
  count,
  value,
  text,
  label,
  onError,
}: {
  record: MediaRecord;
  count: Count;
  value: number | undefined;
  /** Its name in view; without one, `label` names it. */
  text?: string;
  label?: string | undefined;
  onError: (message: string) => void;
}) {
  const { update, offline } = useMediaApp();
  const id = useId();
  const [draft, setDraft] = useState<string>();
  const [wrong, setWrong] = useState(false);
  const leave = () => {
    setDraft(undefined);
    setWrong(false);
    onError("");
  };
  const settle = () => {
    if (draft === undefined) return;
    try {
      const patch = typedCount(record.data, count, draft);
      leave();
      if (patch) update(record, patch);
    } catch (cause) {
      setWrong(true);
      onError((cause as Error).message);
    }
  };
  return (
    <>
      {text && <Label htmlFor={id}>{text}</Label>}
      <input
        id={id}
        className="media-place"
        aria-label={label}
        aria-invalid={wrong || undefined}
        inputMode="numeric"
        autoComplete="off"
        maxLength={7}
        placeholder={count === "progressTotal" ? "?" : undefined}
        disabled={offline}
        value={draft ?? value ?? ""}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === "Enter") settle();
          else if (event.key === "Escape" && draft !== undefined) leave();
        }}
      />
    </>
  );
}
/** How far that is, once it is known how long the thing is. */
function ProgressBar({ data, plain = false }: { data: MediaEntry; plain?: boolean }) {
  const percent = progressPercent(data);
  if (percent === undefined) return null;
  return (
    <div className="media-progress-bar">
      <div
        className="media-meter"
        role="progressbar"
        aria-label={`Progress in ${data.title}`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-valuetext={`${percent}%, ${progressWords(data) ?? "not begun"}`}
      >
        <span style={{ width: `${percent}%` }} />
      </div>
      {!plain && (
        <span className="media-small" aria-hidden="true">
          {percent}%
        </span>
      )}
    </div>
  );
}
/** The page or episode someone has reached, on a card: to type over, with its bar. */
export function ProgressPlace({ record }: { record: MediaRecord }) {
  const { data } = record;
  const [error, setError] = useState("");
  const unit = progressUnitFor(data.kind);
  if (!unit) return null;
  const { place } = NAMES[unit];
  return (
    <>
      <div className="media-continue-place">
        {unit === "episode" && data.season !== undefined && <span>Season {data.season}</span>}
        <CountField
          record={record}
          count="progress"
          text={place}
          label={`${place} reached in ${data.title}`}
          value={data.progress ?? 0}
          onError={setError}
        />
        {data.progressTotal && <span>of {data.progressTotal}</span>}
      </div>
      {error && (
        <p role="alert" className="media-form-error">
          {error}
        </p>
      )}
      <ProgressBar data={data} />
    </>
  );
}
/** Everything there is to say about how far someone is, on the page of the item. */
export function Progress({ record }: { record: MediaRecord }) {
  const { update, updateWithUndo, offline } = useMediaApp();
  const { data } = record;
  const [error, setError] = useState("");
  const unit = progressUnitFor(data.kind);
  if (!unit) return null;
  const { place, total } = NAMES[unit];
  const go = (steps: 1 | -1) =>
    update(record, { progress: stepped(data, steps), progressUnit: unit });
  const field = { record, onError: setError };
  const next = nextSeason(data);
  return (
    <div className="media-progress-area">
      <div className="media-progress">
        {data.kind === "tv" && (
          <span className="media-progress-count">
            <CountField {...field} count="season" text="Season" value={data.season} />
            <Button
              variant="outline"
              disabled={offline}
              onClick={() => updateWithUndo(record, next, `'${data.title}': season ${next.season}`)}
            >
              Start season {next.season}
            </Button>
          </span>
        )}
        <div className="media-progress-steps">
          <IconButton
            variant="outline"
            label={unit === "page" ? "10 pages back" : "One episode back"}
            disabled={offline || !data.progress}
            onClick={() => go(-1)}
          >
            <Minus size={18} aria-hidden="true" />
          </IconButton>
          <span className="media-progress-count">
            <CountField {...field} count="progress" text={place} value={data.progress ?? 0} />
            <span aria-hidden="true">of</span>
            <CountField {...field} count="progressTotal" label={total} value={data.progressTotal} />
          </span>
          <IconButton
            variant="outline"
            label={unit === "page" ? "10 pages on" : "Next episode"}
            disabled={offline || atEnd(data)}
            onClick={() => go(1)}
          >
            <Plus size={18} aria-hidden="true" />
          </IconButton>
        </div>
        {unit === "page" && data.progressTotal && (
          <span className="media-progress-count">
            <CountField
              {...field}
              count="percent"
              label="Percentage read"
              value={progressPercent(data)}
            />
            <span aria-hidden="true">%</span>
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="media-form-error">
          {error}
        </p>
      )}
      {/* A book's percentage is in its own box above. */}
      <ProgressBar data={data} plain={unit === "page"} />
    </div>
  );
}
